// Raw Material offline storage: the upload queue for Gate Entry and IQC saves, and cached lists
// so the phone screens still open on a weak network. Same pattern as the Furnace queues
// (src/lib/*OfflineStore.ts); listed in src/lib/pendingUploads.ts so Sign out uploads it first.
import type { BillingType, MaterialType, Party } from './rmMastersService'
import type { InwardEntry } from './rmInwardService'

const QUEUE_KEY = 'rm:queue'
const MASTERS_KEY = 'rm:masters'
const INWARD_KEY = 'rm:inward'

export interface PendingInwardInsert {
  kind: 'inward_insert'
  localId: string
  payload: Record<string, unknown>
}

export interface PendingIqcInsert {
  kind: 'iqc_insert'
  inwardEntryId: string
  lot: Record<string, unknown>
  lines: Record<string, unknown>[]
}

export type RmQueueAction = (PendingInwardInsert | PendingIqcInsert) & { queueId: string; queuedAt: string }

export interface CachedMasters {
  billingTypes: BillingType[]
  materialTypes: MaterialType[]
  parties: Party[]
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

export function enqueueRmAction(action: PendingInwardInsert | PendingIqcInsert) {
  setRmQueue([...getRmQueue(), { ...action, queueId: crypto.randomUUID(), queuedAt: new Date().toISOString() }])
}

export function removeRmQueueAction(queueId: string) {
  setRmQueue(getRmQueue().filter((a) => a.queueId !== queueId))
}

/** After a truck uploads, IQC saves made against its phone-only id now use the server id. */
export function repointIqcActions(localId: string, serverId: string) {
  setRmQueue(
    getRmQueue().map((a) =>
      a.kind === 'iqc_insert' && a.inwardEntryId === localId
        ? { ...a, inwardEntryId: serverId, lot: { ...a.lot, inward_entry_id: serverId } }
        : a,
    ),
  )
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

export function getCachedInward(): InwardEntry[] {
  return readJson<InwardEntry[]>(INWARD_KEY, [])
}

export function setCachedInward(rows: InwardEntry[]) {
  writeJson(INWARD_KEY, rows)
}
