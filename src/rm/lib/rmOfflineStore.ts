// Raw Material offline storage: the upload queue for Gate Entry and IQC saves, and cached data
// so the phone screens still open on a weak network. Same pattern as the Furnace queues
// (src/lib/*OfflineStore.ts); listed in src/lib/pendingUploads.ts so Sign out uploads it first.
import type { BillDocument, BillingType, MaterialType, Party } from './rmMastersService'
import type { RmServerData } from './rmInwardService'

const QUEUE_KEY = 'rm:queue'
const MASTERS_KEY = 'rm:masters'
const DATA_KEY = 'rm:data'

/** A bill and its billed lines. */
export interface PendingInwardInsert {
  kind: 'inward_insert'
  localId: string
  entry: Record<string, unknown>
  lines: Record<string, unknown>[]
}

/** IQC opens a lot over one or more billed lines. */
export interface PendingLotOpen {
  kind: 'lot_open'
  lotKey: string
  lot: Record<string, unknown>
  lotLines: Record<string, unknown>[]
}

/** One weighment on a lot (the lot may itself still be waiting to upload). */
export interface PendingWeighment {
  kind: 'weighment'
  lotKey: string
  payload: Record<string, unknown>
}

export interface PendingWeighmentCancel {
  kind: 'weighment_cancel'
  weighmentKey: string
}

export interface PendingLotFinish {
  kind: 'lot_finish'
  lotKey: string
}

export type RmAction = PendingInwardInsert | PendingLotOpen | PendingWeighment | PendingWeighmentCancel | PendingLotFinish
export type RmQueueAction = RmAction & { queueId: string; queuedAt: string }

export interface CachedMasters {
  billingTypes: BillingType[]
  materialTypes: MaterialType[]
  parties: Party[]
  /** Older caches (before migration 51) have none. */
  billDocuments?: BillDocument[]
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked: the screen still works online.
  }
}

export function getRmQueue(): RmQueueAction[] {
  return readJson<RmQueueAction[]>(QUEUE_KEY, [])
}

function setRmQueue(queue: RmQueueAction[]) {
  writeJson(QUEUE_KEY, queue)
}

export function enqueueRmAction(action: RmAction) {
  setRmQueue([...getRmQueue(), { ...action, queueId: crypto.randomUUID(), queuedAt: new Date().toISOString() }])
}

export function removeRmQueueAction(queueId: string) {
  setRmQueue(getRmQueue().filter((a) => a.queueId !== queueId))
}

/** Drops every queued action for a lot (used when another phone already sorted those lines). */
export function removeLotActions(lotKey: string) {
  setRmQueue(getRmQueue().filter((a) => !('lotKey' in a) || a.lotKey !== lotKey))
}

export function getRmPendingCount(): number {
  return getRmQueue().length
}

export function getCachedMasters(): CachedMasters | null {
  return readJson<CachedMasters | null>(MASTERS_KEY, null)
}

export function setCachedMasters(m: CachedMasters) {
  writeJson(MASTERS_KEY, m)
}

export function getCachedData(): RmServerData | null {
  return readJson<RmServerData | null>(DATA_KEY, null)
}

export function setCachedData(d: RmServerData) {
  writeJson(DATA_KEY, d)
}
