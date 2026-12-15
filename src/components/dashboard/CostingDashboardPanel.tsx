import type { ReactNode } from 'react'
import type { Heat } from '../../types/heat'
import { costingStage, type CostingSheetRecord, type CostingStandards } from '../../lib/costingSheetService'
import { costingAlerts } from '../costing/BatchCostingList'
import { money } from '../costing/CostingInputs'
import { useLanguage } from '../../context/LanguageContext'
import { useNavigation } from '../../context/NavigationContext'
import { OpenHint } from '../ui/OpenHint'
import { BilingualText } from '../ui/BilingualText'

// Plant Head / Owner: batch costing at a glance. What waits for the Owner comes first; every
// row opens that heat's costing sheet.
export function CostingDashboardPanel({
  heats,
  sheets,
  standards,
  ackRequired,
  isOwner,
  showWaiting = true,
}: {
  heats: Heat[]
  sheets: CostingSheetRecord[]
  standards: CostingStandards | null
  ackRequired: boolean
  isOwner: boolean
  /** The dashboard lists costing decisions under 'Waiting for you' already. */
  showWaiting?: boolean
}) {
  const { t } = useLanguage()
  const { goTo } = useNavigation()
  const heatById = new Map(heats.map((h) => [h.id, h]))
  const sheetByHeat = new Map(sheets.map((s) => [s.heat_id, s]))
  const open = (heatId: string) => goTo('costing', { heatId })

  const waiting = sheets
    .filter((s) => heatById.has(s.heat_id))
    .filter((s) => costingStage(s, ackRequired) === 'waiting_owner' || s.premium_requested != null)
  const notCosted = heats
    .filter((h) => h.status === 'Output Entered' || h.status === 'Closed')
    .filter((h) => {
      const st = costingStage(sheetByHeat.get(h.id), ackRequired)
      return st === 'not_started' || st === 'draft'
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  const since = Date.now() - 30 * 24 * 60 * 60 * 1000
  const recent = sheets
    .filter((s) => s.status === 'complete' && s.completed_at && new Date(s.completed_at).getTime() >= since && heatById.has(s.heat_id))
    .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
  const withCost = recent.filter((s) => s.final_cost_per_kg != null)
  const withSavings = recent.filter((s) => s.savings_per_kg != null)
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  const avgCost = avg(withCost.map((s) => s.final_cost_per_kg!))
  const avgSavings = avg(withSavings.map((s) => s.savings_per_kg!))

  const heatLabel = (heatId: string) => {
    const h = heatById.get(heatId)
    return h ? `${h.heat_no} · ${h.grade_code}` : ''
  }

  return (
    <section id="dash-costing" className="scroll-mt-24 space-y-4 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <BilingualText as="h2" en="Batch costing" hi="बैच कॉस्टिंग" className="text-lg font-bold text-slate-100" />
        <p className="text-sm text-slate-400">
          {t('Last 30 days', 'पिछले 30 दिन')}: {recent.length} {recent.length === 1 ? t('sheet', 'शीट') : t('sheets', 'शीट')}
          {avgCost != null && ` · ${t('avg final cost', 'औसत अंतिम लागत')} ${money(avgCost)}/kg`}
          {avgSavings != null && ` · ${t('avg savings', 'औसत बचत')} ${money(avgSavings)}/kg`}
        </p>
      </div>

      {showWaiting && waiting.length > 0 && (
        <Group
          title={isOwner ? t('Waiting for you', 'आपकी प्रतीक्षा') : t('Waiting for Owner', 'मालिक की प्रतीक्षा')}
          count={waiting.length}
          tone="amber"
        >
          {waiting.map((s) => (
            <Row key={s.heat_id} onOpen={() => open(s.heat_id)} tone="amber">
              <span className="font-semibold text-slate-100">{heatLabel(s.heat_id)}</span>
              <span className="text-sm text-amber-200">
                {[
                  costingStage(s, ackRequired) === 'waiting_owner' ? t('Acknowledge costing', 'कॉस्टिंग स्वीकार करें') : null,
                  s.premium_requested != null
                    ? `${t('Premium change', 'प्रीमियम बदलाव')} ${money(s.premium_per_kg)} → ${money(s.premium_requested)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {' · '}
                {t('Final cost', 'अंतिम लागत')} {money(s.final_cost_per_kg)}/kg
              </span>
            </Row>
          ))}
        </Group>
      )}

      {notCosted.length > 0 && (
        <Group title={t('Not costed yet', 'कॉस्टिंग बाकी')} count={notCosted.length} tone="slate">
          {notCosted.slice(0, 3).map((h) => (
            <Row key={h.id} onOpen={() => open(h.id)} tone="slate">
              <span className="font-semibold text-slate-100">
                {h.heat_no} · {h.grade_code}
              </span>
              <span className="text-sm text-slate-400">
                {sheetByHeat.get(h.id) ? t('Draft started', 'ड्राफ्ट शुरू') : t('No sheet yet', 'अभी शीट नहीं')} ·{' '}
                {new Date(h.created_at).toLocaleDateString()}
              </span>
            </Row>
          ))}
          {notCosted.length > 3 && (
            <p className="px-1 text-sm text-slate-400">
              + {notCosted.length - 3} {t('more in Costing → Batch Costing', 'और, कॉस्टिंग → बैच कॉस्टिंग में')}
            </p>
          )}
        </Group>
      )}

      <Group title={t('Recent costed heats', 'हाल की कॉस्टिंग')} count={recent.length} tone="slate">
        {recent.length === 0 ? (
          <p className="px-1 text-sm text-slate-400">{t('No completed costing sheets in the last 30 days.', 'पिछले 30 दिन में कोई पूर्ण शीट नहीं।')}</p>
        ) : (
          recent.slice(0, 5).map((s) => {
            const alerts = standards ? costingAlerts(s, standards) : []
            const st = costingStage(s, ackRequired)
            return (
              <Row key={s.heat_id} onOpen={() => open(s.heat_id)} tone="slate">
                <span className="font-semibold text-slate-100">{heatLabel(s.heat_id)}</span>
                <span className="text-sm text-slate-300">
                  {t('Final cost', 'अंतिम लागत')} <b className="text-slate-100">{money(s.final_cost_per_kg)}</b>/kg · {t('Savings', 'बचत')}{' '}
                  <b className={s.savings_per_kg == null ? 'text-slate-100' : s.savings_per_kg >= 0 ? 'text-emerald-300' : 'text-red-300'}>
                    {money(s.savings_per_kg)}
                  </b>
                  /kg ·{' '}
                  {st === 'acknowledged'
                    ? t('Acknowledged', 'स्वीकृत')
                    : st === 'waiting_owner'
                      ? t('Waiting for Owner', 'मालिक की प्रतीक्षा')
                      : t('Complete', 'पूर्ण')}
                  {alerts.length > 0 && <span className="text-red-300"> · ⚠ {alerts.join(' · ')}</span>}
                  {s.atr_issues.length > 0 && s.atr_text && <span className="text-sky-300"> · {t('Action Taken Report filed', 'कार्रवाई रिपोर्ट दर्ज')}</span>}
                </span>
              </Row>
            )
          })
        )}
      </Group>
    </section>
  )
}

function Group({ title, count, tone, children }: { title: string; count: number; tone: 'amber' | 'slate'; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className={`flex items-center gap-2 text-sm font-bold ${tone === 'amber' ? 'text-amber-200' : 'text-slate-300'}`}>
        {title}
        <span className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${tone === 'amber' ? 'bg-amber-500 text-on-accent' : 'bg-slate-700 text-slate-200'}`}>
          {count}
        </span>
      </h3>
      <ul className="space-y-2">{children}</ul>
    </div>
  )
}

function Row({ onOpen, tone, children }: { onOpen: () => void; tone: 'amber' | 'slate'; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`group flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left hover:brightness-125 ${
          tone === 'amber' ? 'border-amber-500/40 bg-amber-950/20 text-amber-200' : 'border-slate-700 bg-slate-900/50 text-slate-300'
        }`}
      >
        <span className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">{children}</span>
        <OpenHint />
      </button>
    </li>
  )
}
