// Gate pass and warranty rules that need no server, kept in one place so every screen counts the
// same way. The database checks the same rules again (migration 61).
import type { UserRole } from '../../types/auth'
import { addDays } from './mntLogic'
import type { MntQueueAction } from './mntStore'
import type { GatePass, PassData, PassStatus, PassStepKind, Warranty } from './passTypes'

/** Warranties ending within this many days are shown on top. */
export const ENDING_SOON_DAYS = 30

export const passNo = (p: { no: number | null; docNo?: string | null }) =>
  p.docNo ?? (p.no == null ? null : `GP-${String(p.no).padStart(2, '0')}`)
/** A breakdown ticket's number on screen: ARS/MT/26-27/0003, or the old running number until it has one. */
export const ticketRef = (k: { no: number | null; docNo?: string | null }) => k.docNo ?? (k.no == null ? null : String(k.no))

export const passTitle = (p: GatePass) => p.items.map((i) => (i.qty > 1 ? `${i.qty} × ${i.name}` : i.name)).join(', ')

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
}

/** Same day some months later; a day that month does not have becomes its last day (31 Aug + 6 = 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0))
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10)
}

export const daysLate = (p: GatePass, today: string) => (p.status === 'out' ? Math.max(0, daysBetween(p.due, today)) : 0)

/** What waits for this login: the number on its Gate pass tab, and the first group on that screen. */
export function needsRole(p: GatePass, role: UserRole): boolean {
  if (role === 'rm_gate') return p.status === 'approved'
  if (role === 'maintenance') return p.status === 'back' || p.status === 'stopped'
  return p.status === 'waiting' || p.status === 'stopped'
}

export const isLive = (w: Warranty, today: string) => w.ends >= today
export const endsSoon = (w: Warranty, today: string) => isLive(w, today) && w.ends <= addDays(today, ENDING_SOON_DAYS)

export const liveFor = (data: PassData | null, machine: string | null, today: string) =>
  machine && data ? data.warranties.filter((w) => w.machine === machine && w.starts <= today && isLive(w, today)) : []

const FROM: Record<PassStepKind, PassStatus[]> = {
  approved: ['waiting', 'stopped'],
  rejected: ['waiting', 'stopped'],
  cancelled: ['waiting', 'approved', 'stopped'],
  went_out: ['approved'],
  stopped: ['approved'],
  came_back: ['out'],
  checked: ['back'],
}

/** Server data plus what is still waiting on this phone, so a save shows at once. */
export function mergePasses(server: PassData, queue: MntQueueAction[]): PassData {
  const passes = server.passes.map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })), events: [...p.events] }))
  const warranties = [...server.warranties]
  const addWarranty = (w: Warranty) => {
    if (!warranties.some((x) => x.key === w.key)) warranties.push(w)
  }
  for (const a of queue) {
    if (a.kind === 'pass') {
      const p = a.payload
      if (passes.some((x) => x.key === p.idempotency_key)) continue
      passes.unshift({
        key: p.idempotency_key, no: null, machine: p.machine_code, fault: p.fault, ticketKey: p.ticket_key, ticketNo: null, vendor: p.vendor,
        vendorPhone: p.vendor_phone || null, due: p.due, value: p.value, challan: p.challan || null, photo: p.photo, by: a.username, at: p.at,
        status: 'waiting', items: p.items.map((i, n) => ({ line: n + 1, name: i.name, serial: i.serial || null, qty: i.qty, back: 0 })), events: [], pending: true,
      })
    } else if (a.kind === 'passStep') {
      const s = a.payload
      const pass = passes.find((x) => x.key === s.pass_key)
      if (!pass || pass.events.some((e) => e.key === s.idempotency_key) || !FROM[s.kind].includes(pass.status)) continue
      pass.events.push({
        key: s.idempotency_key, kind: s.kind, note: s.note || null, vehicle: s.vehicle || null, person: s.person || null, photo: s.photo ?? null,
        billPhoto: s.bill_photo ?? null, repaired: s.repaired ?? null, cost: s.cost ?? null, qty: s.returned?.reduce((n, r) => n + r.qty, 0) ?? null,
        by: a.username, at: s.at, pending: true,
      })
      if (s.kind === 'came_back') {
        for (const r of s.returned ?? []) {
          const item = pass.items.find((i) => i.line === r.line)
          if (item) item.back = Math.min(item.qty, item.back + r.qty)
        }
        pass.status = pass.items.every((i) => i.back >= i.qty) ? 'back' : 'out'
      } else {
        pass.status = s.kind === 'checked' ? 'closed' : s.kind === 'went_out' ? 'out' : s.kind
      }
      if (s.warranty) {
        addWarranty({
          key: s.warranty.key, machine: pass.machine, item: pass.items.map((i) => i.name).join(', '), kind: 'repair', vendor: pass.vendor, vendorPhone: pass.vendorPhone,
          covers: s.warranty.covers || null, starts: s.warranty.starts, months: s.warranty.months, ends: addMonths(s.warranty.starts, s.warranty.months),
          photo: null, passNo: pass.no, passDocNo: pass.docNo ?? null, by: a.username, at: s.at, pending: true,
        })
      }
    } else if (a.kind === 'warranty') {
      const w = a.payload
      addWarranty({
        key: w.idempotency_key, machine: w.machine_code, item: w.item, kind: w.kind, vendor: w.vendor, vendorPhone: w.vendor_phone || null, covers: w.covers || null,
        starts: w.starts, months: w.months, ends: addMonths(w.starts, w.months), photo: w.photo, passNo: null, by: a.username, at: new Date().toISOString(), pending: true,
      })
    }
  }
  warranties.sort((a, b) => a.ends.localeCompare(b.ends) || a.item.localeCompare(b.item))
  return { ...server, passes, warranties }
}

// The code on a printed pass is a link to this app: ".../?pass=12". The phone's own camera opens it.
export const passLink = (no: number) => `${window.location.origin}/?pass=${no}`

export function linkedPassNo(): number | null {
  const n = Number(new URLSearchParams(window.location.search).get('pass'))
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Used once, so a later reload opens the app normally. */
export function clearPassLink() {
  if (linkedPassNo() != null) window.history.replaceState(null, '', window.location.pathname)
}
