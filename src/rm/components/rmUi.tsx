import type { ReactNode } from 'react'

// Small shared pieces for the Raw Material screens. Colours use the app's themed slate / sky /
// emerald / amber / rose tokens, so light and dark mode both stay readable.

export function formatKg(kg: number): string {
  return `${kg.toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Today's date in India, as YYYY-MM-DD. */
export function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

export function dayIst(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso))
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-sm text-rose-200">
      {children}
    </p>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-sm text-emerald-200">
      {children}
    </p>
  )
}

export function BigButton({
  children,
  sub,
  onClick,
  disabled,
  type = 'button',
}: {
  children: ReactNode
  sub?: string
  onClick?: () => void
  disabled?: boolean
  type?: 'button' | 'submit'
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className="block min-h-16 w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-semibold text-on-accent disabled:opacity-50"
    >
      {children}
      {sub && <span className="block text-sm font-medium opacity-80">{sub}</span>}
    </button>
  )
}

export function SmallButton({
  children,
  onClick,
  disabled,
  primary,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  primary?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        primary
          ? 'inline-flex min-h-11 items-center whitespace-nowrap rounded-xl bg-sky-500 px-4 text-sm font-semibold text-on-accent disabled:opacity-50'
          : 'inline-flex min-h-11 items-center whitespace-nowrap rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50'
      }
    >
      {children}
    </button>
  )
}

export type ChipTone = 'wait' | 'done' | 'upload' | 'info'

export function Chip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  const cls = {
    wait: 'bg-amber-950 text-amber-200',
    done: 'bg-emerald-950 text-emerald-200',
    upload: 'bg-slate-700 text-slate-200',
    info: 'bg-sky-950 text-sky-200',
  }[tone]
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>{children}</span>
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 ${className}`}>{children}</div>
}

export const inputClass =
  'min-h-11 w-full rounded-xl border border-slate-600 bg-slate-900 px-3 text-base text-slate-100 placeholder:text-slate-500'

export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-slate-200">
        {label}
      </label>
      {children}
    </div>
  )
}
