import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../../context/LanguageContext'

// One way to type numbers on the floor: a big keypad in a bottom sheet (centred card on
// desktop). Used for charge kg, temperatures and fuel. `value` is the typed text.
export function NumberPadSheet({
  title,
  subtitle,
  unit,
  value,
  onChange,
  onSave,
  saveLabel,
  onClose,
  closeLabel,
  saving = false,
  children,
  canSave,
}: {
  title: string
  subtitle?: string
  unit: string
  value: string
  onChange: (next: string) => void
  onSave: () => void
  saveLabel: string
  onClose: () => void
  closeLabel?: string
  saving?: boolean
  children?: ReactNode
  canSave?: boolean
}) {
  const { t } = useLanguage()
  const numeric = Number(value)
  const ok = canSave ?? (value !== '' && Number.isFinite(numeric) && numeric > 0)

  function press(key: string) {
    if (key === 'back') return onChange(value.slice(0, -1))
    if (key === '.') return onChange(value.includes('.') ? value : (value || '0') + '.')
    if (value.replace('.', '').length >= 7) return
    onChange(value === '0' ? key : value + key)
  }

  const display =
    value === '' ? '0' : value.endsWith('.') ? `${Math.floor(numeric).toLocaleString('en-IN')}.` : numeric.toLocaleString('en-IN', { maximumFractionDigits: 3 })

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 lg:items-center lg:justify-center" role="dialog" aria-modal="true">
      <button type="button" aria-label={t('Close', 'बंद करें')} onClick={onClose} className="flex-1 lg:absolute lg:inset-0" />
      <div className="relative mx-auto w-full max-w-md space-y-3 rounded-t-3xl border border-slate-700 bg-slate-900 p-4 pb-6 lg:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xl font-extrabold text-slate-100">{title}</p>
            {subtitle && <p className="text-sm text-slate-400">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="min-h-11 shrink-0 rounded-xl border border-slate-600 px-3 text-sm text-slate-300">
            {closeLabel ?? t('Cancel', 'रद्द')}
          </button>
        </div>

        {children}

        <div className="flex items-baseline justify-end gap-2 rounded-2xl bg-slate-950 px-4 py-2">
          <span className="text-4xl font-extrabold tabular-nums text-slate-100">{display}</span>
          <span className="text-lg font-bold text-slate-400">{unit}</span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => press(k)}
              aria-label={k === 'back' ? t('Delete', 'मिटाएँ') : k}
              className="min-h-14 rounded-xl bg-slate-800 text-2xl font-bold text-slate-100 active:bg-slate-700"
            >
              {k === 'back' ? '⌫' : k}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!ok || saving}
          onClick={onSave}
          className="min-h-14 w-full rounded-2xl bg-emerald-500 text-lg font-extrabold text-on-accent disabled:bg-slate-800 disabled:text-slate-500"
        >
          {saveLabel}
        </button>
      </div>
    </div>,
    document.body,
  )
}

export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 rounded-full border-2 px-4 text-sm font-bold ${
        selected ? 'border-emerald-500 bg-emerald-500 text-on-accent' : 'border-slate-600 bg-slate-800 text-slate-200'
      }`}
    >
      {children}
    </button>
  )
}
