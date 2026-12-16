import { useLanguage } from '../../context/LanguageContext'

export type FinalReminderChoice = 'record' | 'start' | 'cancel'

// Shown when Casting is started with no Final Spectro report on the heat (owner decision,
// Dec 2026). A reminder, never a block.
export function FinalSampleReminder({ onChoose }: { onChoose: (choice: FinalReminderChoice) => void }) {
  const { t } = useLanguage()
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-500/60 bg-slate-900 p-5 shadow-2xl">
        <p className="text-lg font-bold text-amber-100">⚠ {t('No Final Spectro report yet', 'अभी फाइनल स्पेक्ट्रो रिपोर्ट नहीं')}</p>
        <p className="text-sm text-slate-300">
          {t(
            'Take the Final sample before casting? Once casting starts, the composition can no longer be corrected.',
            'कास्टिंग से पहले फाइनल सैंपल लें? कास्टिंग शुरू होने के बाद संरचना सुधारी नहीं जा सकती।',
          )}
        </p>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onChoose('record')}
            className="min-h-12 w-full rounded-xl bg-emerald-500 px-4 text-base font-bold text-on-accent"
          >
            ⚗️ {t('Record Final report now', 'अभी फाइनल रिपोर्ट दर्ज करें')}
          </button>
          <button
            type="button"
            onClick={() => onChoose('start')}
            className="min-h-12 w-full rounded-xl border border-slate-500 px-4 text-base font-semibold text-slate-200"
          >
            {t('Start Casting anyway', 'फिर भी कास्टिंग शुरू करें')}
          </button>
          <button type="button" onClick={() => onChoose('cancel')} className="min-h-11 w-full text-sm font-semibold text-slate-400">
            {t('Go back', 'वापस')}
          </button>
        </div>
      </div>
    </div>
  )
}
