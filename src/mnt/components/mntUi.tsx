import { ticketRef } from '../lib/passLogic'
import type { ReactNode } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { ROLE_LABELS, isUserRole } from '../../types/auth'
import { removeMntAction, type MntQueueAction } from '../lib/mntStore'
import type { CheckRun, Machine, MntData, Ticket } from '../lib/mntTypes'

// Small shared pieces for the Maintenance screens. Themed tokens only, so light and dark both read
// well. Violet marks the Maintenance app; the supervisor's tab uses the Furnace green.

export type Accent = 'mnt' | 'furnace' | 'gate'
const PRIMARY: Record<Accent, string> = { mnt: 'bg-purple-300 text-slate-950', furnace: 'bg-emerald-500 text-on-accent', gate: 'bg-sky-500 text-on-accent' }

export function formatWhen(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  })
}

export function formatDay(day: string, language: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
}

export function useNames(data: MntData | null) {
  const { t } = useLanguage()
  return {
    machine: (code: string) => {
      const m = data?.machines.find((x) => x.code === code)
      return m ? t(m.name, m.nameHi) : code
    },
    duration: (minutes: number) => {
      const h = Math.floor(minutes / 60)
      const m = minutes % 60
      return h > 0 ? t(`${h} h ${m} min`, `${h} घं ${m} मि`) : t(`${m} min`, `${m} मिनट`)
    },
  }
}

/** Who reported, with their department: "ravi, Commercial". */
export function useReporter() {
  const { t } = useLanguage()
  return (k: Ticket) => (k.dept && isUserRole(k.dept) ? `${k.by}, ${t(ROLE_LABELS[k.dept].en, ROLE_LABELS[k.dept].hi)}` : k.by)
}

export function Button({
  children, onClick, disabled, kind = 'primary', accent = 'mnt', className = '',
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  kind?: 'primary' | 'plain'
  accent?: Accent
  className?: string
}) {
  const look = kind === 'primary' ? `min-h-14 text-lg font-bold ${PRIMARY[accent]}` : 'min-h-12 border border-slate-500 text-base font-semibold text-slate-100 hover:bg-slate-800'
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`rounded-xl px-4 disabled:opacity-50 ${look} ${className}`}>
      {children}
    </button>
  )
}

export function Choice({ on, tone, onClick, children }: { on: boolean; tone: 'ok' | 'bad' | 'warn'; onClick: () => void; children: ReactNode }) {
  const colour = { ok: 'border-emerald-500 bg-emerald-500 text-on-accent', bad: 'border-red-500 bg-red-500 text-on-accent', warn: 'border-amber-500 bg-amber-500 text-on-accent' }[tone]
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-12 flex-1 rounded-xl border px-2 text-sm font-bold ${on ? colour : 'border-slate-500 text-slate-100'}`}
    >
      {children}
    </button>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-700 bg-slate-800/60 p-4 ${className}`}>{children}</div>
}

export function Chip({ tone, children }: { tone: 'red' | 'amber' | 'green' | 'violet' | 'grey'; children: ReactNode }) {
  const cls = {
    red: 'bg-red-950 text-red-200', amber: 'bg-amber-950 text-amber-200', green: 'bg-emerald-950 text-emerald-200',
    violet: 'bg-purple-950 text-purple-200', grey: 'bg-slate-700 text-slate-200',
  }[tone]
  return <span className={`inline-block shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>{children}</span>
}

export function Heading({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold text-slate-200">{children}</h2>
}

export function Alert({ tone, children }: { tone: 'red' | 'amber' | 'green'; children: ReactNode }) {
  const cls = {
    red: 'border-red-500/60 bg-red-950/60 text-red-100', amber: 'border-amber-500/50 bg-amber-950/50 text-amber-100',
    green: 'border-emerald-500/50 bg-emerald-950/50 text-emerald-100',
  }[tone]
  return <div role={tone === 'green' ? 'status' : 'alert'} className={`rounded-xl border p-3 text-sm ${cls}`}>{children}</div>
}

export const inputClass = 'min-h-12 w-full rounded-xl border border-slate-500 bg-slate-900 px-3 py-2 text-base text-slate-100'

export function StatusChip({ ticket }: { ticket: Ticket }) {
  const { t } = useLanguage()
  switch (ticket.status) {
    case 'reported':
      return <Chip tone="amber">{ticket.events.some((e) => e.kind === 'sent_back') ? t('Sent back', 'वापस भेजा') : t('Reported', 'बताया गया')}</Chip>
    case 'started':
      return <Chip tone="violet">{t('Repair started', 'काम चालू')}</Chip>
    case 'fixed':
      return <Chip tone="green">{t('Fixed', 'ठीक हुआ')}</Chip>
    case 'verified':
      return <Chip tone="green">{t('Verified', 'जाँचा गया')}</Chip>
    case 'cancelled':
      return <Chip tone="grey">{t('Cancelled', 'रद्द')}</Chip>
  }
}

export function TicketCard({ ticket, data, onOpen, extra }: { ticket: Ticket; data: MntData; onOpen: () => void; extra?: ReactNode }) {
  const { t, language } = useLanguage()
  const names = useNames(data)
  const reporter = useReporter()
  return (
    <button type="button" onClick={onOpen} className="block w-full space-y-1 rounded-2xl border border-slate-700 bg-slate-800/60 p-4 text-left hover:bg-slate-800">
      <span className="flex items-start justify-between gap-2">
        <span className="text-lg font-bold text-slate-100">{names.machine(ticket.machine)}</span>
        <StatusChip ticket={ticket} />
      </span>
      {ticket.place && <span className="block break-words text-sm text-slate-300">{ticket.place}</span>}
      {ticket.pointEn && <span className="block text-sm text-slate-300">{t(ticket.pointEn, ticket.pointHi ?? ticket.pointEn)}</span>}
      <span className="block break-words text-slate-100">{ticket.problem}</span>
      <span className="block text-sm text-slate-400">
        {ticket.no != null ? `${t('Ticket', 'टिकट')} ${ticketRef(ticket)}` : t('Not uploaded yet', 'अभी अपलोड नहीं हुआ')} · {reporter(ticket)} · {formatWhen(ticket.at, language)}
      </span>
      {extra}
    </button>
  )
}

export function runTone(run: CheckRun | undefined): 'none' | 'idle' | 'bad' | 'ok' {
  if (!run) return 'none'
  if (run.notRunning) return 'idle'
  return run.problems.some((p) => !p.cancelled) ? 'bad' : 'ok'
}

export function machineLabel(m: Machine, t: (en: string, hi: string) => string) {
  return t(m.name, m.nameHi)
}

function queueLabel(a: MntQueueAction, t: (en: string, hi: string) => string): string {
  switch (a.kind) {
    case 'check':
      return t('Machine check', 'मशीन जाँच')
    case 'breakdown':
      return t('Breakdown report', 'खराबी रिपोर्ट')
    case 'step':
      return t('Repair step', 'मरम्मत का चरण')
    case 'pass':
      return `${t('New gate pass', 'नया गेट पास')} · ${a.payload.items.map((i) => i.name).join(', ')}`
    case 'passStep':
      return { stopped: t('Stopped at the gate', 'गेट पर रोका'), came_back: t('Item came back', 'सामान वापस आया'), checked: t('Check of a returned item', 'वापस आए सामान की जाँच') }[a.payload.kind as string] ?? t('Gate pass step', 'गेट पास का चरण')
    case 'warranty':
      return `${t('Warranty', 'वारंटी')} · ${a.payload.item}`
  }
}

/** What is still only on this phone, and anything the server refused, with a way to clear it. */
export function UploadStatus({ queue, error, onRetry }: { queue: MntQueueAction[]; error: string | null; onRetry: () => void }) {
  const { t } = useLanguage()
  const refused = queue.filter((a) => a.refusal != null)
  const waiting = queue.length - refused.length
  if (queue.length === 0 && !error) return null
  return (
    <div className="space-y-2">
      {error && <Alert tone="red">{error}</Alert>}
      {waiting > 0 && (
        <Alert tone="amber">
          {t(`${waiting} saved on this phone, waiting for internet.`, `${waiting} इसी फ़ोन पर सेव, इंटरनेट का इंतज़ार।`)}{' '}
          <button type="button" onClick={onRetry} className="min-h-10 font-semibold underline">{t('Try now', 'अभी भेजें')}</button>
        </Alert>
      )}
      {refused.map((a) => (
        <Alert key={a.payload.idempotency_key} tone="red">
          <p className="font-semibold">{t('This entry was not accepted. It is still on this phone.', 'यह एंट्री स्वीकार नहीं हुई। यह अभी इसी फ़ोन पर है।')}</p>
          <p>
            {queueLabel(a, t)}
            {'machine_code' in a.payload ? ` · ${String(a.payload.machine_code)}` : ''} · {a.username}
          </p>
          <p>{a.refusal === 'stale' ? t('This gate pass had already moved on. Open it and check, then remove this entry.', 'यह गेट पास पहले ही आगे बढ़ चुका था। खोलकर देखें, फिर यह एंट्री हटाएँ।') : a.refusal}</p>
          <div className="mt-1 flex gap-4">
            <button type="button" onClick={onRetry} className="min-h-10 font-semibold underline">{t('Try again', 'फिर कोशिश करें')}</button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(t('Remove this entry from the phone? It will not be saved.', 'यह एंट्री फ़ोन से हटाएँ? यह सेव नहीं होगी।'))) removeMntAction(a.payload.idempotency_key)
              }}
              className="min-h-10 font-semibold underline"
            >
              {t('Remove', 'हटाएँ')}
            </button>
          </div>
        </Alert>
      ))}
    </div>
  )
}
