import { useState } from 'react'
import type { Heat, HeatNoCorrection } from '../../types/heat'
import { useLanguage } from '../../context/LanguageContext'
import { BilingualText } from '../ui/BilingualText'
import { heatNoFromNumber } from '../../lib/heatNumber'

interface HeatNoChangeCardProps {
  heat: Heat
  /** Supervisor (heat not closed), Plant Head and Owner can change the number directly. */
  canChange: boolean
  /** Plant Head / Owner check changes made by someone else. */
  canAcknowledge: boolean
  currentUserId: string
  /** Changes on this heat that are still waiting for a check (status 'applied'). */
  unchecked: HeatNoCorrection[]
  onChange: (newHeatNo: string, reason: string) => Promise<{ error?: { en: string; hi: string } }>
  onAcknowledge: (correctionId: string) => Promise<void>
  /** Fixed part of this heat's number (furnace, month, year), e.g. CL26-. */
  getPrefix: () => Promise<string | null>
}

export function HeatNoChangeCard({
  heat,
  canChange,
  canAcknowledge,
  currentUserId,
  unchecked,
  onChange,
  onAcknowledge,
  getPrefix,
}: HeatNoChangeCardProps) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<{ en: string; hi: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [prefix, setPrefix] = useState<string | null>(null)

  if (!canChange && unchecked.length === 0) return null

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const full = prefix ? heatNoFromNumber(prefix, value) : null
      if (!full) {
        setError({ en: 'Type the heat number (1 to 999).', hi: 'हीट नंबर डालें (1 से 999)।' })
        setBusy(false)
        return
      }
      const result = await onChange(full, reason)
      if (result.error) setError(result.error)
      else {
        setOpen(false)
        setValue('')
        setReason('')
      }
    } catch (err) {
      setError({ en: err instanceof Error ? err.message : 'Could not change the heat number.', hi: 'हीट नंबर नहीं बदला जा सका।' })
    }
    setBusy(false)
  }

  return (
    <section className="space-y-3">
      {unchecked.map((c) => {
        const mine = c.requested_by === currentUserId
        return (
          <div key={c.id} className="rounded-2xl border border-amber-500/50 bg-amber-950/30 p-4">
            <p className="font-semibold text-amber-100">
              {t('Heat no. changed', 'हीट नं. बदला गया')}: {c.original_heat_no} → {c.requested_heat_no}
            </p>
            <p className="text-sm text-slate-300">{c.reason}</p>
            {canAcknowledge && !mine ? (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  await onAcknowledge(c.id)
                  setBusy(false)
                }}
                className="mt-2 min-h-11 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
              >
                {t('Acknowledge change', 'बदलाव स्वीकार करें')}
              </button>
            ) : (
              <p className="mt-1 text-xs text-slate-400">
                {mine && canAcknowledge
                  ? t('Waiting for the Admin or Plant Manager to check (not you).', 'आपका बदलाव: एडमिन या प्लांट मैनेजर जांचेंगे।')
                  : t('Waiting for Plant Manager or Admin to check.', 'प्लांट मैनेजर या एडमिन की जांच बाकी।')}
              </p>
            )}
          </div>
        )
      })}

      {canChange &&
        (!open ? (
          <button
            type="button"
            onClick={() => {
              // Keep the number the heat already has (CL37 or CL26-37 -> 37).
              setValue((heat.heat_no.match(/(\d{1,3})\s*$/)?.[1] ?? '').replace(/^0+(?=\d)/, ''))
              setOpen(true)
              setPrefix(null)
              void getPrefix().then(setPrefix)
            }}
            className="min-h-11 text-sm font-semibold text-sky-300 underline underline-offset-4"
          >
            ✏️ {t('Change heat number', 'हीट नंबर बदलें')}
          </button>
        ) : (
          <div className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
            <BilingualText as="h3" en="Change heat number" hi="हीट नंबर बदलें" className="font-bold" />
            <div className="flex items-center gap-2">
              <span className="text-2xl font-extrabold tracking-wide text-emerald-300">{prefix ?? '…'}</span>
              <input
                value={value}
                disabled={busy || !prefix}
                inputMode="numeric"
                maxLength={3}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 3))}
                aria-label={t('New heat number (only the number part)', 'नया हीट नंबर (सिर्फ़ नंबर)')}
                className="min-h-14 w-28 rounded-xl border border-slate-600 bg-slate-800 px-4 text-2xl font-extrabold tracking-wide text-emerald-300"
              />
            </div>
            <input
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('Why? (optional) e.g. matches heat sheet', 'क्यों? (वैकल्पिक) जैसे हीट शीट से मिलाया')}
              className="min-h-12 w-full rounded-xl border border-slate-600 bg-slate-800 px-4 text-base"
            />
            <p className="text-xs text-slate-400">
              {t('Plant Manager or Admin will see and check this change.', 'प्लांट मैनेजर या एडमिन यह बदलाव देखेंगे।')}
            </p>
            {error && (
              <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-red-200">{t(error.en, error.hi)}</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOpen(false)
                  setError(null)
                }}
                className="min-h-12 rounded-xl border border-slate-600 text-sm font-semibold text-slate-200"
              >
                {t('Cancel', 'रद्द करें')}
              </button>
              <button
                type="button"
                disabled={busy || !value.trim() || !prefix}
                onClick={() => void save()}
                className="min-h-12 rounded-xl bg-emerald-500 text-base font-semibold text-on-accent disabled:opacity-50"
              >
                {busy ? t('Saving…', 'सेव हो रहा है…') : t('Save number', 'नंबर सेव करें')}
              </button>
            </div>
          </div>
        ))}
    </section>
  )
}
