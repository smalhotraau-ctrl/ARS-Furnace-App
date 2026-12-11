import { supabase } from '../../lib/supabaseClient'
import { createInFlightLock, insertIdempotent, insertManyIdempotent } from '../../lib/offlineQueueSync'
import {
  fetchBillingTypes,
  fetchMaterialTypes,
  fetchParties,
  type MaterialType,
} from './rmMastersService'
import {
  enqueueRmAction,
  getCachedInward,
  getCachedMasters,
  getRmPendingCount,
  getRmQueue,
  removeRmQueueAction,
  repointIqcActions,
  setCachedInward,
  setCachedMasters,
  type CachedMasters,
} from './rmOfflineStore'

// Gate Entry and IQC (migration 42). Reads and writes only material.* — never furnace.*.
const material = () => supabase.schema('material')

export interface IqcLine {
  materialTypeId: string
  kg: number
}

export interface IqcLot {
  id: string
  lotNo: number | null
  inwardEntryId: string
  sortedBy: string
  sortedAt: string
  checkedBy: string | null
  checkedAt: string | null
  lines: IqcLine[]
  /** Saved on this phone, not yet uploaded. */
  pending?: boolean
}

export interface InwardEntry {
  id: string
  entryDate: string
  partyId: string
  billNo: string
  vehicleNo: string | null
  billingTypeCode: string
  consumableTypeId: string | null
  billKg: number
  ratePerKg: number | null
  enteredBy: string
  enteredAt: string
  lot: IqcLot | null
  /** Saved on this phone, not yet uploaded. */
  pending?: boolean
}

export function isConsumableEntry(e: Pick<InwardEntry, 'billingTypeCode'>): boolean {
  return e.billingTypeCode === 'CONSUMABLES'
}

// ---------------------------------------------------------------------------
// Lists, cached for weak network
// ---------------------------------------------------------------------------

export async function loadMasters(): Promise<CachedMasters> {
  if (!navigator.onLine) {
    const cached = getCachedMasters()
    if (cached) return cached
  }
  try {
    const [billingTypes, materialTypes, parties] = await Promise.all([
      fetchBillingTypes(),
      fetchMaterialTypes(),
      fetchParties(),
    ])
    const m = { billingTypes, materialTypes, parties }
    setCachedMasters(m)
    return m
  } catch (err) {
    const cached = getCachedMasters()
    if (cached) return cached
    throw err
  }
}

/** Materials IQC can sort into: live types (approved or waiting for Plant Head), not consumables. */
export function sortableTypes(types: MaterialType[]): MaterialType[] {
  return types.filter((m) => m.active && !m.clubbedInto && m.billingTypeCode !== 'CONSUMABLES')
}

// ---------------------------------------------------------------------------
// Reading entries
// ---------------------------------------------------------------------------

function num(v: unknown): number {
  return v == null ? 0 : Number(v)
}

function rowToLot(r: Record<string, unknown>): IqcLot {
  const lines = (Array.isArray(r.iqc_lines) ? r.iqc_lines : []) as Record<string, unknown>[]
  return {
    id: String(r.id),
    lotNo: r.lot_no == null ? null : Number(r.lot_no),
    inwardEntryId: String(r.inward_entry_id),
    sortedBy: String(r.sorted_by),
    sortedAt: String(r.sorted_at),
    checkedBy: r.checked_by == null ? null : String(r.checked_by),
    checkedAt: r.checked_at == null ? null : String(r.checked_at),
    lines: lines.map((l) => ({ materialTypeId: String(l.material_type_id), kg: num(l.kg) })),
  }
}

function rowToEntry(r: Record<string, unknown>): InwardEntry {
  // A one-to-one embed comes back as an object; be safe if it comes back as a list.
  const rawLot = Array.isArray(r.iqc_lots) ? r.iqc_lots[0] : r.iqc_lots
  return {
    id: String(r.id),
    entryDate: String(r.entry_date),
    partyId: String(r.party_id),
    billNo: String(r.bill_no),
    vehicleNo: r.vehicle_no == null ? null : String(r.vehicle_no),
    billingTypeCode: String(r.billing_type_code),
    consumableTypeId: r.consumable_type_id == null ? null : String(r.consumable_type_id),
    billKg: num(r.bill_kg),
    ratePerKg: r.rate_per_kg == null ? null : num(r.rate_per_kg),
    enteredBy: String(r.entered_by),
    enteredAt: String(r.entered_at),
    lot: rawLot ? rowToLot(rawLot as Record<string, unknown>) : null,
  }
}

const ENTRY_SELECT = '*, iqc_lots(*, iqc_lines(material_type_id, kg))'

/** Trucks of the last `days` days, newest first, with their IQC lot. Cached for offline. */
async function fetchServerInward(days: number): Promise<InwardEntry[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await material()
    .from('inward_entries')
    .select(ENTRY_SELECT)
    .gte('entered_at', since)
    .order('entered_at', { ascending: false })
    .limit(500)
  if (error) throw error
  return (data ?? []).map((r) => rowToEntry(r as Record<string, unknown>))
}

/** Server entries plus anything still waiting on this phone, so a save shows at once. */
function mergeWithQueue(server: InwardEntry[]): InwardEntry[] {
  const queue = getRmQueue()
  const pendingEntries: InwardEntry[] = []
  for (const a of queue) {
    if (a.kind !== 'inward_insert') continue
    const p = a.payload
    pendingEntries.push({
      id: a.localId,
      entryDate: String(p.entry_date ?? ''),
      partyId: String(p.party_id),
      billNo: String(p.bill_no),
      vehicleNo: p.vehicle_no == null ? null : String(p.vehicle_no),
      billingTypeCode: String(p.billing_type_code),
      consumableTypeId: p.consumable_type_id == null ? null : String(p.consumable_type_id),
      billKg: num(p.bill_kg),
      ratePerKg: p.rate_per_kg == null ? null : num(p.rate_per_kg),
      enteredBy: String(p.entered_by),
      enteredAt: a.queuedAt,
      lot: null,
      pending: true,
    })
  }
  const serverKeys = new Set(server.map((e) => e.id))
  const all = [...pendingEntries.filter((e) => !serverKeys.has(e.id)), ...server]
  for (const a of queue) {
    if (a.kind !== 'iqc_insert') continue
    const entry = all.find((e) => e.id === a.inwardEntryId)
    if (entry && !entry.lot) {
      entry.lot = {
        id: String(a.lot.idempotency_key),
        lotNo: null,
        inwardEntryId: a.inwardEntryId,
        sortedBy: String(a.lot.sorted_by),
        sortedAt: a.queuedAt,
        checkedBy: null,
        checkedAt: null,
        lines: a.lines.map((l) => ({ materialTypeId: String(l.material_type_id), kg: num(l.kg) })),
        pending: true,
      }
    }
  }
  return all
}

export async function fetchRecentInward(days = 30): Promise<InwardEntry[]> {
  if (navigator.onLine) {
    await syncRmQueue().catch(() => undefined)
    try {
      const server = await fetchServerInward(days)
      setCachedInward(server)
      return mergeWithQueue(server)
    } catch (err) {
      if (getCachedInward().length === 0) throw err
    }
  }
  return mergeWithQueue(getCachedInward())
}

// ---------------------------------------------------------------------------
// Saving (offline-first, idempotent)
// ---------------------------------------------------------------------------

function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

export interface NewInwardEntry {
  partyId: string
  billNo: string
  vehicleNo: string
  billingTypeCode: string
  consumableTypeId: string | null
  billKg: number
  ratePerKg: number | null
}

export function saveInwardEntry(userId: string, input: NewInwardEntry): void {
  const key = crypto.randomUUID()
  enqueueRmAction({
    kind: 'inward_insert',
    localId: key,
    payload: {
      idempotency_key: key,
      entry_date: todayIst(),
      party_id: input.partyId,
      bill_no: input.billNo.trim(),
      vehicle_no: input.vehicleNo.trim() || null,
      billing_type_code: input.billingTypeCode,
      consumable_type_id: input.billingTypeCode === 'CONSUMABLES' ? input.consumableTypeId : null,
      bill_kg: input.billKg,
      rate_per_kg: input.ratePerKg,
      entered_by: userId,
    },
  })
  if (navigator.onLine) void syncRmQueue()
}

export function saveIqcLot(userId: string, inwardEntryId: string, lines: IqcLine[]): void {
  const lotKey = crypto.randomUUID()
  enqueueRmAction({
    kind: 'iqc_insert',
    inwardEntryId,
    lot: { idempotency_key: lotKey, inward_entry_id: inwardEntryId, sorted_by: userId },
    lines: lines.map((l) => ({
      idempotency_key: crypto.randomUUID(),
      material_type_id: l.materialTypeId,
      kg: l.kg,
      created_by: userId,
    })),
  })
  if (navigator.onLine) void syncRmQueue()
}

const withRmSyncLock = createInFlightLock<number>()

export function syncRmQueue(): Promise<number> {
  return withRmSyncLock(runRmQueueSync)
}

/** Messages for saves the server can never accept (e.g. another IQC person sorted the truck first). */
const droppedNotices: string[] = []

export function takeDroppedNotices(): string[] {
  return droppedNotices.splice(0, droppedNotices.length)
}

async function runRmQueueSync(): Promise<number> {
  if (!navigator.onLine) return getRmPendingCount()

  // Gate entries first: an IQC save on this phone can refer to a truck still waiting to upload.
  const queue = [...getRmQueue()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'inward_insert' ? -1 : 1))

  for (const action of queue) {
    if (action.kind === 'inward_insert') {
      const { row, error } = await insertIdempotent(material, 'inward_entries', action.payload)
      if (error || !row) continue
      // An IQC save made against the not-yet-uploaded truck now points at its real id.
      repointIqcActions(action.localId, String(row.id))
      removeRmQueueAction(action.queueId)
      continue
    }

    if (action.kind === 'iqc_insert') {
      // Re-read: the truck it belongs to may have just uploaded and given it a real id.
      const fresh = getRmQueue().find((a) => a.queueId === action.queueId)
      if (!fresh || fresh.kind !== 'iqc_insert') continue
      Object.assign(action, fresh)
      if (getRmQueue().some((a) => a.kind === 'inward_insert' && a.localId === action.inwardEntryId)) continue
      const { row, error } = await insertIdempotent(material, 'iqc_lots', action.lot, {
        sameRecordKeys: ['inward_entry_id'],
      })
      if (error || !row) continue
      if (String(row.idempotency_key) !== String(action.lot.idempotency_key)) {
        // Someone else already saved the IQC for this truck. Ours can never be accepted.
        droppedNotices.push(String(action.inwardEntryId))
        removeRmQueueAction(action.queueId)
        continue
      }
      const lines = action.lines.map((l) => ({ ...l, lot_id: String(row.id) }))
      const { error: linesError } = await insertManyIdempotent(material, 'iqc_lines', lines)
      if (linesError) continue
      removeRmQueueAction(action.queueId)
    }
  }
  return getRmPendingCount()
}

// ---------------------------------------------------------------------------
// Office: checking lots, opening stock, stock
// ---------------------------------------------------------------------------

export interface LotWithEntry {
  lot: IqcLot
  entry: InwardEntry
}

export async function fetchLotsForOffice(): Promise<{ toCheck: LotWithEntry[]; recentChecked: LotWithEntry[] }> {
  const sel = '*, iqc_lines(material_type_id, kg), inward_entries(*)'
  const [a, b] = await Promise.all([
    material().from('iqc_lots').select(sel).is('checked_at', null).order('sorted_at').limit(200),
    material().from('iqc_lots').select(sel).not('checked_at', 'is', null).order('checked_at', { ascending: false }).limit(20),
  ])
  if (a.error) throw a.error
  if (b.error) throw b.error
  const map = (rows: Record<string, unknown>[]) =>
    rows.map((r) => {
      const e = (Array.isArray(r.inward_entries) ? r.inward_entries[0] : r.inward_entries) as Record<string, unknown>
      return { lot: rowToLot(r), entry: rowToEntry({ ...e, iqc_lots: null }) }
    })
  return {
    // A lot whose lines have not reached the server yet cannot be checked: hide until complete.
    toCheck: map((a.data ?? []) as Record<string, unknown>[]).filter((x) => x.lot.lines.length > 0),
    recentChecked: map((b.data ?? []) as Record<string, unknown>[]),
  }
}

export async function checkIqcLot(lotId: string): Promise<void> {
  const { error } = await material().rpc('check_iqc_lot', { p_lot_id: lotId })
  if (error) throw error
}

/** How many lots this person sorted on the same day (IST) as `sortedAt` — for the report. */
export async function countLotsSortedSameDay(userId: string, sortedAt: string): Promise<number | null> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(sortedAt))
  const start = new Date(`${day}T00:00:00+05:30`).toISOString()
  const end = new Date(new Date(start).getTime() + 24 * 60 * 60 * 1000).toISOString()
  const { count, error } = await material()
    .from('iqc_lots')
    .select('id', { count: 'exact', head: true })
    .eq('sorted_by', userId)
    .gte('sorted_at', start)
    .lt('sorted_at', end)
  if (error) return null
  return count ?? 0
}

export interface OpeningLine {
  materialTypeId: string
  kg: number
}

export async function fetchOpeningStock(): Promise<OpeningLine[]> {
  const { data, error } = await material().from('opening_stock').select('material_type_id, kg')
  if (error) throw error
  return (data ?? []).map((r) => ({ materialTypeId: String(r.material_type_id), kg: num(r.kg) }))
}

export async function saveOpeningStock(lines: OpeningLine[]): Promise<void> {
  const { error } = await material().rpc('save_opening_stock', {
    p_lines: lines.map((l) => ({ material_type_id: l.materialTypeId, kg: l.kg })),
  })
  if (error) throw error
}

export async function fetchReceived(): Promise<Map<string, number>> {
  const { data, error } = await material().from('stock_received').select('material_type_id, kg')
  if (error) throw error
  return new Map((data ?? []).map((r) => [String(r.material_type_id), num(r.kg)]))
}

export interface StockRow {
  type: MaterialType
  opening: number
  received: number
  now: number
}

/** One row per live material. A clubbed type's kg are counted under the type it was clubbed into. */
export function buildStockRows(types: MaterialType[], opening: OpeningLine[], received: Map<string, number>): StockRow[] {
  const target = new Map(types.map((t) => [t.id, t.clubbedInto ?? t.id]))
  const sums = new Map<string, { opening: number; received: number }>()
  const add = (id: string, field: 'opening' | 'received', kg: number) => {
    const to = target.get(id) ?? id
    const s = sums.get(to) ?? { opening: 0, received: 0 }
    s[field] += kg
    sums.set(to, s)
  }
  for (const o of opening) add(o.materialTypeId, 'opening', o.kg)
  for (const [id, kg] of received) add(id, 'received', kg)
  return types
    .filter((t) => !t.clubbedInto && (t.active || sums.has(t.id)))
    .map((t) => {
      const s = sums.get(t.id) ?? { opening: 0, received: 0 }
      return { type: t, opening: s.opening, received: s.received, now: s.opening + s.received }
    })
}
