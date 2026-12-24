import { ShiftPanel } from '../shift/ShiftPanel'
import type { FurnaceOption } from '../../types/batchPlan'
import { HeatStarted } from '../heat/HeatStarted'
import type { Heat } from '../../types/heat'
import { isActiveHeat } from '../../types/heat'
import { getActiveHeatForFurnace } from '../../lib/heatService'
import { isToday } from '../../lib/dashboardService'
import { HeatStatusBadge } from '../heat/HeatStatusBadge'
import { BilingualText } from '../ui/BilingualText'
import { StatCard } from './StatCard'
import { useLanguage } from '../../context/LanguageContext'
import { scrollToId, useNavigation } from '../../context/NavigationContext'
import { OpenHint } from '../ui/OpenHint'
import { WeightsPendingList } from './WeightsPendingList'

interface SupervisorDashboardProps {
  furnaces: FurnaceOption[]
  heats: Heat[]
  weighmentHours: number
}

export function SupervisorDashboard({ furnaces, heats, weighmentHours }: SupervisorDashboardProps) {
  const { t } = useLanguage()
  const { goTo } = useNavigation()

  const activeHeats = heats.filter((h) => isActiveHeat(h.status))
  const chargingNow = heats.filter((h) => ['Charging', 'Melting', 'Casting'].includes(h.status))
  const awaitingOutput = heats.filter((h) => h.status === 'Output Entered')
  const closedToday = heats.filter((h) => h.status === 'Closed' && isToday(h.updated_at ?? h.created_at))

  return (
    <div className="space-y-6">
      <ShiftPanel heats={heats} />
      <WeightsPendingList heats={heats} hours={weighmentHours} />

      <StatCard
        labelEn="Heats in progress"
        labelHi="प्रगति में हीट"
        value={activeHeats.length}
        tone="info"
        sublabelEn={`${chargingNow.length} charging / melting / casting`}
        sublabelHi={`${chargingNow.length} चार्जिंग / मेल्टिंग / कास्टिंग`}
        onClick={() => scrollToId('sup-furnaces')}
      />

      <section id="sup-furnaces" className="scroll-mt-24 space-y-3">
        <BilingualText
          as="h2"
          en="Your furnaces"
          hi="आपकी फर्नेस"
          className="text-lg font-bold text-slate-200"
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {furnaces.map((furnace) => {
            const active = getActiveHeatForFurnace(furnace.code, heats)
            return (
              // Tap a furnace: its running heat opens; an idle furnace opens Heat & Cycle to start one.
              <button
                type="button"
                key={furnace.code}
                onClick={() => goTo('heat', active ? { heatId: active.id } : { startFurnace: furnace.code })}
                className={`group block w-full rounded-2xl border-2 p-4 text-left ${
                  active ? 'border-sky-500/70 bg-sky-950/30' : 'border-slate-700 bg-slate-800/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xl font-extrabold text-slate-100">{furnace.code}</p>
                    <p className="text-sm text-slate-400">{furnace.name}</p>
                  </div>
                  <span
                    className={`inline-flex h-3 w-3 rounded-full ${active ? 'bg-sky-400 ring-4 ring-sky-400/30' : 'bg-slate-600'}`}
                    aria-hidden
                  />
                </div>
                {active ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-2xl font-bold text-slate-100">{active.heat_no}</p>
                    <HeatStarted at={active.created_at} />
                    <HeatStatusBadge status={active.status} />
                    <p className="text-sm text-slate-300">{active.grade_code}</p>
                  </div>
                ) : (
                  <p className="mt-3 text-lg font-semibold text-slate-500">{t('Idle', 'खाली')}</p>
                )}
                <p className="mt-3 text-right text-slate-200">
                  {active ? <OpenHint /> : <span className="text-sm font-bold">{t('Start a heat', 'हीट शुरू करें')} →</span>}
                </p>
              </button>
            )
          })}
        </div>
      </section>

      <section className="space-y-3">
        <BilingualText as="h2" en="Today" hi="आज" className="text-lg font-bold text-slate-200" />
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            labelEn="Charging now"
            labelHi="अभी चार्जिंग"
            value={chargingNow.length}
            tone="info"
            onClick={() => scrollToId('sup-furnaces')}
          />
          <StatCard
            labelEn="Awaiting verification"
            labelHi="सत्यापन प्रतीक्षित"
            value={awaitingOutput.length}
            tone="warning"
            onClick={() => goTo('output', awaitingOutput[0] ? { heatId: awaitingOutput[0].id } : undefined)}
          />
          <StatCard
            labelEn="Closed today"
            labelHi="आज बंद"
            value={closedToday.length}
            tone="success"
            onClick={() => goTo('output', closedToday[0] ? { heatId: closedToday[0].id } : undefined)}
          />
        </div>
      </section>
    </div>
  )
}
