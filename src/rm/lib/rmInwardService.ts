import { supabase } from '../../lib/supabaseClient'
import { createInFlightLock, insertIdempotent, insertManyIdempotent } from '../../lib/offlineQueueSync'
import { fetchBillDocuments, fetchBillingTypes, fetchMaterialTypes, fetchParties, type MaterialType } from './rmMastersService'
import {
  enqueueRmAction,
  getCachedData,
  getCachedMasters,
  getRmPendingCount,
  getRmQueue,
  removeLotActions,
  removeRmQueueAction,
  setCachedData,
  setCachedMasters,
  type CachedMasters,
} from './rmOfflineStore'
import { savePendingPhoto, syncPendingPhotos } from './rmPhotoStore'

// Gate Entry and IQC (migration 44). Reads and writes only material.* — never furnace.*.
//
// A bill (inward entry) has one or more billed lines. Consumable lines go straight into stock.
// The other lines are sorted by IQC in lots: all together (one lot) or line by line (one lot per
// line). A lot gets weighments one at a time and is closed with "Finish Inward QC".
const material = () => supabase.schema('material')

export interface InwardLine {
  id: string
  lineNo: number
  billingTypeCode: string
  consumableTypeId: string | null
  kg: number
  ratePerKg: number | null
}

export interface InwardEntry {
  id: string
  entryDate: string
  partyId: string
  billNo: string
  /** Our own number, e.g. ARS/GRN/26-27/0053. Null until the entry reaches the server. */
  grnNo?: string | null
  vehicleNo: string | null
  enteredBy: string
  enteredAt: string
  lines: InwardLine[]
  /** Codes of the documents the gate ticked as received with the bill. */
  docsReceived: string[]
  /** Where the bill photo is stored (it may still be uploading from the gate phone). */
  photoPath: string | null
  verifiedBy: string | null
  verifiedAt: string | null
  /** Saved on this phone, not yet uploaded. */
  pending?: boolean
}

export interface Weighment {
  key: string
  materialTypeId: string
  kg: number
  createdBy: string
  createdAt: string
  cancelled: boolean
  pending?: boolean
  /** Engine blocks only: how many blocks of each type, e.g. {"2": 10, "bike": 5}. */
  blockCounts?: BlockCounts | null
}

// ---------------------------------------------------------------------------
// Engine blocks and bike kits (migration 56)
// ---------------------------------------------------------------------------

export type BlockKey = '2' | '3' | '4' | '6' | '8' | 'bike'
export type BlockCounts = Partial<Record<BlockKey, number>>

/** Block types IQC counts, and how many iron sleeves one of them holds. */
export const BLOCK_TYPES: { key: BlockKey; sleeves: number; en: string; hi: string }[] = [
  { key: '2', sleeves: 2, en: '2-cylinder blocks', hi: '2-सिलेंडर ब्लॉक' },
  { key: '3', sleeves: 3, en: '3-cylinder blocks', hi: '3-सिलेंडर ब्लॉक' },
  { key: '4', sleeves: 4, en: '4-cylinder blocks', hi: '4-सिलेंडर ब्लॉक' },
  { key: '6', sleeves: 6, en: '6-cylinder blocks', hi: '6-सिलेंडर ब्लॉक' },
  { key: '8', sleeves: 8, en: '8-cylinder blocks', hi: '8-सिलेंडर ब्लॉक' },
  { key: 'bike', sleeves: 1, en: 'Bike kits (1 sleeve each)', hi: 'बाइक किट (हर एक में 1 स्लीव)' },
]

export interface BlockSummaryRow {
  key: BlockKey
  blocks: number
  sleeves: number
  kgPerSleeve: number | null
  ironKg: number | null
}

/** Blocks counted in a lot (live weighments only), by type. Empty when the lot has no blocks. */
export function lotBlocks(lot: IqcLot): BlockSummaryRow[] {
  const total: BlockCounts = {}
  for (const w of liveWeighments(lot))
    for (const [k, n] of Object.entries(w.blockCounts ?? {})) total[k as BlockKey] = (total[k as BlockKey] ?? 0) + Number(n)
  return BLOCK_TYPES.filter((b) => (total[b.key] ?? 0) > 0).map((b) => {
    const blocks = total[b.key] ?? 0
    const kgPer = lot.sleeveKg?.[b.key] ?? null
    return { key: b.key, blocks, sleeves: blocks * b.sleeves, kgPerSleeve: kgPer, ironKg: kgPer == null ? null : blocks * b.sleeves * kgPer }
  })
}

/** Iron in the sleeves of a lot's blocks: 0 without blocks, null until the Owner enters the sleeve weight. */
export function lotSleeveIron(lot: IqcLot): number | null {
  const rows = lotBlocks(lot)
  if (rows.length === 0) return 0
  if (rows.some((r) => r.ironKg == null)) return null
  return rows.reduce((a, r) => a + (r.ironKg ?? 0), 0)
}

export function lotNeedsSleeveWeight(lot: IqcLot): boolean {
  return lotBlocks(lot).length > 0 && !lot.sleeveKg
}

export async function setSleeveWeights(lotId: string, kg: Partial<Record<BlockKey, number>>): Promise<void> {
  const { error } = await material().rpc('set_sleeve_weights', { p_lot_id: lotId, p_kg: kg })
  if (error) throw error
}

export interface IqcLot {
  /** The lot's idempotency key: the one id that exists both on the phone and on the server. */
  key: string
  id: string | null
  lotNo: number | null
  /** e.g. ARS/LOT/26-27/0010. Null until the lot reaches the server. */
  docNo?: string | null
  inwardEntryId: string
  lineIds: string[]
  openedBy: string
  openedAt: string
  finishedBy: string | null
  finishedAt: string | null
  checkedBy: string | null
  checkedAt: string | null
  weighments: Weighment[]
  pending?: boolean
  finishPending?: boolean
  /** Kg of one iron sleeve per block type, entered by the Owner at the final check. */
  sleeveKg?: Partial<Record<BlockKey, number>> | null
}

export interface RmServerData {
  entries: InwardEntry[]
  lots: IqcLot[]
}

export function isConsumableLine(l: Pick<InwardLine, 'billingTypeCode'>): boolean {
  return l.billingTypeCode === 'CONSUMABLES'
}

export function sortableLines(e: InwardEntry): InwardLine[] {
  return e.lines.filter((l) => !isConsumableLine(l))
}

export function liveWeighments(lot: IqcLot): Weighment[] {
  return lot.weighments.filter((w) => !w.cancelled)
}

export function isLotFinished(lot: IqcLot): boolean {
  return lot.finishedAt != null || lot.finishPending === true
}

/** Lines of this bill not yet taken into any lot. */
export function unsortedLines(e: InwardEntry, lots: IqcLot[]): InwardLine[] {
  const taken = new Set(lots.flatMap((l) => l.lineIds))
  return sortableLines(e).filter((l) => !taken.has(l.id))
}

export type EntryStatus = 'upload' | 'waiting' | 'in_progress' | 'sorted' | 'stock'

export function entryStatus(e: InwardEntry, lots: IqcLot[]): EntryStatus {
  if (e.pending) return 'upload'
  const sortable = sortableLines(e)
  if (sortable.length === 0) return 'stock'
  if (unsortedLines(e, lots).length > 0) return 'waiting'
  const mine = lots.filter((l) => l.inwardEntryId === e.id)
  return mine.every(isLotFinished) ? 'sorted' : 'in_progress'
}

export function lotBilledKg(lot: IqcLot, entry: InwardEntry | undefined): number {
  if (!entry) return 0
  return entry.lines.filter((l) => lot.lineIds.includes(l.id)).reduce((a, l) => a + l.kg, 0)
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
    const [billingTypes, materialTypes, parties, billDocuments] = await Promise.all([
      fetchBillingTypes(),
      fetchMaterialTypes(),
      fetchParties(),
      fetchBillDocuments().catch(() => getCachedMasters()?.billDocuments ?? []),
    ])
    const m = { billingTypes, materialTypes, parties, billDocuments }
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
// Reading
// ---------------------------------------------------------------------------

function num(v: unknown): number {
  return v == null ? 0 : Number(v)
}

function str(v: unknown): string | null {
  return v == null ? null : String(v)
}

function rowToLine(r: Record<string, unknown>): InwardLine {
  return {
    id: String(r.id),
    lineNo: num(r.line_no),
    billingTypeCode: String(r.billing_type_code),
    consumableTypeId: str(r.consumable_type_id),
    kg: num(r.kg),
    ratePerKg: r.rate_per_kg == null ? null : num(r.rate_per_kg),
  }
}

function rowToEntry(r: Record<string, unknown>): InwardEntry {
  const lines = (Array.isArray(r.inward_lines) ? r.inward_lines : []) as Record<string, unknown>[]
  return {
    id: String(r.id),
    entryDate: String(r.entry_date),
    partyId: String(r.party_id),
    billNo: String(r.bill_no),
    grnNo: str(r.doc_no),
    vehicleNo: str(r.vehicle_no),
    enteredBy: String(r.entered_by),
    enteredAt: String(r.entered_at),
    lines: lines.map(rowToLine).sort((a, b) => a.lineNo - b.lineNo),
    docsReceived: Array.isArray(r.docs_received) ? (r.docs_received as unknown[]).map(String) : [],
    photoPath: str(r.photo_path),
    verifiedBy: str(r.verified_by),
    verifiedAt: str(r.verified_at),
  }
}

function rowToLot(r: Record<string, unknown>): IqcLot {
  // Lines released by a removed lot belong to no lot any more (migration 53).
  const lotLines = ((Array.isArray(r.iqc_lot_lines) ? r.iqc_lot_lines : []) as Record<string, unknown>[]).filter(
    (x) => x.released !== true,
  )
  const ws = (Array.isArray(r.iqc_weighments) ? r.iqc_weighments : []) as Record<string, unknown>[]
  return {
    key: String(r.idempotency_key),
    id: String(r.id),
    lotNo: r.lot_no == null ? null : num(r.lot_no),
    docNo: str(r.doc_no),
    inwardEntryId: String(r.inward_entry_id),
    lineIds: lotLines.map((x) => String(x.inward_line_id)),
    openedBy: String(r.opened_by),
    openedAt: String(r.opened_at),
    finishedBy: str(r.finished_by),
    finishedAt: str(r.finished_at),
    checkedBy: str(r.checked_by),
    checkedAt: str(r.checked_at),
    sleeveKg: r.sleeve_kg && typeof r.sleeve_kg === 'object' ? (r.sleeve_kg as Partial<Record<BlockKey, number>>) : null,
    weighments: ws
      .map((w) => ({
        key: String(w.idempotency_key),
        materialTypeId: String(w.material_type_id),
        kg: num(w.kg),
        createdBy: String(w.created_by),
        createdAt: String(w.created_at),
        cancelled: w.cancelled_at != null,
        blockCounts: w.block_counts && typeof w.block_counts === 'object' ? (w.block_counts as BlockCounts) : null,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }
}

async function fetchServerData(days: number): Promise<RmServerData> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const [entriesRes, lotsRes] = await Promise.all([
    material()
      .from('inward_entries')
      .select('*, inward_lines(*)')
      .is('removed_at', null)
      .gte('entered_at', since)
      .order('entered_at', { ascending: false })
      .limit(500),
    material()
      .from('iqc_lots')
      .select('*, iqc_lot_lines(inward_line_id, released), iqc_weighments(*), inward_entries(*, inward_lines(*))')
      .is('removed_at', null)
      // Open lots and lots not yet checked are always shown, however old; the rest by date.
      .or(`finished_at.is.null,checked_at.is.null,opened_at.gte.${since}`)
      .order('opened_at', { ascending: false })
      .limit(500),
  ])
  if (entriesRes.error) throw entriesRes.error
  if (lotsRes.error) throw lotsRes.error
  const entries = new Map<string, InwardEntry>()
  for (const r of entriesRes.data ?? []) {
    const e = rowToEntry(r as Record<string, unknown>)
    entries.set(e.id, e)
  }
  const lots: IqcLot[] = []
  for (const r of (lotsRes.data ?? []) as Record<string, unknown>[]) {
    const lot = rowToLot(r)
    // A lot that never got its bill lines (two phones raced for the same line) is ignored.
    if (lot.lineIds.length === 0) continue
    lots.push(lot)
    const embedded = Array.isArray(r.inward_entries) ? r.inward_entries[0] : r.inward_entries
    if (embedded && !entries.has(lot.inwardEntryId)) entries.set(lot.inwardEntryId, rowToEntry(embedded as Record<string, unknown>))
  }
  return { entries: [...entries.values()].sort((a, b) => b.enteredAt.localeCompare(a.enteredAt)), lots }
}

/** Server data plus everything still waiting on this phone, so a save shows at once. */
function mergeWithQueue(server: RmServerData): RmServerData {
  const entries = server.entries.map((e) => ({ ...e }))
  const lots = server.lots.map((l) => ({ ...l, weighments: l.weighments.map((w) => ({ ...w })) }))
  const byKey = new Map(lots.map((l) => [l.key, l]))
  for (const a of getRmQueue()) {
    if (a.kind === 'inward_insert') {
      if (entries.some((e) => e.id === a.localId)) continue
      entries.unshift({
        ...rowToEntry({ ...a.entry, id: a.localId, entered_at: a.queuedAt, inward_lines: a.lines.map((l) => ({ ...l, id: l.idempotency_key })) }),
        pending: true,
      })
    } else if (a.kind === 'lot_open') {
      if (byKey.has(a.lotKey)) continue
      const lot: IqcLot = {
        key: a.lotKey,
        id: null,
        lotNo: null,
        inwardEntryId: String(a.lot.inward_entry_id),
        lineIds: a.lotLines.map((x) => String(x.inward_line_id)),
        openedBy: String(a.lot.opened_by),
        openedAt: a.queuedAt,
        finishedBy: null,
        finishedAt: null,
        checkedBy: null,
        checkedAt: null,
        weighments: [],
        pending: true,
      }
      lots.unshift(lot)
      byKey.set(a.lotKey, lot)
    } else if (a.kind === 'weighment') {
      const lot = byKey.get(a.lotKey)
      const p = a.payload
      if (lot && !lot.weighments.some((w) => w.key === p.idempotency_key))
        lot.weighments.push({
          key: String(p.idempotency_key),
          materialTypeId: String(p.material_type_id),
          kg: num(p.kg),
          createdBy: String(p.created_by),
          createdAt: a.queuedAt,
          cancelled: false,
          pending: true,
          blockCounts: (p.block_counts as BlockCounts | undefined) ?? null,
        })
    } else if (a.kind === 'weighment_cancel') {
      for (const lot of lots) for (const w of lot.weighments) if (w.key === a.weighmentKey) w.cancelled = true
    } else if (a.kind === 'lot_finish') {
      const lot = byKey.get(a.lotKey)
      if (lot && !lot.finishedAt) lot.finishPending = true
    }
  }
  return { entries, lots }
}

export async function fetchRmData(days = 30): Promise<RmServerData> {
  if (navigator.onLine) {
    await syncRmQueue().catch(() => undefined)
    try {
      const server = await fetchServerData(days)
      setCachedData(server)
      return mergeWithQueue(server)
    } catch (err) {
      if (!getCachedData()) throw err
    }
  }
  return mergeWithQueue(getCachedData() ?? { entries: [], lots: [] })
}

// ---------------------------------------------------------------------------
// Saving (offline-first, idempotent)
// ---------------------------------------------------------------------------

function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

export interface NewBillLine {
  billingTypeCode: string
  consumableTypeId: string | null
  kg: number
  ratePerKg: number | null
}

export interface NewBill {
  partyId: string
  billNo: string
  vehicleNo: string
  lines: NewBillLine[]
  docsReceived: string[]
  /** The bill photo, already compressed. Saved on the phone and uploaded with the queue. */
  photo: Blob
}

function kick() {
  if (navigator.onLine) {
    void syncRmQueue()
    void syncPendingPhotos()
  }
}

export async function saveBill(userId: string, bill: NewBill): Promise<void> {
  const key = crypto.randomUUID()
  const photoPath = `entries/${key}.jpg`
  // Photo first: if the phone cannot keep it, nothing is saved and the gate is told.
  await savePendingPhoto(photoPath, bill.photo)
  enqueueRmAction({
    kind: 'inward_insert',
    localId: key,
    entry: {
      idempotency_key: key,
      entry_date: todayIst(),
      party_id: bill.partyId,
      bill_no: bill.billNo.trim(),
      vehicle_no: bill.vehicleNo.trim() || null,
      entered_by: userId,
      docs_received: bill.docsReceived,
      photo_path: photoPath,
    },
    lines: bill.lines.map((l, i) => ({
      idempotency_key: crypto.randomUUID(),
      line_no: i + 1,
      billing_type_code: l.billingTypeCode,
      consumable_type_id: l.billingTypeCode === 'CONSUMABLES' ? l.consumableTypeId : null,
      kg: l.kg,
      rate_per_kg: l.ratePerKg,
      entered_by: userId,
    })),
  })
  kick()
}

/** Opens one lot over the given billed lines. Returns the lot's key. */
export function openLot(userId: string, inwardEntryId: string, lineIds: string[]): string {
  const lotKey = crypto.randomUUID()
  enqueueRmAction({
    kind: 'lot_open',
    lotKey,
    lot: { idempotency_key: lotKey, inward_entry_id: inwardEntryId, opened_by: userId },
    lotLines: lineIds.map((id) => ({ idempotency_key: crypto.randomUUID(), inward_line_id: id, created_by: userId })),
  })
  kick()
  return lotKey
}

export function addWeighment(userId: string, lotKey: string, materialTypeId: string, kg: number, blockCounts?: BlockCounts): void {
  enqueueRmAction({
    kind: 'weighment',
    lotKey,
    payload: {
      idempotency_key: crypto.randomUUID(),
      material_type_id: materialTypeId,
      kg,
      created_by: userId,
      ...(blockCounts ? { block_counts: blockCounts } : {}),
    },
  })
  kick()
}

/** A weighment still on the phone is simply removed; an uploaded one is marked cancelled. */
export function cancelWeighment(weighmentKey: string): void {
  const queued = getRmQueue().find((a) => a.kind === 'weighment' && a.payload.idempotency_key === weighmentKey)
  if (queued) removeRmQueueAction(queued.queueId)
  else enqueueRmAction({ kind: 'weighment_cancel', weighmentKey })
  kick()
}

export function finishLot(lotKey: string): void {
  enqueueRmAction({ kind: 'lot_finish', lotKey })
  kick()
}

const withRmSyncLock = createInFlightLock<number>()

export function syncRmQueue(): Promise<number> {
  return withRmSyncLock(runRmQueueSync)
}

/** Lots this phone opened that another phone had already started on the same bill lines. */
const droppedLots: string[] = []

export function takeDroppedLots(): string[] {
  return droppedLots.splice(0, droppedLots.length)
}

/** Lots the Owner removed while this phone still had unsent saves for them (migration 53). */
const removedNotices: string[] = []

export function takeRemovedNotices(): string[] {
  return removedNotices.splice(0, removedNotices.length)
}

async function lotRemoved(lotKey: string): Promise<boolean> {
  const { data } = await material().from('iqc_lots').select('removed_at').eq('idempotency_key', lotKey).maybeSingle()
  return !!data && data.removed_at != null
}

async function billRemoved(entryId: string): Promise<boolean> {
  const { data } = await material().from('inward_entries').select('removed_at').eq('id', entryId).maybeSingle()
  return !!data && data.removed_at != null
}

async function lotIdForKey(lotKey: string, cache: Map<string, string>): Promise<string | null> {
  if (cache.has(lotKey)) return cache.get(lotKey)!
  const { data } = await material().from('iqc_lots').select('id').eq('idempotency_key', lotKey).maybeSingle()
  if (!data) return null
  cache.set(lotKey, String(data.id))
  return String(data.id)
}

async function runRmQueueSync(): Promise<number> {
  if (!navigator.onLine) return getRmPendingCount()
  const lotIds = new Map<string, string>()

  for (const action of [...getRmQueue()]) {
    // Skip anything removed by an earlier step of this same pass.
    if (!getRmQueue().some((a) => a.queueId === action.queueId)) continue
    const earlier = getRmQueue().slice(0, getRmQueue().findIndex((a) => a.queueId === action.queueId))

    if (action.kind === 'inward_insert') {
      const { row, error } = await insertIdempotent(material, 'inward_entries', action.entry)
      if (error || !row) continue
      const lines = action.lines.map((l) => ({ ...l, inward_entry_id: String(row.id) }))
      const res = await insertManyIdempotent(material, 'inward_lines', lines)
      if (res.error) continue
      removeRmQueueAction(action.queueId)
      continue
    }

    if (action.kind === 'lot_open') {
      // Another phone may already have taken one of these lines into its own lot.
      const lineIds = action.lotLines.map((x) => String(x.inward_line_id))
      const { data: taken, error: takenErr } = await material()
        .from('iqc_lot_lines')
        .select('inward_line_id, iqc_lots!inner(idempotency_key)')
        .in('inward_line_id', lineIds)
        .eq('released', false)
      if (takenErr) continue
      const byOther = (taken ?? []).some((t) => {
        const lot = (Array.isArray(t.iqc_lots) ? t.iqc_lots[0] : t.iqc_lots) as { idempotency_key?: string } | null
        return lot?.idempotency_key !== action.lotKey
      })
      if (byOther) {
        droppedLots.push(action.lotKey)
        removeLotActions(action.lotKey)
        continue
      }
      const { row, error } = await insertIdempotent(material, 'iqc_lots', action.lot)
      if (error && (await billRemoved(String(action.lot.inward_entry_id)))) {
        removedNotices.push(action.lotKey)
        removeLotActions(action.lotKey)
        continue
      }
      if (error || !row) continue
      lotIds.set(action.lotKey, String(row.id))
      const res = await insertManyIdempotent(
        material,
        'iqc_lot_lines',
        action.lotLines.map((x) => ({ ...x, lot_id: String(row.id) })),
      )
      if (res.error) continue
      removeRmQueueAction(action.queueId)
      continue
    }

    if (action.kind === 'weighment') {
      if (earlier.some((a) => a.kind === 'lot_open' && a.lotKey === action.lotKey)) continue
      const lotId = await lotIdForKey(action.lotKey, lotIds)
      if (!lotId) continue
      const { row, error } = await insertIdempotent(material, 'iqc_weighments', { ...action.payload, lot_id: lotId })
      if (error && (await lotRemoved(action.lotKey))) {
        removedNotices.push(action.lotKey)
        removeLotActions(action.lotKey)
        continue
      }
      if (error || !row) continue
      removeRmQueueAction(action.queueId)
      continue
    }

    if (action.kind === 'weighment_cancel') {
      const { error } = await material().rpc('cancel_weighment', { p_idempotency_key: action.weighmentKey })
      if (error) continue
      removeRmQueueAction(action.queueId)
      continue
    }

    if (action.kind === 'lot_finish') {
      // Every weighment and cancel of this lot must be on the server before it is closed.
      const blocked = earlier.some(
        (a) => (a.kind === 'lot_open' || a.kind === 'weighment') && a.lotKey === action.lotKey,
      ) || earlier.some((a) => a.kind === 'weighment_cancel')
      if (blocked) continue
      const { error } = await material().rpc('finish_iqc_lot', { p_lot_key: action.lotKey })
      if (error && (await lotRemoved(action.lotKey))) {
        removedNotices.push(action.lotKey)
        removeRmQueueAction(action.queueId)
        continue
      }
      if (error) continue
      removeRmQueueAction(action.queueId)
    }
  }
  return getRmPendingCount()
}

// ---------------------------------------------------------------------------
// Office: checking lots, opening stock, stock
// ---------------------------------------------------------------------------

export async function checkIqcLot(lotId: string): Promise<void> {
  const { error } = await material().rpc('check_iqc_lot', { p_lot_id: lotId })
  if (error) throw error
}

/** How many lots this person finished on the same day (IST) — for the report. */
export async function countLotsFinishedSameDay(userId: string, finishedAt: string): Promise<number | null> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(finishedAt))
  const start = new Date(`${day}T00:00:00+05:30`).toISOString()
  const end = new Date(new Date(start).getTime() + 24 * 60 * 60 * 1000).toISOString()
  const { count, error } = await material()
    .from('iqc_lots')
    .select('id', { count: 'exact', head: true })
    .eq('finished_by', userId)
    .gte('finished_at', start)
    .lt('finished_at', end)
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

// ---------------------------------------------------------------------------
// Office check (migration 51)
// ---------------------------------------------------------------------------

export interface OfficeChanges {
  party_id?: string
  bill_no?: string
  vehicle_no?: string
  docs_received?: string[]
  lines?: { id: string; kg?: number; rate_per_kg?: number | null; billing_type_code?: string; consumable_type_id?: string | null }[]
}

/** Applies any corrections (each logged with the reason) and marks the bill verified. */
export async function officeCheckBill(entryId: string, changes: OfficeChanges, reason: string): Promise<void> {
  const { error } = await material().rpc('office_check_bill', { p_entry_id: entryId, p_changes: changes, p_reason: reason })
  if (error) throw error
}

/** Gate corrects a bill he entered, until the Office checks it (migration 55). Each change is logged. */
export async function gateCorrectBill(entryId: string, changes: OfficeChanges, reason: string): Promise<void> {
  const { error } = await material().rpc('gate_correct_bill', { p_entry_id: entryId, p_changes: changes, p_reason: reason })
  if (error) throw error
}

export interface Correction {
  id: string
  entryId: string
  lineId: string | null
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string
  correctedBy: string
  correctedAt: string
}

export async function fetchCorrections(entryIds: string[]): Promise<Correction[]> {
  if (entryIds.length === 0) return []
  const { data, error } = await material()
    .from('inward_corrections')
    .select('*')
    .in('inward_entry_id', entryIds)
    .order('corrected_at')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    entryId: String(r.inward_entry_id),
    lineId: str(r.inward_line_id),
    field: String(r.field),
    oldValue: str(r.old_value),
    newValue: str(r.new_value),
    reason: String(r.reason),
    correctedBy: String(r.corrected_by),
    correctedAt: String(r.corrected_at),
  }))
}

// ---------------------------------------------------------------------------
// Owner removes a wrong bill or IQC lot (migration 53)
// ---------------------------------------------------------------------------

export async function removeBill(entryId: string, reason: string): Promise<void> {
  const { error } = await material().rpc('remove_bill', { p_entry_id: entryId, p_reason: reason })
  if (error) throw error
}

export async function removeIqcLot(lotId: string, reason: string): Promise<void> {
  const { error } = await material().rpc('remove_iqc_lot', { p_lot_id: lotId, p_reason: reason })
  if (error) throw error
}

export interface RemovedItem {
  kind: 'bill' | 'lot'
  id: string
  label: string
  partyId: string | null
  removedAt: string
  removedBy: string | null
  reason: string
}

/** What the Owner removed in the last `days` days, newest first. */
export async function fetchRemoved(days = 60): Promise<RemovedItem[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const [b, l] = await Promise.all([
    material().from('inward_entries').select('id, bill_no, doc_no, party_id, removed_at, removed_by, removed_reason').gte('removed_at', since),
    material()
      .from('iqc_lots')
      .select('id, lot_no, doc_no, removed_at, removed_by, removed_reason, inward_entries(bill_no, party_id, removed_at)')
      .gte('removed_at', since),
  ])
  if (b.error) throw b.error
  if (l.error) throw l.error
  const items: RemovedItem[] = []
  for (const r of b.data ?? [])
    items.push({
      kind: 'bill',
      id: String(r.id),
      label: `${r.doc_no ? `${String(r.doc_no)} · ` : ''}${String(r.bill_no)}`,
      partyId: str(r.party_id),
      removedAt: String(r.removed_at),
      removedBy: str(r.removed_by),
      reason: String(r.removed_reason ?? ''),
    })
  for (const r of (l.data ?? []) as Record<string, unknown>[]) {
    const e = (Array.isArray(r.inward_entries) ? r.inward_entries[0] : r.inward_entries) as Record<string, unknown> | null
    // Lots removed together with their bill are already covered by the bill's line.
    if (e && e.removed_at != null) continue
    items.push({
      kind: 'lot',
      id: String(r.id),
      label: `${r.doc_no ?? r.lot_no ?? ''}${e ? ` · ${String(e.bill_no)}` : ''}`,
      partyId: e ? str(e.party_id) : null,
      removedAt: String(r.removed_at),
      removedBy: str(r.removed_by),
      reason: String(r.removed_reason ?? ''),
    })
  }
  return items.sort((a, c) => c.removedAt.localeCompare(a.removedAt))
}

/** How a lot is named on screen: its ARS number, or the old running number until it has one. */
export function lotRef(lot: { docNo?: string | null; lotNo: number | null }): string {
  return lot.docNo ?? (lot.lotNo != null ? `#${lot.lotNo}` : '')
}

/** "ARS/GRN/26-27/0053 · " in front of a bill, when the entry has its number. */
export function grnPrefix(entry: { grnNo?: string | null } | null | undefined): string {
  return entry?.grnNo ? `${entry.grnNo} · ` : ''
}

// ---------------------------------------------------------------------------
// Change requests for VERIFIED bills (migration 68): Commercial / Plant Manager ask, Admin decides.
// ---------------------------------------------------------------------------

export interface BillChangeRequest {
  id: string
  entryId: string
  changes: OfficeChanges
  reason: string
  requestedBy: string
  requestedAt: string
  status: 'pending' | 'approved' | 'rejected'
  decidedBy: string | null
  decidedAt: string | null
  decisionNote: string | null
}

export async function fetchBillChangeRequests(days = 60): Promise<BillChangeRequest[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const { data, error } = await material()
    .from('bill_change_requests')
    .select('*')
    .or(`status.eq.pending,requested_at.gte.${since}`)
    .order('requested_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    entryId: String(r.inward_entry_id),
    changes: (r.changes ?? {}) as OfficeChanges,
    reason: String(r.reason ?? ''),
    requestedBy: String(r.requested_by),
    requestedAt: String(r.requested_at),
    status: r.status as BillChangeRequest['status'],
    decidedBy: str(r.decided_by),
    decidedAt: str(r.decided_at),
    decisionNote: str(r.decision_note),
  }))
}

export async function requestBillChange(entryId: string, changes: OfficeChanges, reason: string): Promise<void> {
  const { error } = await material().rpc('request_bill_change', { p_entry_id: entryId, p_changes: changes, p_reason: reason })
  if (error) throw error
}

export async function decideBillChange(requestId: string, approve: boolean, note: string): Promise<void> {
  const { error } = await material().rpc('decide_bill_change', { p_request_id: requestId, p_approve: approve, p_note: note })
  if (error) throw error
}
