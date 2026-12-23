// Returnable gate passes and warranties (migration 61).

export type PassStatus = 'waiting' | 'approved' | 'rejected' | 'cancelled' | 'stopped' | 'out' | 'back' | 'closed'
export type PassStepKind = 'approved' | 'rejected' | 'cancelled' | 'went_out' | 'stopped' | 'came_back' | 'checked'

export interface PassItem {
  line: number
  name: string
  serial: string | null
  qty: number
  /** How many have come back so far. */
  back: number
}

export interface PassEvent {
  key: string
  kind: PassStepKind
  note: string | null
  vehicle: string | null
  person: string | null
  photo: string | null
  billPhoto: string | null
  repaired: boolean | null
  /** Not sent to the gate. */
  cost: number | null
  qty: number | null
  by: string
  at: string
  pending?: boolean
}

export interface GatePass {
  key: string
  /** Null while the pass is still only on this phone. */
  no: number | null
  /** e.g. ARS/GP/26-27/0001 (migration 64). */
  docNo?: string | null
  machine: string | null
  fault: string
  ticketKey: string | null
  ticketNo: number | null
  ticketDocNo?: string | null
  vendor: string
  vendorPhone: string | null
  due: string
  value: number | null
  challan: string | null
  photo: string
  by: string
  at: string
  status: PassStatus
  items: PassItem[]
  events: PassEvent[]
  pending?: boolean
}

export interface Warranty {
  key: string
  machine: string | null
  item: string
  kind: 'new' | 'repair'
  vendor: string
  vendorPhone: string | null
  covers: string | null
  starts: string
  months: number
  ends: string
  photo: string | null
  passNo: number | null
  passDocNo?: string | null
  by: string
  at: string
  pending?: boolean
}

export interface Company {
  name: string
  address: string | null
  gstin: string | null
  phone: string | null
}

export interface PassData {
  today: string
  company: Company
  machines: { code: string; name: string; nameHi: string }[]
  passes: GatePass[]
  warranties: Warranty[]
  vendors: { name: string; phone: string | null }[]
}

export interface PassCreatePayload extends Record<string, unknown> {
  idempotency_key: string
  ticket_key: string | null
  machine_code: string | null
  fault: string
  vendor: string
  vendor_phone: string
  due: string
  value: number | null
  challan: string
  photo: string
  items: { name: string; serial: string; qty: number }[]
  at: string
}

export interface PassStepPayload extends Record<string, unknown> {
  idempotency_key: string
  pass_key: string
  kind: PassStepKind
  at: string
  note?: string
  vehicle?: string
  person?: string
  photo?: string
  bill_photo?: string
  no_bill?: boolean
  returned?: { line: number; qty: number }[]
  repaired?: boolean
  cost?: number
  warranty?: { key: string; starts: string; months: number; covers: string }
}

export interface WarrantyPayload extends Record<string, unknown> {
  idempotency_key: string
  machine_code: string | null
  item: string
  kind: 'new' | 'repair'
  vendor: string
  vendor_phone: string
  covers: string
  starts: string
  months: number
  photo: string | null
}
