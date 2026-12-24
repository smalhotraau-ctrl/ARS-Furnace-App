// Indents (migration 65): purchase requests from the departments, approved by the Plant Manager,
// ordered by Commercial and received at the gate. Shapes as common.indent_load returns them.

export type IndentStatus = 'raised' | 'waiting_admin' | 'approved' | 'sent_back' | 'rejected' | 'closed'

export interface IndentItem {
  id: string
  line: number
  item: string
  partNo: string | null
  unit: string
  qty: number
  stockQty: number | null
  /** Picked from the Maintenance stock list (migration 67): the goods add to stock when received. */
  stockItemId?: string | null
  purpose: string | null
  /** Null for logins that may not see rates (Security & Gate), or while the rate is not known. */
  rate: number | null
  rateSource: 'indent' | 'approval' | 'po' | 'bill' | null
  ratePending: boolean
  vendor: string | null
  billNo: string | null
  poNo: string | null
  poDate: string | null
  received: number
}

export interface IndentEvent {
  kind: 'raised' | 'resent' | 'approved' | 'admin_needed' | 'sent_back' | 'rejected' | 'ordered' | 'rate_entered' | 'received' | 'closed' | 'short_closed'
  note: string | null
  by: string | null
  at: string
}

export interface IndentReceipt {
  docNo: string | null
  at: string
  by: string
  billNo: string | null
  vehicleNo: string | null
  lines: { item: string; unit: string; qty: number }[]
}

export interface Indent {
  id: string | null
  key: string
  /** ARS/IND/26-27/0083. Null until the indent reaches the server. */
  docNo: string | null
  dept: string
  neededBy: string | null
  status: IndentStatus
  shortClosed: boolean
  by: string
  byMe: boolean
  at: string
  closedAt: string | null
  items: IndentItem[]
  events: IndentEvent[]
  receipts: IndentReceipt[]
  /** Still only on this phone. */
  pending?: boolean
}

export interface IndentData {
  role: string
  adminLimit: number | null
  indents: Indent[]
}

export interface NewIndentItem {
  item: string
  part_no: string
  unit: string
  qty: number
  stock_qty: number | null
  purpose: string
  rate: number | null
  stock_item_id?: string | null
}

export interface IndentSavePayload extends Record<string, unknown> {
  idempotency_key: string
  dept: string
  needed_by: string | null
  items: NewIndentItem[]
  resend: boolean
  at: string
}

export interface ReceivePayload extends Record<string, unknown> {
  idempotency_key: string
  bill_no: string | null
  vehicle_no: string | null
  lines: { item_id: string; qty: number }[]
  at: string
}

export type IndentAction =
  | { kind: 'save'; payload: IndentSavePayload }
  | { kind: 'receive'; payload: ReceivePayload }

export type IndentQueueAction = IndentAction & {
  /** Who saved it: an entry is only ever uploaded under its own login. */
  userId: string
  /** Set when the server refused this entry, in its own words. */
  refusal?: string
}

/** Items still to come in: approved, not closed, less received than asked for. */
export const remaining = (it: IndentItem) => Math.max(0, it.qty - it.received)
export const isOpen = (d: Indent) => d.status === 'approved'
export const itemValue = (it: IndentItem) => (it.rate == null ? null : it.rate * it.qty)
