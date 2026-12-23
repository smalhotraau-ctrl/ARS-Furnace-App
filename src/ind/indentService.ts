import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { callIdempotent, createInFlightLock } from '../lib/offlineQueueSync'
import type { AppUser } from '../types/auth'
import type { Indent, IndentAction, IndentData, IndentQueueAction, NewIndentItem } from './indentTypes'

// Indents (migration 65). The purchase tables are closed to the app: everything goes through the
// database routines common.indent_*. Raising an indent and receiving goods are kept on the phone
// first and uploaded in order (listed in src/lib/pendingUploads.ts); the office steps are online.
const common = () => supabase.schema('common')

const QUEUE_KEY = 'ind:queue'
const DATA_KEY = 'ind:data:'
export const IND_CHANGED = 'ind:changed'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function getIndentQueue(): IndentQueueAction[] {
  return readJson<IndentQueueAction[]>(QUEUE_KEY, [])
}

function setIndentQueue(queue: IndentQueueAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
  window.dispatchEvent(new Event(IND_CHANGED))
}

export function getIndentPendingCount(): number {
  return getIndentQueue().length
}

const SAVE_FUNCTION: Record<IndentAction['kind'], string> = { save: 'indent_save', receive: 'indent_receive' }

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await common().rpc(fn, args)
  if (error) throw error
  return data as T
}

export async function fetchIndents(userId: string): Promise<IndentData> {
  const data = await call<IndentData>('indent_load')
  try {
    localStorage.setItem(DATA_KEY + userId, JSON.stringify(data))
  } catch {
    // Storage full: the screen still works online.
  }
  return data
}

export function getCachedIndents(userId: string): IndentData | null {
  return readJson<IndentData | null>(DATA_KEY + userId, null)
}

function enqueue(user: AppUser, action: IndentAction) {
  setIndentQueue([...getIndentQueue(), { ...action, userId: user.id } as IndentQueueAction])
  void syncIndentQueue()
}

export function raiseIndent(
  user: AppUser,
  indent: { key?: string; dept: string; neededBy: string | null; items: NewIndentItem[]; resend?: boolean },
) {
  enqueue(user, {
    kind: 'save',
    payload: {
      idempotency_key: indent.key ?? crypto.randomUUID(),
      dept: indent.dept.trim(),
      needed_by: indent.neededBy || null,
      items: indent.items,
      resend: indent.resend ?? false,
      at: new Date().toISOString(),
    },
  })
}

export function receiveGoods(user: AppUser, r: { billNo: string; vehicleNo: string; lines: { itemId: string; qty: number }[] }) {
  enqueue(user, {
    kind: 'receive',
    payload: {
      idempotency_key: crypto.randomUUID(),
      bill_no: r.billNo.trim() || null,
      vehicle_no: r.vehicleNo.trim() || null,
      lines: r.lines.filter((l) => l.qty > 0).map((l) => ({ item_id: l.itemId, qty: l.qty })),
      at: new Date().toISOString(),
    },
  })
}

export function dropRefused(key: string) {
  setIndentQueue(getIndentQueue().filter((a) => a.payload.idempotency_key !== key))
}

const withLock = createInFlightLock<number>()

/** Uploads everything waiting, oldest first. Returns how many are still on this phone. */
export function syncIndentQueue(): Promise<number> {
  return withLock(run)
}

async function run(): Promise<number> {
  if (!navigator.onLine || getIndentPendingCount() === 0) return getIndentPendingCount()
  const { data } = await supabase.auth.getSession()
  const userId = data.session?.user.id
  if (!userId) return getIndentPendingCount()
  const tried = new Set<string>()
  for (;;) {
    const action = getIndentQueue().find((a) => a.userId === userId && !a.refusal && !tried.has(a.payload.idempotency_key))
    if (!action) break
    const key = action.payload.idempotency_key
    tried.add(key)
    const { error, refused } = await callIdempotent(common, SAVE_FUNCTION[action.kind], action.payload)
    if (!error) {
      setIndentQueue(getIndentQueue().filter((a) => a.payload.idempotency_key !== key))
    } else if (refused) {
      // Kept and shown with the server's own words, never dropped quietly.
      setIndentQueue(getIndentQueue().map((a) => (a.payload.idempotency_key === key ? { ...a, refusal: String((error as { message?: unknown }).message ?? '') } : a)))
    } else {
      break
    }
  }
  return getIndentPendingCount()
}

// ---------------------------------------------------------------------------
// Office steps (online only)
// ---------------------------------------------------------------------------

export const decideIndent = (
  indentId: string,
  decision: 'approved' | 'sent_back' | 'rejected',
  note: string,
  items: { id: string; rate: number | null; rate_pending: boolean; vendor: string }[],
) => call<string>('indent_decide', { p_indent: indentId, p_decision: decision, p_note: note, p_items: items })

export const savePo = (po: { poNo: string; poDate: string; vendor: string; itemIds: string[]; rates: Record<string, number> }) =>
  call<string>('indent_po', {
    p: { idempotency_key: crypto.randomUUID(), po_no: po.poNo, po_date: po.poDate, vendor: po.vendor, item_ids: po.itemIds, rates: po.rates },
  })

export const saveBillRate = (itemId: string, rate: number, billNo: string, vendor: string) =>
  call<string>('indent_bill_rate', { p_item: itemId, p_rate: rate, p_bill_no: billNo, p_vendor: vendor })

export const shortClose = (indentId: string, note: string) => call<string>('indent_short_close', { p_indent: indentId, p_note: note })

export const setAdminLimit = (limit: number | null) => call<string>('indent_set_admin_limit', { p_limit: limit })

// ---------------------------------------------------------------------------
// The screen's data: server list plus anything still waiting on this phone
// ---------------------------------------------------------------------------

function pendingIndents(user: AppUser, queue: IndentQueueAction[]): Indent[] {
  return queue
    .filter((a) => a.userId === user.id && a.kind === 'save' && !a.payload.resend)
    .map((a) => {
      const p = a.payload as Extract<IndentAction, { kind: 'save' }>['payload']
      return {
        id: null, key: p.idempotency_key, docNo: null, dept: p.dept, neededBy: p.needed_by, status: 'raised' as const,
        shortClosed: false, by: user.username, byMe: true, at: p.at, closedAt: null,
        items: p.items.map((it, i) => ({
          id: `${p.idempotency_key}:${i}`, line: i + 1, item: it.item, partNo: it.part_no || null, unit: it.unit, qty: it.qty,
          stockQty: it.stock_qty, purpose: it.purpose || null, rate: it.rate, rateSource: null, ratePending: false,
          vendor: null, billNo: null, poNo: null, poDate: null, received: 0,
        })),
        events: [], receipts: [], pending: true,
      }
    })
}

export function useIndents(user: AppUser | null) {
  const [data, setData] = useState<IndentData | null>(() => (user ? getCachedIndents(user.id) : null))
  const [queue, setQueue] = useState<IndentQueueAction[]>(getIndentQueue)
  const [error, setError] = useState<unknown>(null)

  const reload = useCallback(async () => {
    if (!user) return
    await syncIndentQueue().catch(() => undefined)
    try {
      setData(await fetchIndents(user.id))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [user])

  useEffect(() => {
    void reload()
    const onChange = () => setQueue(getIndentQueue())
    const onOnline = () => void reload()
    window.addEventListener(IND_CHANGED, onChange)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener(IND_CHANGED, onChange)
      window.removeEventListener('online', onOnline)
    }
  }, [reload])

  // When an entry finishes uploading, read the server's copy (with its ARS number).
  const pendingCount = queue.filter((a) => !a.refusal).length
  const before = useRef(pendingCount)
  useEffect(() => {
    if (pendingCount < before.current) void reload()
    before.current = pendingCount
  }, [pendingCount, reload])

  const serverKeys = new Set(data?.indents.map((d) => d.key) ?? [])
  const indents = user ? [...pendingIndents(user, queue).filter((d) => !serverKeys.has(d.key)), ...(data?.indents ?? [])] : []
  return { data, indents, queue: user ? queue.filter((a) => a.userId === user.id) : [], error, reload }
}
