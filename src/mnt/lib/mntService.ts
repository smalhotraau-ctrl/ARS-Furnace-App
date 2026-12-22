import { supabase } from '../../lib/supabaseClient'
import { callIdempotent, createInFlightLock } from '../../lib/offlineQueueSync'
import { syncPendingPhotos } from '../../rm/lib/rmPhotoStore'
import type { AppUser } from '../../types/auth'
import {
  enqueueMntAction,
  getMntPendingCount,
  getMntQueue,
  markMntRefused,
  removeMntAction,
  setCachedMntData,
  type CheckPayload,
  type MntAction,
  type MntQueueAction,
  type StepKind,
} from './mntStore'
import type { CheckRun, ListAction, MntData, Ticket } from './mntTypes'

// Maintenance app (migrations 60 and 61). Everything goes through the database functions
// common.maintenance_*; the maintenance tables are closed to the app. Nothing here touches
// furnace.* or material.*.
const common = () => supabase.schema('common')

const SAVE_FUNCTION: Record<MntAction['kind'], string> = {
  check: 'maintenance_save_check',
  breakdown: 'maintenance_report_breakdown',
  step: 'maintenance_ticket_step',
  pass: 'maintenance_pass_create',
  passStep: 'maintenance_pass_step',
  warranty: 'maintenance_warranty_add',
}

export async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await common().rpc(fn, args)
  if (error) throw error
  return data as T
}

export async function fetchMntData(userId: string): Promise<MntData> {
  const data = await call<MntData>('maintenance_load')
  setCachedMntData(userId, data)
  return data
}

// ---------------------------------------------------------------------------
// Saving (kept on the phone first, then uploaded in order)
// ---------------------------------------------------------------------------

export function save(user: AppUser, action: MntAction) {
  enqueueMntAction({ ...action, userId: user.id, username: user.username } as MntQueueAction)
  void syncMntQueue()
}

export function saveCheck(
  user: AppUser,
  check: { machine: string; date: string; notRunning: boolean; lateReason: string | null; answers: { pointId: string; problem: boolean; note: string }[] },
) {
  const payload: CheckPayload = {
    idempotency_key: crypto.randomUUID(),
    machine_code: check.machine,
    check_date: check.date,
    not_running: check.notRunning,
    late_reason: check.lateReason,
    filled_at: new Date().toISOString(),
    answers: check.answers.map((a) =>
      a.problem
        ? { point_id: a.pointId, state: 'problem', note: a.note.trim(), ticket_key: crypto.randomUUID() }
        : { point_id: a.pointId, state: 'ok' },
    ),
  }
  save(user, { kind: 'check', payload })
}

export function reportBreakdown(user: AppUser, b: { machine: string; place: string; problem: string; stopped: boolean; big: boolean }) {
  save(user, {
    kind: 'breakdown',
    payload: {
      idempotency_key: crypto.randomUUID(),
      machine_code: b.machine,
      problem: b.problem.trim(),
      place: b.place.trim() || null,
      stopped: b.stopped,
      big: b.big,
      at: new Date().toISOString(),
    },
  })
}

export function ticketStep(user: AppUser, ticketKey: string, kind: StepKind, note = '', parts = '') {
  save(user, {
    kind: 'step',
    payload: {
      idempotency_key: crypto.randomUUID(),
      ticket_key: ticketKey,
      kind,
      note: note.trim() || null,
      parts: parts.trim() || null,
      at: new Date().toISOString(),
    },
  })
}

const withLock = createInFlightLock<number>()

/** Uploads everything waiting, oldest first. Returns how many are still on this phone. */
export function syncMntQueue(): Promise<number> {
  return withLock(run).finally(() => void syncPendingPhotos().catch(() => undefined))
}

async function run(): Promise<number> {
  if (!navigator.onLine || getMntPendingCount() === 0) return getMntPendingCount()
  const { data } = await supabase.auth.getSession()
  const userId = data.session?.user.id
  if (!userId) return getMntPendingCount()

  const tried = new Set<string>()
  // Read the queue afresh each time, so an entry saved during the upload goes too.
  for (;;) {
    const action = getMntQueue().find((a) => a.userId === userId && !tried.has(a.payload.idempotency_key))
    if (!action) break
    const key = action.payload.idempotency_key
    tried.add(key)
    const { result, error, refused } = await callIdempotent(common, SAVE_FUNCTION[action.kind], action.payload)
    if (!error && result === 'stale' && action.kind === 'passStep') {
      // Goods moved: a step that no longer fits is kept and shown, never dropped quietly.
      markMntRefused(key, 'stale')
    } else if (!error) {
      // 'already' / 'stale': someone else got there first. The server's record stands.
      removeMntAction(key)
    } else if (refused) {
      markMntRefused(key, String((error as { message?: unknown }).message ?? ''))
    } else {
      // Network or server trouble: keep the order and try again later.
      break
    }
  }
  return getMntPendingCount()
}

// ---------------------------------------------------------------------------
// Plant Head / Owner (online only)
// ---------------------------------------------------------------------------

export const setClosedDay = (day: string, closed: boolean) => call<null>('maintenance_set_closed_day', { p_day: day, p_closed: closed })

export const changeList = (action: ListAction, payload: Record<string, unknown>) =>
  call<'applied' | 'waiting'>('maintenance_change_list', { p_action: action, p_payload: payload })

export const decideChange = (id: string, approve: boolean) => call<null>('maintenance_decide_change', { p_id: id, p_approve: approve })

export const fetchHistory = (machine: string) => call<Ticket[]>('maintenance_history', { p_machine: machine })

export const fetchCheckReport = (from: string, to: string) =>
  call<{ runs: CheckRun[]; missed: { machine: string; date: string }[] }>('maintenance_report', { p_kind: 'checks', p_from: from, p_to: to })

export const fetchTicketReport = (from: string, to: string) =>
  call<Ticket[]>('maintenance_report', { p_kind: 'tickets', p_from: from, p_to: to })
