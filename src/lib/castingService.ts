// Casting weights (migration 58): each conveyor batch is weighed on the small scale at the
// packing area during casting. The Supervisor records gross kg and the empty trolley(s) kg; the
// net (gross - tare) of all "ingot" batches and all "reject" batches pre-fill the heat's output.
// Offline-first like every other entry: saved on the phone, uploaded by the queue below.
import type { AppUser } from '../types/auth'
import { createInFlightLock, insertIdempotent } from './offlineQueueSync'
import { supabase } from './supabaseClient'
import { resolveHeatId } from './heatOfflineStore'

export type CastingKind = 'ingot' | 'reject'

export interface CastingWeighment {
  id: string
  heat_id: string
  kind: CastingKind
  gross_kg: number
  tare_kg: number
  net_kg: number
  recorded_by: string
  recorded_at: string
  removed_at: string | null
  _localId?: string
  _pending?: boolean
}

type QueueAction =
  | { kind: 'casting_insert'; localId: string; payload: Record<string, unknown>; queueId: string }
  | { kind: 'casting_remove'; id: string; localId?: string; payload: Record<string, unknown>; queueId: string }

const CACHE_KEY = 'furnace:casting_weighments'
const QUEUE_KEY = 'furnace:casting_queue'
const furnace = () => supabase.schema('furnace')

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
const writeJson = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))

const getCache = () => readJson<CastingWeighment[]>(CACHE_KEY, [])
const setCache = (rows: CastingWeighment[]) => writeJson(CACHE_KEY, rows)
const getQueue = () => readJson<QueueAction[]>(QUEUE_KEY, [])
const setQueue = (q: QueueAction[]) => writeJson(QUEUE_KEY, q)

export function getCastingPendingCount(): number {
  return getQueue().length
}

function rowToWeighment(row: Record<string, unknown>): CastingWeighment {
  return {
    id: String(row.id),
    heat_id: String(row.heat_id),
    kind: row.kind === 'reject' ? 'reject' : 'ingot',
    gross_kg: Number(row.gross_kg),
    tare_kg: Number(row.tare_kg),
    net_kg: Number(row.net_kg ?? Number(row.gross_kg) - Number(row.tare_kg)),
    recorded_by: String(row.recorded_by),
    recorded_at: String(row.recorded_at),
    removed_at: row.removed_at ? String(row.removed_at) : null,
  }
}

/** Live (not removed) weighments for a heat: server rows plus anything still on this phone. */
export function loadLocalCastingWeighments(heatId: string, aliases: Set<string> = new Set([heatId])): CastingWeighment[] {
  return getCache().filter((w) => aliases.has(w.heat_id) && !w.removed_at)
}

export async function fetchCastingWeighments(heatId: string): Promise<CastingWeighment[]> {
  const serverId = resolveHeatId(heatId)
  const { data, error } = await furnace()
    .from('casting_weighments')
    .select('*')
    .eq('heat_id', serverId)
    .order('recorded_at')
  if (error) throw error
  const server = (data ?? []).map((r) => rowToWeighment(r as Record<string, unknown>))
  // Keep this phone's unsent rows; replace the rest of this heat with the server's copy.
  const pending = getCache().filter((w) => w._pending && (w.heat_id === heatId || w.heat_id === serverId))
  const others = getCache().filter((w) => w.heat_id !== heatId && w.heat_id !== serverId)
  setCache([...others, ...server, ...pending.filter((p) => !server.some((s) => s.id === p.id))])
  return [...server, ...pending.filter((p) => !server.some((s) => s.id === p.id))].filter((w) => !w.removed_at)
}

export function totalsOf(rows: CastingWeighment[]): { ingot: number; reject: number; batches: number } {
  const live = rows.filter((w) => !w.removed_at)
  return {
    ingot: live.filter((w) => w.kind === 'ingot').reduce((s, w) => s + w.net_kg, 0),
    reject: live.filter((w) => w.kind === 'reject').reduce((s, w) => s + w.net_kg, 0),
    batches: live.length,
  }
}

export function addCastingWeighment(
  user: AppUser,
  heatId: string,
  kind: CastingKind,
  grossKg: number,
  tareKg: number,
): CastingWeighment {
  const localId = crypto.randomUUID()
  const now = new Date().toISOString()
  const payload = {
    heat_id: heatId,
    kind,
    gross_kg: grossKg,
    tare_kg: tareKg,
    recorded_by: user.id,
    recorded_at: now,
    idempotency_key: localId,
  }
  const row: CastingWeighment = {
    id: localId,
    _localId: localId,
    _pending: true,
    heat_id: heatId,
    kind,
    gross_kg: grossKg,
    tare_kg: tareKg,
    net_kg: grossKg - tareKg,
    recorded_by: user.id,
    recorded_at: now,
    removed_at: null,
  }
  setCache([...getCache(), row])
  setQueue([...getQueue(), { kind: 'casting_insert', localId, payload, queueId: crypto.randomUUID() }])
  if (navigator.onLine) void syncCastingQueue()
  return row
}

/** Marks a batch removed (it stays on record). Not yet uploaded? It is simply dropped. */
export function removeCastingWeighment(user: AppUser, row: CastingWeighment): void {
  const now = new Date().toISOString()
  const queued = getQueue().find((a) => a.kind === 'casting_insert' && a.localId === row._localId && row._pending)
  if (queued) {
    setQueue(getQueue().filter((a) => a.queueId !== queued.queueId))
    setCache(getCache().filter((w) => w.id !== row.id))
    return
  }
  setCache(getCache().map((w) => (w.id === row.id ? { ...w, removed_at: now, _pending: true } : w)))
  setQueue([
    ...getQueue(),
    { kind: 'casting_remove', id: row.id, localId: row._localId, payload: { removed_at: now, removed_by: user.id }, queueId: crypto.randomUUID() },
  ])
  if (navigator.onLine) void syncCastingQueue()
}

const withLock = createInFlightLock<number>()

export function syncCastingQueue(): Promise<number> {
  return withLock(runSync)
}

async function runSync(): Promise<number> {
  if (!navigator.onLine) return getCastingPendingCount()
  for (const action of [...getQueue()]) {
    if (action.kind === 'casting_insert') {
      const payload = { ...action.payload, heat_id: resolveHeatId(String(action.payload.heat_id)) }
      const { row, error } = await insertIdempotent(furnace, 'casting_weighments', payload)
      if (error || !row) continue
      const synced = rowToWeighment(row)
      setCache(getCache().map((w) => (w._localId === action.localId ? { ...synced, _localId: action.localId } : w)))
      setQueue(getQueue().filter((a) => a.queueId !== action.queueId))
    } else {
      const target = getCache().find((w) => w.id === action.id || (action.localId && w._localId === action.localId))
      if (!target || target._pending && target.id === target._localId) continue // insert not uploaded yet
      const { error } = await furnace().from('casting_weighments').update(action.payload).eq('id', target.id)
      if (error) continue
      setCache(getCache().map((w) => (w.id === target.id ? { ...w, _pending: false } : w)))
      setQueue(getQueue().filter((a) => a.queueId !== action.queueId))
    }
  }
  return getCastingPendingCount()
}
