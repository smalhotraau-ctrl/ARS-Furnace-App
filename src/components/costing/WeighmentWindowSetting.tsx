import { useEffect, useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'

// Owner: hours the Supervisor has after Cleaning to enter the weights. After that the heat shows
// as "Weighment overdue" on the Plant Head and Owner dashboards. Nothing is ever blocked.
export function WeighmentWindowSetting({ hours, onSave }: { hours: number; onSave: (hours: number) => Promise<void> }) {
  const { t } = useLanguage()
  const [value, setValue] = useState(String(hours))
  const [saving, setSaving] = useState(false)
  useEffect(() => setValue(String(hours)), [hours])
  const parsed = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(parsed) && parsed > 0 && parsed <= 48

  return (
    <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 px-4 py-4">
      <p className="font-semibold text-slate-100">{t('Weighment window', 'वज़न की समय सीमा')}</p>
      <p className="text-sm text-slate-400">
        {t(
          'Hours after Cleaning to enter the output weights. After that the heat shows as “Weighment overdue” on your and the Plant Manager’s dashboard.',
          'क्लीनिंग के बाद आउटपुट वज़न दर्ज करने के घंटे। उसके बाद हीट आपके और प्लांट मैनेजर के डैशबोर्ड पर “वज़न में देरी” दिखेगी।',
        )}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="number"
          inputMode="decimal"
          min={0.5}
          max={48}
          step={0.5}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={t('Weighment window in hours', 'घंटों में समय सीमा')}
          className="min-h-11 w-24 rounded-lg border border-slate-600 bg-slate-900 px-3 text-right text-base text-slate-100"
        />
        <span className="text-sm text-slate-300">{t('hours', 'घंटे')}</span>
        <button
          type="button"
          disabled={!valid || saving || parsed === hours}
          onClick={async () => {
            setSaving(true)
            try {
              await onSave(parsed)
            } finally {
              setSaving(false)
            }
          }}
          className="min-h-11 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-on-accent disabled:opacity-50"
        >
          {saving ? t('Saving…', 'सेव हो रहा है…') : t('Save', 'सेव करें')}
        </button>
      </div>
    </section>
  )
}
