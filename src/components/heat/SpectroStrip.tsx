import type { SpectroReport } from '../../types/spectro'
import { isCompositionOutOfSpec } from '../../lib/spectroCalc'
import { SPECTRO_DUE_LABEL, TONE_CLASS, type SpectroDueState } from '../../lib/spectroDue'
import { useLanguage } from '../../context/LanguageContext'

const pretty = (el: string) => el.charAt(0).toUpperCase() + el.slice(1).toLowerCase()

// Latest Spectro result on the heat page, so the Supervisor sees what QA found while deciding
// on additions, plus the sample reminder (process after melting, final before casting).
export function SpectroStrip({
  reports,
  due,
  onRecord,
}: {
  reports: SpectroReport[]
  due: SpectroDueState
  /** Supervisor on a running heat: record a Process or Final report here. */
  onRecord?: (type: 'process' | 'final') => void
}) {
  const { t } = useLanguage()
  const latest = [...reports].sort((a, b) => b.sample_time.localeCompare(a.sample_time))[0]
  const label = SPECTRO_DUE_LABEL[due]
  if (!latest && due === 'not_yet' && !onRecord) return null
  const recordType: 'process' | 'final' = due === 'final_due' || due === 'final_missed' || due === 'done' ? 'final' : 'process'

  return (
    <section className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
          {t('Spectro', 'स्पेक्ट्रो')}
          {latest && (
            <span className="font-semibold normal-case tracking-normal">
              {' · '}
              {latest.report_type === 'final' ? t('Final', 'फाइनल') : t('Process', 'प्रोसेस')}
              {' · '}
              {new Date(latest.sample_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </p>
        {due !== 'not_yet' && due !== 'done' && (
          <span className={`rounded-lg border px-2 py-1 text-xs font-bold ${TONE_CLASS[label.tone]}`}>{t(label.en, label.hi)}</span>
        )}
      </div>
      {latest ? (
        <div className="flex flex-wrap gap-1.5">
          {latest.composition.map((e) => {
            const bad = isCompositionOutOfSpec(e)
            return (
              <span
                key={e.element}
                className={`rounded-lg px-2 py-1 text-sm font-bold tabular-nums ${
                  bad ? 'bg-red-950/50 text-red-200' : 'bg-emerald-950/40 text-emerald-200'
                }`}
              >
                {pretty(e.element)} {e.actual_pct} {bad ? '✗' : '✓'}
              </span>
            )
          })}
        </div>
      ) : (
        <p className="text-sm text-slate-400">{t('No Spectro report yet.', 'अभी कोई स्पेक्ट्रो रिपोर्ट नहीं।')}</p>
      )}
      {onRecord && (
        <button
          type="button"
          onClick={() => onRecord(recordType)}
          className={`min-h-11 w-full rounded-xl text-sm font-bold ${
            due === 'process_due' || due === 'final_due' || due === 'final_missed'
              ? 'bg-emerald-500 text-on-accent'
              : 'border border-slate-600 text-slate-200'
          }`}
        >
          ⚗️ {recordType === 'final' ? t('Record Final report', 'फाइनल रिपोर्ट दर्ज करें') : t('Record Process report', 'प्रोसेस रिपोर्ट दर्ज करें')}
        </button>
      )}
    </section>
  )
}
