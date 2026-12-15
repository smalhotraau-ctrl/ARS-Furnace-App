import type { CycleLogEntry, CycleStage } from '../../types/heat'
import { CYCLE_STAGE_META } from '../../lib/heatLabels'
import { useLanguage } from '../../context/LanguageContext'

export type StageStartChoice = 'finish_then_start' | 'start' | 'cancel'

// Shown when the Supervisor taps Start while an earlier stage is still running. A warning, never a
// block: they can finish the running stage(s) first, start anyway, or go back (owner decision,
// Dec 2026, after 8 stages were started in 13 seconds on one heat).
export function StageStartWarning({
  stage,
  running,
  onChoose,
}: {
  stage: CycleStage
  running: CycleLogEntry[]
  onChoose: (choice: StageStartChoice) => void
}) {
  const { t } = useLanguage()
  const name = (s: CycleStage) => t(CYCLE_STAGE_META[s].en, CYCLE_STAGE_META[s].hi)
  const runningNames = running.map((e) => name(e.stage)).join(', ')
  const next = name(stage)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-500/60 bg-slate-900 p-5 shadow-2xl">
        <p className="text-lg font-bold text-amber-100">
          ⚠ {runningNames} {running.length === 1 ? t('is still running', 'अभी चल रहा है') : t('are still running', 'अभी चल रहे हैं')}
        </p>
        <p className="text-sm text-slate-300">
          {t(
            `Finish it before starting ${next}? Stage times can never be changed later, so tap at the real moment.`,
            `${next} शुरू करने से पहले इसे समाप्त करें? स्टेज के समय बाद में बदले नहीं जा सकते, इसलिए सही समय पर दबाएँ।`,
          )}
        </p>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onChoose('finish_then_start')}
            className="min-h-12 w-full rounded-xl bg-emerald-500 px-4 text-base font-bold text-on-accent"
          >
            {t(`Finish ${runningNames}, start ${next}`, `${runningNames} समाप्त करें, ${next} शुरू करें`)}
          </button>
          <button
            type="button"
            onClick={() => onChoose('start')}
            className="min-h-12 w-full rounded-xl border border-slate-500 px-4 text-base font-semibold text-slate-200"
          >
            {t(`Start ${next} anyway`, `फिर भी ${next} शुरू करें`)}
          </button>
          <button type="button" onClick={() => onChoose('cancel')} className="min-h-11 w-full text-sm font-semibold text-slate-400">
            {t('Go back', 'वापस')}
          </button>
        </div>
      </div>
    </div>
  )
}
