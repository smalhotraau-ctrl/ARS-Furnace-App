// Maintenance offline storage: saves waiting to upload, and the last loaded data so the screens
// still open on a weak network. Listed in src/lib/pendingUploads.ts so Sign out uploads it first.
import type { MntData } from './mntTypes'
import type { PassCreatePayload, PassData, PassStepPayload, WarrantyPayload } from './passTypes'

const QUEUE_KEY = 'mnt:queue'
const DATA_KEY = 'mnt:data:'
const PASS_KEY = 'mnt:passes:'
const DRAFT_KEY = 'mnt:draft:'

export type StepKind = 'started' | 'fixed' | 'verified' | 'sent_back' | 'cancelled'

export interface CheckPayload extends Record<string, unknown> {
  idempotency_key: string
  machine_code: string
  check_date: string
  not_running: boolean
  late_reason: string | null
  filled_at: string
  answers: { point_id: string; state: 'ok' | 'problem'; note?: string; ticket_key?: string }[]
}

export interface BreakdownPayload extends Record<string, unknown> {
  idempotency_key: string
  machine_code: string
  problem: string
  place: string | null
  stopped: boolean
  big: boolean
  at: string
}

export interface StepPayload extends Record<string, unknown> {
  idempotency_key: string
  ticket_key: string
  kind: StepKind
  note: string | null
  parts: string | null
  at: string
}

export type MntAction =
  | { kind: 'check'; payload: CheckPayload }
  | { kind: 'breakdown'; payload: BreakdownPayload }
  | { kind: 'step'; payload: StepPayload }
  | { kind: 'pass'; payload: PassCreatePayload }
  | { kind: 'passStep'; payload: PassStepPayload }
  | { kind: 'warranty'; payload: WarrantyPayload }

export type MntQueueAction = MntAction & {
  /** Who saved it: an entry is only ever uploaded under its own login. */
  userId: string
  username: string
  /** Set when the server refused this entry (its own words, or 'stale': the gate pass had moved on). */
  refusal?: string
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export const MNT_CHANGED = 'mnt:changed'

export function getMntQueue(): MntQueueAction[] {
  return readJson<MntQueueAction[]>(QUEUE_KEY, [])
}

function setMntQueue(queue: MntQueueAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
  window.dispatchEvent(new Event(MNT_CHANGED))
}

/** Throws if the phone cannot keep the entry, so the person is told instead of losing it. */
export function enqueueMntAction(action: MntQueueAction) {
  setMntQueue([...getMntQueue(), action])
}

export function removeMntAction(key: string) {
  setMntQueue(getMntQueue().filter((a) => a.payload.idempotency_key !== key))
}

export function markMntRefused(key: string, refusal: string) {
  setMntQueue(getMntQueue().map((a) => (a.payload.idempotency_key === key ? { ...a, refusal } : a)))
}

export function getMntPendingCount(): number {
  return getMntQueue().length
}

export function getCachedMntData(userId: string): MntData | null {
  return readJson<MntData | null>(DATA_KEY + userId, null)
}

export function setCachedMntData(userId: string, data: MntData) {
  try {
    localStorage.setItem(DATA_KEY + userId, JSON.stringify(data))
  } catch {
    // Storage full or blocked: the screens still work online.
  }
}

export function getCachedPasses(userId: string): PassData | null {
  return readJson<PassData | null>(PASS_KEY + userId, null)
}

export function setCachedPasses(userId: string, data: PassData) {
  try {
    localStorage.setItem(PASS_KEY + userId, JSON.stringify(data))
  } catch {
    // Storage full or blocked: the screens still work online.
  }
}

// A half-filled check survives a reload (an app update, a closed browser). Kept for one day's check.
export function readDraft<T>(name: string): T | null {
  return readJson<T | null>(DRAFT_KEY + name, null)
}

export function writeDraft(name: string, value: unknown | null) {
  try {
    if (value == null) localStorage.removeItem(DRAFT_KEY + name)
    else {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(DRAFT_KEY) && readJson<{ day?: string }>(k, {}).day !== (value as { day?: string }).day) localStorage.removeItem(k)
      }
      localStorage.setItem(DRAFT_KEY + name, JSON.stringify(value))
    }
  } catch {
    // A draft is a convenience only.
  }
}
