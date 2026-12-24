import type { UserRole } from '../types/auth'
import { dayIst } from '../mnt/lib/mntLogic'
import type { StockData, StockEvent, StockItem, StockQueueAction } from './stockTypes'

export const STOCK_ROLES: UserRole[] = ['maintenance', 'plant_head', 'admin_owner', 'rm_office', 'qa']
export const isOffice = (role: string) => role === 'plant_head' || role === 'admin_owner'

export const fmtQty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
export const fmtRs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`
export const parseQty = (s: string) => {
  const v = Number(s.replace(/,/g, '').trim())
  return s.trim() === '' || !Number.isFinite(v) ? null : v
}
const round = (n: number) => Math.round(n * 100) / 100

/** "CoverFlux" and "Cover flux" are the same item. */
export const sameName = (s: string) => s.toLowerCase().replace(/[\s._/-]+/g, '')

/** The server's figures, plus what is saved on this phone and not uploaded yet. */
export function mergeStock(server: StockData, queue: StockQueueAction[]): StockData {
  const items = server.items.map((i) => ({ ...i }))
  const events = server.events.map((e) => ({ ...e }))
  const known = new Set(events.map((e) => e.key))
  for (const a of queue) {
    if (a.refusal != null || known.has(a.payload.idempotency_key)) continue
    const p = a.payload
    const base = { key: p.idempotency_key, at: p.at, by: a.username, pending: true }
    if (a.kind === 'return') {
      const issue = events.find((e) => e.key === a.payload.issue_key)
      const item = items.find((i) => i.id === issue?.item)
      if (!issue || !item) continue
      const sinceCount = a.payload.kind === 'came_back' || !item.lastCount || issue.at > item.lastCount
      if (item.book != null && sinceCount) item.book = round(item.book + a.payload.qty)
      issue.back = (issue.back ?? 0) + a.payload.qty
      events.unshift({ ...base, item: item.id, name: item.name, unit: item.unit, kind: a.payload.kind, qty: a.payload.qty, machine: issue.machine, takenBy: issue.takenBy, at: a.payload.kind === 'mistake' ? issue.at : p.at })
      continue
    }
    const item = items.find((i) => i.id === a.payload.item_id)
    if (!item) continue
    if (a.kind === 'issue') {
      // Last night's slip entered after this morning's count is already inside that count.
      if (item.book != null && (!item.lastCount || Date.parse(p.at) > Date.parse(item.lastCount))) item.book = round(item.book - a.payload.qty)
      events.unshift({ ...base, item: item.id, name: item.name, unit: item.unit, kind: 'issue', qty: a.payload.qty, machine: a.payload.machine_code, takenBy: a.payload.taken_by, night: a.payload.night, back: 0 })
    } else {
      item.book = a.payload.counted
      item.due = false
      item.counted = true
      item.lastCount = p.at
      events.unshift({ ...base, item: item.id, name: item.name, unit: item.unit, kind: 'count', qty: a.payload.counted, tank: item.kind === 'tank', photo: a.payload.photo })
    }
    item.low = item.min != null && item.book != null && item.book < item.min
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { ...server, items, events }
}

/** Items the store has to count now: never counted, this week's five, or asked to count again. */
export const toCount = (d: StockData) => d.items.filter((i) => i.active && i.kind === 'count' && (i.due || !i.counted))

/** Tanks with no reading today. */
export const tanksToRead = (d: StockData, today: string) =>
  d.items.filter((i) => i.active && i.kind === 'tank' && !d.events.some((e) => e.kind === 'count' && e.item === i.id && dayIst(e.at) === today))

/** Counted less the book. Null when there was nothing to compare with. */
export const gap = (e: StockEvent) => (e.kind !== 'count' || e.tank || e.replaced || e.expected == null || e.qty == null ? null : round(e.qty - e.expected))

export const shortages = (d: StockData) => d.events.filter((e) => (gap(e) ?? 0) < 0)
/** Still needs an answer from Plant Manager or Admin. */
export const unanswered = (d: StockData) => shortages(d).filter((e) => !e.decision)

/** Received in a unit the stock list cannot convert yet, e.g. boxes with no pieces-per-box. */
export const waitingUnits = (d: StockData) => d.items.filter((i) => i.waitingUnits)

/** The number on the Stock tab: exactly the jobs shown under "To do now" for this login. */
export function stockTodo(d: StockData | null, role: string, today: string): number {
  if (!d) return 0
  if (isOffice(role)) return unanswered(d).length + d.unlinked.length + waitingUnits(d).length
  return role === 'maintenance' ? toCount(d).length + tanksToRead(d, today).length : 0
}

/** How much to order: up to twice the minimum, less what is there and on the way. In the buying unit. */
export function suggestedOrder(i: StockItem): number | null {
  if (i.min == null || i.book == null) return null
  const have = Math.max(i.book, 0) + i.onOrder
  if (have >= i.min) return null
  const need = i.min * 2 - have
  if (i.buyUnit == null) return Math.ceil(need)
  return i.buyFactor ? Math.ceil(need / i.buyFactor) : null
}
/** Enough is there or already on the way, so a new indent deserves a "why". */
export const hasEnough = (i: StockItem) => i.min != null && i.book != null && Math.max(i.book, 0) + i.onOrder >= i.min
