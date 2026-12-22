import { useState } from 'react'
import type { HeatOutput } from '../../types/output'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'

// Shows a Plant Head correction of the output: Supervisor's figures → corrected figures, the
// reason, and whether the Owner has acknowledged it. The Owner acknowledges here.
export function OutputEditNotice({
  output,
  isOwner,
  onAcknowledge,
}: {
  output: HeatOutput
  isOwner: boolean
  onAcknowledge: () => Promise<void>
}) {
  const { t } = useLanguage()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!output.edited_at || !output.original_values) return null
  const o = output.original_values
  const rows: Array<[string, number | null, number | null]> = [
    [t('Ingot kg', 'इंगट किलो'), o.ingot_kg, output.ingot_kg],
    [t('Dross kg', 'ड्रॉस किलो'), o.dross_kg, output.dross_kg],
    [t('Rejection kg', 'रिजेक्शन किलो'), o.rejection_kg, output.rejection_kg],
    [t('Iron kg', 'आयरन किलो'), o.iron_kg, output.iron_kg],
    [t('Exceptional kg', 'असाधारण किलो'), o.exceptional_kg, output.exceptional_kg],
  ]
  const changed = rows.filter(([, a, b]) => Number(a ?? 0) !== Number(b ?? 0))
  const acked = Boolean(output.edit_acknowledged_at)

  return (
    <section
      className={`space-y-3 rounded-2xl border p-4 ${acked ? 'border-slate-700 bg-slate-800/40' : 'border-amber-500/60 bg-amber-950/30'}`}
    >
      <p className={`font-bold ${acked ? 'text-slate-100' : 'text-amber-100'}`}>
        {t('Output corrected by Plant Manager', 'प्लांट मैनेजर द्वारा आउटपुट सुधारा गया')} · {new Date(output.edited_at).toLocaleString()}
      </p>
      <ul className="space-y-1 text-sm text-slate-200">
        {changed.map(([label, a, b]) => (
          <li key={label}>
            {label}: {Number(a ?? 0).toLocaleString('en-IN')} → <b>{Number(b ?? 0).toLocaleString('en-IN')}</b>
          </li>
        ))}
      </ul>
      {output.edit_note && (
        <p className="text-sm text-slate-300">
          {t('Reason', 'कारण')}: {output.edit_note}
        </p>
      )}
      {acked ? (
        <p className="text-sm font-semibold text-emerald-300">
          ✓ {t('Acknowledged by Admin', 'एडमिन द्वारा स्वीकृत')} · {new Date(output.edit_acknowledged_at!).toLocaleString()}
        </p>
      ) : isOwner ? (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await onAcknowledge()
            } catch (err) {
              setError(readableError(err, t))
            } finally {
              setBusy(false)
            }
          }}
          className="min-h-11 rounded-xl bg-amber-500 px-5 text-sm font-bold text-on-accent disabled:opacity-50"
        >
          {t('Acknowledge correction', 'सुधार स्वीकार करें')}
        </button>
      ) : (
        <p className="text-sm font-semibold text-amber-200">{t('Waiting for Admin acknowledgement.', 'एडमिन की स्वीकृति की प्रतीक्षा।')}</p>
      )}
      {error && <p className="text-sm text-red-300">{error}</p>}
    </section>
  )
}
