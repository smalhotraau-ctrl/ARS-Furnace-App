// When a heat was started, shown in small type next to its heat number everywhere (owner request,
// Dec 2026), e.g. "🕒 17 Dec · 2:50 am". The year is added only when it is not this year.
export function heatStartedText(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const sameYear = d.getFullYear() === new Date().getFullYear()
  const day = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
  return `${day} · ${time}`
}

export function HeatStarted({ at, className = '' }: { at: string | null | undefined; className?: string }) {
  const text = heatStartedText(at)
  if (!text) return null
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-900/50 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-400 ${className}`}
    >
      <span aria-hidden>🕒</span>
      {text}
    </span>
  )
}
