import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { callIdempotent, createInFlightLock } from '../lib/offlineQueueSync'
import { supabase } from '../lib/supabaseClient'
import { keepPhoto } from '../mnt/lib/passService'
import { syncPendingPhotos } from '../rm/lib/rmPhotoStore'
import type { AppUser } from '../types/auth'
import { STOCK_ROLES, mergeStock } from './stockLogic'
import type { Decision, StockAction, StockData, StockEvent, StockQueueAction } from './stockTypes'

// Maintenance stock (migration 67). The stock tables are closed to the app: everything goes through
// common.stock_*. Giving out, taking back and counting are kept on the phone first and uploaded in
// order (listed in src/lib/pendingUploads.ts). The item list and the answers to shortages are online.
// Not linked to furnace heats or Raw Material stock.
const common = () => supabase.schema('common')

const QUEUE_KEY = 'stock:queue'
const DATA_KEY = 'stock:data:'
const CHANGED = 'stock:changed'
const REFRESH_MS = 60 * 1000

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const getQueue = () => readJson<StockQueueAction[]>(QUEUE_KEY, [])
export const getStockPendingCount = () => getQueue().length

function setQueue(queue: StockQueueAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
  window.dispatchEvent(new Event(CHANGED))
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await common().rpc(fn, args)
  if (error) throw error
  return data as T
}

/** Throws if the phone cannot keep the entry, so the person is told instead of losing it. */
function save(user: AppUser, action: StockAction) {
  setQueue([...getQueue(), { ...action, userId: user.id, username: user.username } as StockQueueAction])
  void syncStockQueue()
}

const stamp = () => ({ idempotency_key: crypto.randomUUID(), at: new Date().toISOString() })

/** Night slips count as the end of that day, so a count the next morning compares correctly. */
const endOfNight = (day: string) => new Date(`${day}T23:59:00+05:30`).toISOString()

/** `night`: the date of the night Security gave it out, or null when it is given out now. */
export function giveOut(user: AppUser, i: { itemId: string; qty: number; machine: string | null; ticketKey: string | null; takenBy: string; night: string | null }) {
  save(user, { kind: 'issue', payload: { ...stamp(), ...(i.night ? { at: endOfNight(i.night) } : {}), night: i.night != null, item_id: i.itemId, qty: i.qty, machine_code: i.machine, ticket_key: i.ticketKey, taken_by: i.takenBy.trim() } })
}

export function takeBack(user: AppUser, issue: StockEvent, kind: 'came_back' | 'mistake', qty: number) {
  save(user, { kind: 'return', payload: { ...stamp(), issue_key: issue.key, kind, qty } })
}

export async function saveCount(user: AppUser, itemId: string, counted: number, photo: Blob | null = null) {
  save(user, { kind: 'count', payload: { ...stamp(), item_id: itemId, counted, photo: photo ? await keepPhoto(photo) : null } })
}

const withLock = createInFlightLock<number>()
const SAVE_FUNCTION: Record<StockAction['kind'], string> = { issue: 'stock_issue', return: 'stock_return', count: 'stock_count' }

/** Uploads everything waiting, oldest first. Returns how many are still on this phone. */
export function syncStockQueue(): Promise<number> {
  return withLock(run).finally(() => void syncPendingPhotos().catch(() => undefined))
}

async function run(): Promise<number> {
  if (!navigator.onLine || getStockPendingCount() === 0) return getStockPendingCount()
  const { data } = await supabase.auth.getSession()
  const userId = data.session?.user.id
  if (!userId) return getStockPendingCount()
  const tried = new Set<string>()
  for (;;) {
    const action = getQueue().find((a) => a.userId === userId && a.refusal == null && !tried.has(a.payload.idempotency_key))
    if (!action) break
    const key = action.payload.idempotency_key
    tried.add(key)
    const { error, refused } = await callIdempotent(common, SAVE_FUNCTION[action.kind], action.payload)
    if (!error) setQueue(getQueue().filter((a) => a.payload.idempotency_key !== key))
    else if (refused) {
      // Kept and shown with the server's own words, never dropped quietly.
      const words = String((error as { message?: unknown }).message ?? '')
      setQueue(getQueue().map((a) => (a.payload.idempotency_key === key ? { ...a, refusal: words } : a)))
    } else break
  }
  return getStockPendingCount()
}

export const dropRefusedStock = (key: string) => setQueue(getQueue().filter((a) => a.payload.idempotency_key !== key))

// ---------------------------------------------------------------------------
// Online only
// ---------------------------------------------------------------------------

export interface ItemDraft {
  id?: string
  idempotency_key: string
  name: string
  name_hi: string
  unit: string
  buy_unit?: string | null
  buy_factor?: number | null
  min_qty?: number | null
  rate?: number | null
  active?: boolean
}
/** Returns the item's id. */
export const saveItem = (item: ItemDraft) => call<string>('stock_item_save', { p: item })
export const linkIndentItem = (indentItem: string, item: string | null, factor: number | null) =>
  call<string>('stock_link', { p_indent_item: indentItem, p_item: item, p_factor: factor })
export const decideShortage = (count: string, decision: Decision, note: string) =>
  call<string>('stock_decide', { p_count: count, p_decision: decision, p_note: note })
export const fetchStockReport = (from: string, to: string) => call<StockEvent[]>('stock_report', { p_from: from, p_to: to })

// ---------------------------------------------------------------------------
// The screen's data
// ---------------------------------------------------------------------------

/** Last saved copy at once, then fresh each minute. Does nothing for logins without stock. */
export function useStock(user: AppUser | null) {
  const { t } = useLanguage()
  const userId = user && STOCK_ROLES.includes(user.role) ? user.id : ''
  const [server, setServer] = useState<StockData | null>(() => (userId ? readJson<StockData | null>(DATA_KEY + userId, null) : null))
  const [queue, setShown] = useState<StockQueueAction[]>(getQueue)
  const [error, setError] = useState<string | null>(null)

  const fetchNow = useCallback(async () => {
    const data = await call<StockData>('stock_load')
    setServer(data)
    try {
      localStorage.setItem(DATA_KEY + userId, JSON.stringify(data))
    } catch {
      // Storage full: the screens still work online.
    }
  }, [userId])

  const reload = useCallback(async () => {
    if (!userId || !navigator.onLine) return
    await syncStockQueue().catch(() => undefined)
    try {
      await fetchNow()
      setShown(getQueue())
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [userId, fetchNow, t])

  useEffect(() => {
    void reload()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    const onOnline = () => void reload()
    const timer = window.setInterval(onVisible, REFRESH_MS)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reload])

  // An uploaded entry stays on screen until the server's copy holds it, so the figure never jumps back.
  const shown = useRef(queue)
  shown.current = queue
  useEffect(() => {
    if (!userId) return
    const onChanged = () => {
      const next = getQueue()
      const uploaded = shown.current.filter((a) => a.refusal == null && !next.some((b) => b.payload.idempotency_key === a.payload.idempotency_key))
      if (uploaded.length === 0 || !navigator.onLine) return setShown(next)
      setShown([...uploaded, ...next])
      void fetchNow().catch(() => undefined).finally(() => setShown(getQueue()))
    }
    window.addEventListener(CHANGED, onChanged)
    return () => window.removeEventListener(CHANGED, onChanged)
  }, [userId, fetchNow])

  const mine = useMemo(() => queue.filter((a) => a.userId === userId), [queue, userId])
  const data = useMemo(() => (server ? mergeStock(server, mine) : null), [server, mine])
  return { data, queue: mine, error, reload }
}
