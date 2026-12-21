import { useEffect, useState } from 'react'

// Number box for the Batch Costing Sheet. Same colour language as the plant's Excel sheet:
//  - "red":  filled in every batch (mandatory) — red border while empty
//  - "blue": a standard pre-filled from Master Admin that the Plant Head may change for this batch
// Accepts negatives (e.g. "Current rate − 10") and keeps what is typed until it is a valid number.
export function CostingNumber({
  value,
  onChange,
  tone,
  disabled = false,
  width = 'w-24',
  ariaLabel,
  satisfied = false,
  missing = false,
}: {
  value: number | null
  onChange: (value: number | null) => void
  tone: 'red' | 'blue'
  disabled?: boolean
  width?: string
  ariaLabel: string
  // For "fill one of these" pairs (LSHS or PNG): no red border once the other one is filled.
  satisfied?: boolean
  // Shown red even when it holds 0 (e.g. a compulsory loss % still at 0).
  missing?: boolean
}) {
  const [text, setText] = useState(value == null ? '' : String(value))

  useEffect(() => {
    const parsed = text.trim() === '' ? null : Number(text)
    if (parsed !== value && !(Number.isNaN(parsed) && value == null)) setText(value == null ? '' : String(value))
    // Only resync when the value changes from outside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const empty = text.trim() === ''
  const border = missing
    ? 'border-red-500 bg-red-950/30'
    : tone === 'red'
      ? empty && !satisfied
        ? 'border-red-500 bg-red-950/30'
        : 'border-slate-600 bg-slate-800'
      : 'border-sky-500/50 bg-slate-800'
  const color = tone === 'blue' ? 'text-sky-300' : 'text-slate-100'

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      disabled={disabled}
      value={text}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.-]/g, '')
        setText(raw)
        if (raw.trim() === '' || raw === '-') onChange(null)
        else if (Number.isFinite(Number(raw))) onChange(Number(raw))
      }}
      className={`${width} min-h-9 rounded-lg border px-2 text-right tabular-nums outline-none focus:border-emerald-500 disabled:opacity-60 ${border} ${color}`}
    />
  )
}

export function fmt(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return value.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function money(value: number | null | undefined, digits = 2): string {
  return value == null || !Number.isFinite(value) ? '—' : `₹${fmt(value, digits)}`
}
