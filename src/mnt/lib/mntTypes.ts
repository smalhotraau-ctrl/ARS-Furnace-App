import type { StepKind } from './mntStore'

export interface MachineType {
  code: string
  name: string
  nameHi: string
  daily: boolean
  /** Office and building items: no daily check, and a ticket says where the item is. */
  facility?: boolean
}

export interface Machine {
  code: string
  name: string
  nameHi: string
  type: string
  active: boolean
  checkFrom: string | null
}

export interface CheckPoint {
  id: string
  type: string
  en: string
  hi: string
  safety: boolean
}

export interface CheckRun {
  key: string
  machine: string
  date: string
  notRunning: boolean
  late: boolean
  lateReason: string | null
  by: string
  at: string
  /** ticketNo is null while the check is still only on this phone. */
  problems: { en: string; hi: string; note: string; ticketNo: number | null; ticketDocNo?: string | null; cancelled: boolean }[]
  pending?: boolean
}

export type TicketStatus = 'reported' | 'started' | 'fixed' | 'verified' | 'cancelled'

export interface TicketEvent {
  key: string
  kind: StepKind
  note: string | null
  parts: string | null
  by: string
  at: string
  pending?: boolean
}

export interface Ticket {
  key: string
  no: number | null
  /** e.g. ARS/MT/26-27/0003 (migration 64). Null until it reaches the server. */
  docNo?: string | null
  machine: string
  /** Where it is, e.g. "Accounts room". Office and building items. */
  place?: string | null
  /** The reporter's department (their login's role) at that time. */
  dept?: string | null
  facility?: boolean
  problem: string
  stopped: boolean
  safety: boolean
  big: boolean
  fromCheck: boolean
  pointEn: string | null
  pointHi: string | null
  by: string
  at: string
  status: TicketStatus
  events: TicketEvent[]
  pending?: boolean
}

export type ListAction = 'add_machine' | 'machine_off' | 'machine_on' | 'add_point' | 'edit_point' | 'remove_point'

export interface ListRequest {
  id: string
  action: ListAction
  payload: Record<string, unknown>
  status: 'pending' | 'approved' | 'rejected'
  by: string
  at: string
  /** Added by Maintenance itself, without approval. */
  byMaintenance?: boolean
}

export interface MntData {
  today: string
  firstCheck: string | null
  types: MachineType[]
  machines: Machine[]
  points: CheckPoint[]
  runs: CheckRun[]
  tickets: Ticket[]
  closedDays: string[]
  requests: ListRequest[]
}
