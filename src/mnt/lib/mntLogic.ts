// Maintenance rules that need no server: who is due, what was missed, what is open. Kept apart from
// the screens so every screen counts the same way.
import type { CheckRun, Machine, MntData, Ticket, TicketStatus } from './mntTypes'
import type { AppUser } from '../../types/auth'
import type { MntQueueAction, StepKind } from './mntStore'

const HOUR = 60 * 60 * 1000
/** Checks are due by 9 PM; after that a machine without one counts as missed. */
export const CHECK_DEADLINE_HOUR = 21
/** A breakdown open longer than this is shown to the Owner. */
export const LONG_BREAKDOWN_HOURS = 24

export function dayIst(at: Date | string = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(at))
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function hourIst(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(now))
}

/** Machines that need a daily check. */
export function dailyMachines(data: MntData): Machine[] {
  const daily = new Set(data.types.filter((t) => t.daily).map((t) => t.code))
  const withPoints = new Set(data.points.map((p) => p.type))
  return data.machines.filter((m) => m.active && daily.has(m.type) && withPoints.has(m.type))
}

export function runFor(data: MntData, code: string, day: string): CheckRun | undefined {
  return data.runs.find((r) => r.machine === code && r.date === day)
}

/** Machines that should have been checked on a past day and were not. */
export function missedOn(data: MntData, day: string): Machine[] {
  if (!data.firstCheck || data.closedDays.includes(day)) return []
  const first = data.firstCheck
  return dailyMachines(data).filter((m) => day >= (m.checkFrom ?? first) && day >= first && !runFor(data, m.code, day))
}

/** Office and building items (air conditioner, EPABX...), as against plant machines. */
export function isFacility(data: MntData, code: string | null): boolean {
  const type = data.machines.find((m) => m.code === code)?.type
  return data.types.some((x) => x.code === type && x.facility === true)
}

export function isOpen(t: Ticket): boolean {
  return t.status === 'reported' || t.status === 'started'
}

/**
 * Who says a repair is really done (owner decision, Dec 2026). Plant machine: Plant Head or Owner.
 * Office item: whoever reported it, or the Owner if that person is away.
 */
export function canConfirm(t: Ticket, user: AppUser): boolean {
  if (user.role === 'admin_owner') return true
  return t.facility ? t.by === user.username : user.role === 'plant_head'
}

/** Office items this person reported that Maintenance has fixed: only they can say it works. */
export function toConfirm(data: MntData | null, user: AppUser | null): Ticket[] {
  return user && data ? data.tickets.filter((t) => t.status === 'fixed' && t.facility && t.by === user.username) : []
}

export function hoursOpen(t: Ticket, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(t.at).getTime()) / HOUR))
}

export function isLong(t: Ticket, now: Date): boolean {
  return isOpen(t) && (t.big || now.getTime() - new Date(t.at).getTime() > LONG_BREAKDOWN_HOURS * HOUR)
}

/** Shown to everyone on the floor until Maintenance marks it fixed. Plant machines only. */
export function doNotUse(t: Ticket): boolean {
  return isOpen(t) && !t.facility && (t.stopped || t.safety)
}

/** Minutes the machine was down: reported until last marked fixed. Null while open. */
export function downMinutes(t: Ticket): number | null {
  if (t.status !== 'fixed' && t.status !== 'verified') return null
  const fixed = [...t.events].reverse().find((e) => e.kind === 'fixed')
  return fixed ? Math.max(0, Math.round((new Date(fixed.at).getTime() - new Date(t.at).getTime()) / 60000)) : null
}

const NEXT: Record<StepKind, { from: TicketStatus[]; to: TicketStatus }> = {
  started: { from: ['reported'], to: 'started' },
  fixed: { from: ['started'], to: 'fixed' },
  verified: { from: ['fixed'], to: 'verified' },
  sent_back: { from: ['fixed'], to: 'reported' },
  cancelled: { from: ['reported', 'started', 'fixed'], to: 'cancelled' },
}

/** Server data plus everything still waiting on this phone, so a save shows at once. */
export function mergeWithQueue(server: MntData, queue: MntQueueAction[]): MntData {
  const runs = [...server.runs]
  const tickets = server.tickets.map((t) => ({ ...t, events: [...t.events] }))
  for (const a of queue) {
    if (a.kind === 'check') {
      const p = a.payload
      if (runs.some((r) => r.key === p.idempotency_key || (r.machine === p.machine_code && r.date === p.check_date))) continue
      const problems: CheckRun['problems'] = []
      for (const x of p.answers) {
        if (x.state !== 'problem') continue
        const point = server.points.find((q) => q.id === x.point_id)
        const words = { en: point?.en ?? '', hi: point?.hi ?? '' }
        const same = tickets.find((t) => isOpen(t) && t.machine === p.machine_code && t.pointEn != null && t.pointEn === point?.en)
        problems.push({ ...words, note: x.note ?? '', ticketNo: same?.no ?? null, cancelled: false })
        if (!same && x.ticket_key) {
          tickets.unshift({
            key: x.ticket_key, no: null, machine: p.machine_code, problem: x.note ?? '', stopped: false, safety: point?.safety ?? false,
            big: false, fromCheck: true, pointEn: words.en, pointHi: words.hi, by: a.username, at: p.filled_at, status: 'reported', events: [], pending: true,
          })
        }
      }
      runs.unshift({
        key: p.idempotency_key, machine: p.machine_code, date: p.check_date, notRunning: p.not_running, late: p.late_reason != null,
        lateReason: p.late_reason, by: a.username, at: p.filled_at, problems, pending: true,
      })
    } else if (a.kind === 'breakdown') {
      const p = a.payload
      if (tickets.some((t) => t.key === p.idempotency_key)) continue
      tickets.unshift({
        key: p.idempotency_key, no: null, machine: p.machine_code, place: p.place, facility: isFacility(server, p.machine_code), problem: p.problem, stopped: p.stopped, safety: false, big: p.big,
        fromCheck: false, pointEn: null, pointHi: null, by: a.username, at: p.at, status: 'reported', events: [], pending: true,
      })
    } else if (a.kind === 'step') {
      const p = a.payload
      const ticket = tickets.find((t) => t.key === p.ticket_key)
      const rule = NEXT[p.kind]
      if (!ticket || ticket.events.some((e) => e.key === p.idempotency_key) || !rule.from.includes(ticket.status)) continue
      ticket.events.push({ key: p.idempotency_key, kind: p.kind, note: p.note, parts: p.parts, by: a.username, at: p.at, pending: true })
      ticket.status = rule.to
    }
  }
  return { ...server, runs, tickets }
}
