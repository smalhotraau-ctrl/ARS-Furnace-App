import { useEffect, useState } from 'react'
import { HeatStarted } from '../heat/HeatStarted'
import type { Heat } from '../../types/heat'
import { awaitingWeighment, hoursMinutes, weighmentClock } from '../../lib/weighment'
import { useLanguage } from '../../context/LanguageContext'
import { useNavigation } from '../../context/NavigationContext'
import { OpenHint } from '../ui/OpenHint'

// Supervisor dashboard: heats whose cycle is done but weights are not entered yet, with the
// time left in the weighment window. Amber in the last hour, red once overdue. Never blocks.
export function WeightsPendingList({ heats, hours }: { heats: Heat[]; hours: number }) {
  const { t } = useLanguage()
  const { goTo } = useNavigation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const pending = awaitingWeighment(heats)
    .map((h) => ({ heat: h, clock: weighmentClock(h, hours, now) }))
    .sort((a, b) => a.clock.dueAt - b.clock.dueAt)
  if (pending.length === 0) return null

  return (
    <section className="space-y-3 rounded-2xl border-2 border-yellow-400/70 bg-yellow-950/20 p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-bold text-slate-100">⚖️ {t('Weights pending', 'वज़न बाकी')}</h2>
        <span className="rounded-full bg-yellow-400 px-2.5 py-0.5 text-sm font-extrabold text-on-accent">{pending.length}</span>
      </div>
      <p className="text-sm text-slate-300">
        {t(
          `Enter ingot, dross, rejection and iron within ${hours} hours of Cleaning.`,
          `क्लीनिंग के ${hours} घंटे के अंदर इंगट, ड्रॉस, रिजेक्शन और आयरन दर्ज करें।`,
        )}
      </p>
      <ul className="space-y-2">
        {pending.map(({ heat, clock }) => {
          const tone = clock.overdue
            ? 'border-red-500/70 bg-red-950/40'
            : clock.lastHour
              ? 'border-amber-500/70 bg-amber-950/30'
              : 'border-slate-600 bg-slate-900/50'
          const timeClass = clock.overdue ? 'text-red-300' : clock.lastHour ? 'text-amber-200' : 'text-slate-100'
          return (
            <li key={heat.id}>
              <button
                type="button"
                onClick={() => goTo('output', { heatId: heat.id })}
                className={`group flex w-full items-center justify-between gap-3 rounded-xl border-2 px-4 py-3 text-left text-slate-200 ${tone}`}
              >
                <span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold text-slate-100">{heat.heat_no}</span>
                    <HeatStarted at={heat.created_at} />
                  </span>
                  <span className="block text-sm text-slate-300">
                    {heat.furnace_code} · {heat.grade_code}
                  </span>
                  <span className={`mt-1 block text-base font-extrabold ${timeClass}`}>
                    {clock.overdue
                      ? `${t('Overdue by', 'देर')} ${hoursMinutes(clock.minutesLeft)}`
                      : `${hoursMinutes(clock.minutesLeft)} ${t('left', 'बाकी')}`}
                  </span>
                </span>
                <OpenHint />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
