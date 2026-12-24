import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { callIdempotent, createInFlightLock } from './offlineQueueSync'
import type { AppUser } from '../types/auth'

// Production shift handover (migration 66). Start and Hand over are kept on the phone first and
// uploaded in order (listed in pendingUploads.ts); scores are worked out by the database.
const common = () => supabase.schema('common')

export type ShiftProblem = 'breakdown' | 'power' | 'scale' | 'material' | 'other'

export interface ShiftStats {
  score: number
  output: number
  onTime: number
  discipline: number
  stagesDone: number
  stagesTimed: number
  stagesOnTime: number
  heatsFinished: number
  kgCharged: number
  taps: number
  burstTaps: number
  heatsTouched: number
  heatsWithTemp: number
  temps: number
  spectro: number
  heatsCast: number
  castWithSpectro: number
  castWeighed: number
  handoverOnTime: boolean
}

export interface Shift {
  key: string
  supervisor: string
  supervisorId: string
  kind: 'day' | 'night'
  date: string
  plannedEnd: string
  startedAt: string
  operators: number | null
  handedOverAt: string | null
  problems: string[]
  note: string | null
  stats: ShiftStats | null
  /** Still only on this phone. */
  pending?: boolean
}

export interface ShiftMe {
  open: Shift | null
  last: Shift | null
  lastHandover: { supervisor: string; at: string; problems: string[]; note: string | null } | null
  streak: number
}

export interface StageRow {
  heatNo: string
  furnace: string
  stage: string
  start: string
  finish: string | null
  by: string | null
  finishedBy: string | null
}

type ShiftAction =
  | { kind: 'start'; userId: string; payload: { idempotency_key: string; operator_count: number; at: string } }
  | { kind: 'handover'; userId: string; payload: { idempotency_key: string; shift_key: string; problems: string[]; note: string; at: string } }

const QUEUE_KEY = 'shift:queue'
const ME_KEY = 'shift:me:'
export const SHIFT_CHANGED = 'shift:changed'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function getQueue(): ShiftAction[] {
  return readJson<ShiftAction[]>(QUEUE_KEY, [])
}

function setQueue(q: ShiftAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  window.dispatchEvent(new Event(SHIFT_CHANGED))
}

export function getShiftPendingCount(): number {
  return getQueue().length
}

/** Day 8 am – 8 pm, night 8 pm – 8 am, India time (same rule as the database). */
export function shiftFor(at: Date): { kind: 'day' | 'night'; plannedEnd: string } {
  const ist = new Date(at.getTime() + 5.5 * 3600_000)
  const h = ist.getUTCHours()
  const kind = h >= 6 && h < 18 ? 'day' : 'night'
  const base = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()))
  if (kind === 'night' && h < 6) base.setUTCDate(base.getUTCDate() - 1)
  const endIst = kind === 'day' ? base.getTime() + 20 * 3600_000 : base.getTime() + 32 * 3600_000
  return { kind, plannedEnd: new Date(endIst - 5.5 * 3600_000).toISOString() }
}

export function startShift(user: AppUser, operators: number): string {
  const key = crypto.randomUUID()
  setQueue([...getQueue(), { kind: 'start', userId: user.id, payload: { idempotency_key: key, operator_count: operators, at: new Date().toISOString() } }])
  void syncShiftQueue()
  return key
}

export function handOver(user: AppUser, shiftKey: string, problems: ShiftProblem[], note: string) {
  setQueue([
    ...getQueue(),
    { kind: 'handover', userId: user.id, payload: { idempotency_key: crypto.randomUUID(), shift_key: shiftKey, problems, note: note.trim(), at: new Date().toISOString() } },
  ])
  void syncShiftQueue()
}

const withLock = createInFlightLock<number>()

export function syncShiftQueue(): Promise<number> {
  return withLock(async () => {
    if (!navigator.onLine || getQueue().length === 0) return getQueue().length
    const { data } = await supabase.auth.getSession()
    const userId = data.session?.user.id
    if (!userId) return getQueue().length
    for (;;) {
      const action = getQueue().find((a) => a.userId === userId)
      if (!action) break
      const { error, refused } = await callIdempotent(common, action.kind === 'start' ? 'shift_start' : 'shift_handover', action.payload)
      if (!error || refused) {
        // A refusal (e.g. this login is no longer a supervisor) can never succeed: drop it.
        setQueue(getQueue().filter((a) => a.payload.idempotency_key !== action.payload.idempotency_key))
      } else {
        break
      }
    }
    return getQueue().length
  })
}

export async function fetchShiftMe(userId: string): Promise<ShiftMe> {
  const { data, error } = await common().rpc('shift_me')
  if (error) throw error
  try {
    localStorage.setItem(ME_KEY + userId, JSON.stringify(data))
  } catch {
    // Storage full: still works online.
  }
  return data as ShiftMe
}

export async function fetchShiftBoard(from: Date, to: Date): Promise<{ shifts: Shift[]; stages: StageRow[] }> {
  const { data, error } = await common().rpc('shift_board', { p_from: from.toISOString(), p_to: to.toISOString() })
  if (error) throw error
  return data as { shifts: Shift[]; stages: StageRow[] }
}

/** The supervisor's shift, including a start or handover still waiting on this phone. */
export function useMyShift(user: AppUser | null) {
  const [me, setMe] = useState<ShiftMe | null>(() => (user ? readJson<ShiftMe | null>(ME_KEY + user.id, null) : null))
  const [queue, setQ] = useState<ShiftAction[]>(getQueue)
  const reload = useCallback(async () => {
    if (!user) return
    await syncShiftQueue().catch(() => undefined)
    try {
      setMe(await fetchShiftMe(user.id))
    } catch {
      // Offline: keep the last copy.
    }
  }, [user])
  useEffect(() => {
    void reload()
    const onChange = () => setQ(getQueue())
    const onOnline = () => void reload()
    const timer = window.setInterval(() => void reload(), 5 * 60_000)
    window.addEventListener(SHIFT_CHANGED, onChange)
    window.addEventListener('online', onOnline)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(SHIFT_CHANGED, onChange)
      window.removeEventListener('online', onOnline)
    }
  }, [reload])

  const mine = user ? queue.filter((a) => a.userId === user.id) : []
  const pendingStart = mine.find((a) => a.kind === 'start')
  const pendingHandover = mine.find((a) => a.kind === 'handover')
  let open: Shift | null = me?.open ?? null
  if (pendingStart && user && (!open || open.key !== pendingStart.payload.idempotency_key)) {
    const { kind, plannedEnd } = shiftFor(new Date(pendingStart.payload.at))
    open = {
      key: pendingStart.payload.idempotency_key, supervisor: user.username, supervisorId: user.id, kind, date: pendingStart.payload.at.slice(0, 10),
      plannedEnd, startedAt: pendingStart.payload.at, operators: pendingStart.payload.operator_count, handedOverAt: null,
      problems: [], note: null, stats: null, pending: true,
    }
  }
  if (open && pendingHandover && pendingHandover.payload.shift_key === open.key) open = null
  return { me, open, reload, waiting: mine.length }
}
