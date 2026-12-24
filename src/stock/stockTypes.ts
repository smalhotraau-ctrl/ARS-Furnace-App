// Maintenance stock (migration 67). Shapes as common.stock_load returns them.
// Stock = last count + received at the gate + brought back - given out. Never typed in directly.

export interface StockItem {
  id: string
  name: string
  nameHi: string
  unit: string
  /** 'tank': LSHS in kg, known from a daily reading instead of being given out by hand. */
  kind: 'count' | 'tank'
  /** Bought in another unit (bolts in boxes). buyFactor: stock units in one bought unit; null = not known yet. */
  buyUnit: string | null
  buyFactor: number | null
  min: number | null
  active: boolean
  /** To be counted now (this week's five, or asked to count again). */
  due: boolean
  counted: boolean
  lastCount: string | null
  /** Null until counted once, and hidden from Maintenance while the item is due for a count. */
  book: number | null
  low: boolean
  onOrder: number
  lastOrdered: string | null
  /** Plant Manager and Admin only. */
  price: number | null
  rate: number | null
  waitingUnits: boolean
}

export type Decision = 'used' | 'damaged' | 'recount' | 'loss'

export interface StockEvent {
  key: string
  item: string
  name: string
  unit: string
  kind: 'issue' | 'came_back' | 'mistake' | 'receipt' | 'count'
  qty: number | null
  at: string
  by: string
  machine?: string | null
  takenBy?: string
  /** Given out by Security at night, entered from their slip. */
  night?: boolean
  ticketNo?: string | null
  /** Issues: how much of it was already taken back. */
  back?: number
  docNo?: string | null
  boughtQty?: number
  boughtUnit?: string
  /** Counts: what the book said. Only Plant Manager and Admin get it, except for the tank. */
  expected?: number | null
  tank?: boolean
  photo?: string | null
  replaced?: boolean
  decision?: Decision
  note?: string | null
  decidedBy?: string
  decidedAt?: string
  pending?: boolean
}

export interface UnlinkedItem {
  id: string
  item: string
  unit: string
  received: number
  docNo: string | null
  dept: string
}

export interface StockData {
  role: string
  items: StockItem[]
  events: StockEvent[]
  takers: string[]
  unlinked: UnlinkedItem[]
}

interface Base extends Record<string, unknown> {
  idempotency_key: string
  at: string
}
export interface IssuePayload extends Base { item_id: string; qty: number; machine_code: string | null; ticket_key: string | null; taken_by: string; night: boolean }
export interface ReturnPayload extends Base { issue_key: string; kind: 'came_back' | 'mistake'; qty: number }
export interface CountPayload extends Base { item_id: string; counted: number; photo: string | null }

export type StockAction =
  | { kind: 'issue'; payload: IssuePayload }
  | { kind: 'return'; payload: ReturnPayload }
  | { kind: 'count'; payload: CountPayload }

export type StockQueueAction = StockAction & {
  /** Who saved it: an entry is only ever uploaded under its own login. */
  userId: string
  username: string
  /** Set when the server refused this entry, in its own words. */
  refusal?: string
}
