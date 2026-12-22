// Shared helpers for every offline sync queue in the app.
//
// heatService.ts / heatOfflineStore.ts implemented this pattern first (see the comments there
// for the full root-cause writeup: queue removal compared objects with `!==` after a fresh
// JSON.parse(), which never matched anything, so a "removed" action was never actually removed
// and every sync re-sent the entire historical queue). Every queue added after that one
// (output, dispatch, spectro, batch-plan) shares the same shape of risk and should use these
// helpers instead of re-implementing the pattern per file.

type FurnaceAccessor = () => { from: (table: string) => any } // eslint-disable-line @typescript-eslint/no-explicit-any

// A payload should never carry an `id` into a fresh insert — every table's `id` is
// server-generated (DEFAULT gen_random_uuid(), see schema.sql), and dedup is meant to run purely
// on `idempotency_key`. In practice some queue entries still had a client-side `id` attached
// (legacy entries created before this file existed, back when a queue action that had already
// succeeded was never actually removed — see the root-cause note above — could carry the id its
// insert was given on that earlier successful attempt). Sending that id back on a retry collides
// with the primary key directly: `ON CONFLICT (idempotency_key)` only suppresses a clash on that
// column, a separate clash on `id` still raises a hard, uncaught 23505 error, which is exactly
// what surfaced live on heats/cycle_log/heat_cancel_requests.
//
// Guarded here for every caller at once: if a payload carries an `id` that already exists in the
// target table, the row was already written by a previous attempt — fetch it back and reconcile
// instead of inserting anything (this is the same "confirmed duplicate" path as an
// idempotency_key conflict, just keyed on the primary key instead). Otherwise `id` is always
// stripped before the actual insert so the server assigns a fresh one, and dedup continues to run
// on idempotency_key exactly as before.
async function resolveExistingById(
  furnace: FurnaceAccessor,
  table: string,
  id: unknown,
): Promise<{ row: Record<string, unknown> | null; error: unknown } | null> {
  if (typeof id !== 'string') return null
  const { data, error } = await furnace().from(table).select('*').eq('id', id).maybeSingle()
  if (error) return { row: null, error }
  if (data) return { row: data as Record<string, unknown>, error: null }
  return null
}

async function findExistingByKeys(
  furnace: FurnaceAccessor,
  table: string,
  payload: Record<string, unknown>,
  keys: string[] | undefined,
): Promise<{ row: Record<string, unknown>; error: null } | null> {
  if (!keys || keys.length === 0 || keys.some((k) => payload[k] == null)) return null
  let query = furnace().from(table).select('*')
  for (const k of keys) query = query.eq(k, payload[k])
  const { data, error } = await query.maybeSingle()
  if (error || !data) return null
  return { row: data as Record<string, unknown>, error: null }
}

async function resolveExistingByKeys(
  furnace: FurnaceAccessor,
  table: string,
  payload: Record<string, unknown>,
  error: unknown,
  keys: string[] | undefined,
): Promise<{ row: Record<string, unknown>; error: null } | null> {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  if (code !== '23505' || !keys || keys.length === 0) return null
  if (keys.some((k) => payload[k] == null)) return null

  let query = furnace().from(table).select('*')
  for (const k of keys) query = query.eq(k, payload[k])
  const { data, error: fetchError } = await query.maybeSingle()
  if (fetchError || !data) return null
  return { row: data as Record<string, unknown>, error: null }
}

// For records the saving role may WRITE but not READ back — e.g. a Supervisor's "stage ran over
// target" flag, or QA's yield flag at verification: both are shown only to Plant Head / Owner.
// insertIdempotent reads the row back (and its duplicate check needs read access), so for these
// the database refused every save and the phone retried forever. This is a plain insert instead;
// a repeat of the same entry is refused as a duplicate (unique idempotency_key) and counts as
// already saved, so offline retries still never create duplicates.
export async function insertWriteOnly(
  furnace: FurnaceAccessor,
  table: string,
  payload: Record<string, unknown>,
): Promise<{ saved: boolean; error: unknown }> {
  const { id: _ignoredId, ...rest } = payload
  void _ignoredId
  const { error } = await furnace().from(table).insert(rest)
  if (!error) return { saved: true, error: null }
  if ((error as { code?: string }).code === '23505') return { saved: true, error: null }
  return { saved: false, error }
}

// For saves that must happen all together (a machine check with its answers and tickets), done by a
// database function that takes the client-made `idempotency_key`: calling it again with the same
// key changes nothing. `refused` = the server read the entry and said no (a rule or permission),
// as opposed to a network or server fault, which is simply tried again later.
export async function callIdempotent(
  schema: () => { rpc: (fn: string, args: Record<string, unknown>) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  fn: string,
  payload: Record<string, unknown> & { idempotency_key: string },
): Promise<{ result: string | null; error: unknown; refused: boolean }> {
  const { data, error } = await schema().rpc(fn, { p: payload })
  if (!error) return { result: String(data), error: null, refused: false }
  const code = String((error as { code?: unknown }).code ?? '')
  return { result: null, error, refused: /^(P0001|42501|22|23)/.test(code) }
}

// INSERT keyed by a client-generated `idempotency_key`, so a retried queue action (a flush that
// reports ambiguous failure and gets correctly retried, two tabs/devices open at once, a
// concurrent flush that slips past the in-flight lock, etc.) can never create a second row.
// `ignoreDuplicates: true` compiles to INSERT ... ON CONFLICT (idempotency_key) DO NOTHING at the
// PostgREST layer. On a genuine conflict, PostgREST returns zero rows even though the row
// already exists — that's a CONFIRMED duplicate (the action already succeeded on a previous
// attempt), not a failure, so the existing row is fetched back by its idempotency key so local
// cache/state can still be reconciled. Callers must only remove the action from their local
// queue when `error` is falsy AND `row` is present — never on an ambiguous/ real failure.
//
// `sameRecordKeys`: for tables that allow only one row per something (e.g. heat_output and
// fg_stock: one per heat_id). If the insert is refused as a duplicate on that rule (23505), the
// server already holds this record — saved earlier under a different idempotency key — so the
// existing row is returned as "already saved" and the caller removes the action. Without this the
// action was retried on every sync, forever, and kept "entries pending upload" stuck above zero.
export async function insertIdempotent(
  furnace: FurnaceAccessor,
  table: string,
  payload: Record<string, unknown>,
  options: { sameRecordKeys?: string[] } = {},
): Promise<{ row: Record<string, unknown> | null; error: unknown }> {
  const { id, ...rest } = payload

  const byId = await resolveExistingById(furnace, table, id)
  if (byId) return byId

  // One-row-per-<key> tables: if the server already holds the record, it is already saved —
  // check BEFORE inserting. A permission refusal (e.g. the entry was queued as Supervisor and the
  // login is now Owner) is raised before the duplicate check, so checking only after a failed
  // insert left such an entry stuck in the queue forever.
  const existingFirst = await findExistingByKeys(furnace, table, rest, options.sameRecordKeys)
  if (existingFirst) return existingFirst

  const { data, error } = await furnace()
    .from(table)
    .upsert(rest, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    .select('*')

  if (error) {
    const existing = await resolveExistingByKeys(furnace, table, rest, error, options.sameRecordKeys)
    return existing ?? { row: null, error }
  }
  if (data && data.length > 0) return { row: data[0] as Record<string, unknown>, error: null }

  const { data: existing, error: fetchError } = await furnace()
    .from(table)
    .select('*')
    .eq('idempotency_key', rest.idempotency_key as string)
    .maybeSingle()
  return { row: (existing as Record<string, unknown> | null) ?? null, error: fetchError }
}

// Same as insertIdempotent but for a batch of rows in one call (e.g. dispatch_lines, several
// rows per dispatch). Postgres/PostgREST silently omits conflicting rows from the response when
// ignoreDuplicates is set, so rows that already existed from an earlier attempt are fetched back
// by their idempotency_key and merged back in — every payload row is guaranteed to come back in
// the result unless it genuinely failed. Applies the same legacy-id guard as insertIdempotent
// (see its comment above) per row before inserting anything.
export async function insertManyIdempotent(
  furnace: FurnaceAccessor,
  table: string,
  payloads: Record<string, unknown>[],
): Promise<{ rows: Record<string, unknown>[]; error: unknown }> {
  if (payloads.length === 0) return { rows: [], error: null }

  const idsToCheck = payloads.map((p) => p.id).filter((id): id is string => typeof id === 'string')

  const existingById = new Map<string, Record<string, unknown>>()
  if (idsToCheck.length > 0) {
    const { data, error } = await furnace().from(table).select('*').in('id', idsToCheck)
    if (error) return { rows: [], error }
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      existingById.set(row.id as string, row)
    }
  }

  const alreadySynced: Record<string, unknown>[] = []
  const toInsert: Record<string, unknown>[] = []
  for (const payload of payloads) {
    const { id, ...rest } = payload
    const matched = typeof id === 'string' ? existingById.get(id) : undefined
    if (matched) {
      alreadySynced.push(matched)
    } else {
      toInsert.push(rest)
    }
  }

  if (toInsert.length === 0) return { rows: alreadySynced, error: null }

  const { data, error } = await furnace()
    .from(table)
    .upsert(toInsert, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    .select('*')

  if (error) return { rows: alreadySynced, error }

  const returned = (data ?? []) as Record<string, unknown>[]
  const returnedKeys = new Set(returned.map((r) => r.idempotency_key))
  const missingKeys = toInsert
    .map((p) => p.idempotency_key as string)
    .filter((k) => !returnedKeys.has(k))

  if (missingKeys.length === 0) return { rows: [...alreadySynced, ...returned], error: null }

  const { data: existing, error: fetchError } = await furnace()
    .from(table)
    .select('*')
    .in('idempotency_key', missingKeys)

  if (fetchError) return { rows: [...alreadySynced, ...returned], error: fetchError }
  return {
    rows: [...alreadySynced, ...returned, ...((existing ?? []) as Record<string, unknown>[])],
    error: null,
  }
}

// Ensures only one flush of a given queue can run at a time. Without this, two triggers firing
// close together for the same queue (a page's 'online' listener, DevRoleSwitcher's pre-switch
// flush, and every add*/submit* function's own fire-and-forget sync call) would each read their
// own snapshot of the queue and process the same still-queued actions concurrently, submitting
// the same insert twice before either flush had a chance to remove it. Concurrent callers now
// share one in-flight run instead of racing. Call once per queue at module scope to get an
// independent lock per queue (each call to createInFlightLock() has its own private state).
export function createInFlightLock<T>() {
  let inFlight: Promise<T> | null = null
  return function runExclusive(task: () => Promise<T>): Promise<T> {
    if (inFlight) return inFlight
    const run = task().finally(() => {
      inFlight = null
    })
    inFlight = run
    return run
  }
}
