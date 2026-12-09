import type { PlanVarianceFlag } from '../../lib/heatService'
import { BilingualText } from '../ui/BilingualText'
import { useLanguage } from '../../context/LanguageContext'
import { OpenHint } from '../ui/OpenHint'

interface PlanVarianceExceptionsPanelProps {
  flags: PlanVarianceFlag[]
  materialNames?: Map<string, string>
  onOpen?: (flag: PlanVarianceFlag) => void
}

export function PlanVarianceExceptionsPanel({ flags, materialNames, onOpen }: PlanVarianceExceptionsPanelProps) {
  const { t } = useLanguage()

  if (flags.length === 0) return null

  return (
    <section className="space-y-3 rounded-2xl border-2 border-orange-500 bg-orange-950/30 p-5">
      <div className="flex items-center justify-between gap-3">
        <BilingualText
          as="h2"
          en="Plan vs Actual Exceptions"
          hi="योजना बनाम वास्तविक अपवाद"
          className="text-lg font-bold text-orange-200"
        />
        <span className="inline-flex items-center rounded-full bg-orange-500 px-3 py-1 text-sm font-extrabold text-on-accent">
          {flags.length} {t('open', 'खुला')}
        </span>
      </div>
      <ul className="space-y-2">
        {flags.slice(0, 12).map((flag) => (
          <li key={`${flag.heat_id}-${flag.material_code}`}>
            <button
              type="button"
              disabled={!onOpen}
              onClick={() => onOpen?.(flag)}
              className="group flex w-full items-start justify-between gap-3 rounded-xl border border-orange-500/50 bg-orange-950/40 px-4 py-3 text-left text-orange-200 hover:bg-orange-950/60 disabled:cursor-default"
            >
              <div>
                <p className="font-bold text-orange-100">
                  {flag.heat_no} · {materialNames?.get(flag.material_code) ?? flag.material_code}
                </p>
                <p className="text-sm text-orange-200/90">
                  {t('Plan', 'योजना')} {flag.planned_kg} kg · {t('Actual', 'वास्तविक')} {flag.actual_kg.toFixed(1)} kg
                </p>
              </div>
              {onOpen && <OpenHint />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
