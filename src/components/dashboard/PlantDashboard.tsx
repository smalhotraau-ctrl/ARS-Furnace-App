import type { ReactNode } from 'react'
import type { BatchPlan } from '../../types/batchPlan'
import type { Dispatch } from '../../types/dispatch'
import type { Heat, HeatCancelRequest, HeatNoCorrection } from '../../types/heat'
import { isActiveHeat } from '../../types/heat'
import type { MasterAdminChangeRequest } from '../../types/masterAdmin'
import { MASTER_ADMIN_TABLE_LABELS } from '../../types/masterAdmin'
import type { HeatOutput, HeatOutputFlag } from '../../types/output'
import type { UserChangeRequest } from '../../types/userManagement'
import { aggregateRecovery } from '../../lib/dashboardService'
import type { PlanVarianceFlag } from '../../lib/heatService'
import { CycleTimeExceptionsPanel } from '../heat/CycleTimeExceptionsPanel'
import { PlanVarianceExceptionsPanel } from '../heat/PlanVarianceExceptionsPanel'
import { SpectroExceptionsPanel, type SpectroException } from '../heat/SpectroExceptionsPanel'
import { YieldExceptionsPanel } from '../heat/YieldExceptionsPanel'
import type { CycleStageTimeFlag } from '../../types/cycleTime'
import { HeatStatusBadge } from '../heat/HeatStatusBadge'
import { BilingualText } from '../ui/BilingualText'
import { StatCard } from './StatCard'
import { CostingDashboardPanel } from './CostingDashboardPanel'
import { costingStage, type CostingSheetRecord, type CostingStandards } from '../../lib/costingSheetService'
import { money } from '../costing/CostingInputs'
import { useLanguage } from '../../context/LanguageContext'
import { scrollToId, useNavigation } from '../../context/NavigationContext'
import { OpenHint } from '../ui/OpenHint'

interface PlantDashboardProps {
  role: 'plant_head' | 'admin_owner'
  heats: Heat[]
  yieldFlags: HeatOutputFlag[]
  cycleTimeFlags: CycleStageTimeFlag[]
  planVarianceFlags: PlanVarianceFlag[]
  spectroExceptions: SpectroException[]
  todaysOutputs: HeatOutput[]
  dispatchShortages: Dispatch[]
  batchPlansAwaitingReview: BatchPlan[]
  cancelRequests: HeatCancelRequest[]
  heatNoCorrections: HeatNoCorrection[]
  changeRequests: MasterAdminChangeRequest[]
  userChangeRequests: UserChangeRequest[]
  materialNames: Map<string, string>
  costingSheets: CostingSheetRecord[]
  costingStandards: CostingStandards | null
  costingAckRequired: boolean
  onAcknowledgeYieldFlag: (flag: HeatOutputFlag, note: string | null) => Promise<void>
  onAcknowledgeCycleTimeFlag: (flag: CycleStageTimeFlag, note: string | null) => Promise<void>
}

function heatNoFor(heatId: string, heats: Heat[]): string {
  return heats.find((h) => h.id === heatId)?.heat_no ?? heatId
}

export function PlantDashboard({
  role,
  heats,
  yieldFlags,
  cycleTimeFlags,
  planVarianceFlags,
  todaysOutputs,
  dispatchShortages,
  batchPlansAwaitingReview,
  cancelRequests,
  heatNoCorrections,
  changeRequests,
  userChangeRequests,
  materialNames,
  costingSheets,
  costingStandards,
  costingAckRequired,
  onAcknowledgeYieldFlag,
  onAcknowledgeCycleTimeFlag,
  spectroExceptions,
}: PlantDashboardProps) {
  const { t } = useLanguage()
  const isOwner = role === 'admin_owner'
  const { goTo } = useNavigation()

  // Every dashboard item opens the screen where it is handled, with that heat / request selected.
  function openHeat(heatId: string, heatTab?: 'charge' | 'cycle') {
    goTo('heat', { heatId, heatTab })
  }
  const itemButton =
    'group flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:brightness-125'

  const activeHeats = heats.filter((h) => isActiveHeat(h.status))
  const recovery = aggregateRecovery(todaysOutputs)

  const pendingCancels = cancelRequests.filter((r) => r.status === 'pending')
  const pendingCorrections = heatNoCorrections.filter((r) => r.status === 'pending')
  const pendingChanges = changeRequests.filter((r) => r.status === 'pending')
  const pendingUserChanges = userChangeRequests.filter((r) => r.status === 'pending')
  const pendingMasterAdmin = pendingChanges.filter((r) => r.target_table !== 'rate_master' && r.target_table !== 'heat_costing')
  const pendingRateOverrides = pendingChanges.filter((r) => r.target_table === 'rate_master' || r.target_table === 'heat_costing')

  const heatIds = new Set(heats.map((h) => h.id))
  const costingToAck = costingSheets.filter((s) => heatIds.has(s.heat_id) && costingStage(s, costingAckRequired) === 'waiting_owner')
  const premiumRequests = costingSheets.filter((s) => heatIds.has(s.heat_id) && s.premium_requested != null)

  const totalPendingApprovals =
    pendingCancels.length +
    pendingCorrections.length +
    pendingChanges.length +
    (isOwner ? pendingUserChanges.length : 0) +
    costingToAck.length +
    premiumRequests.length

  return (
    <div className="space-y-6">
      <YieldExceptionsPanel
        variant="hero"
        flags={yieldFlags}
        heats={heats}
        onAcknowledge={onAcknowledgeYieldFlag}
        onOpen={(flag) => goTo('output', { heatId: flag.heat_id })}
      />

      <PlanVarianceExceptionsPanel
        flags={planVarianceFlags}
        materialNames={materialNames}
        onOpen={(flag) => openHeat(flag.heat_id, 'charge')}
      />

      <SpectroExceptionsPanel
        items={spectroExceptions}
        onOpen={(item) =>
          // Spectro screen lists heats still in progress; a closed heat opens on the heat page.
          isActiveHeat(item.status as Heat['status']) ? goTo('spectro', { heatId: item.heat_id }) : openHeat(item.heat_id)
        }
      />

      <CycleTimeExceptionsPanel
        flags={cycleTimeFlags}
        heats={heats}
        onAcknowledge={onAcknowledgeCycleTimeFlag}
        onOpen={(flag) => openHeat(flag.heat_id, 'cycle')}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          labelEn="Heats in progress"
          labelHi="प्रगति में हीट"
          value={activeHeats.length}
          tone="info"
          onClick={() => scrollToId('dash-heats')}
        />
        <StatCard
          labelEn="Outputs recorded today"
          labelHi="आज दर्ज आउटपुट"
          value={todaysOutputs.length}
          tone="success"
          onClick={() => scrollToId('dash-recovery')}
        />
        <StatCard
          labelEn="Dispatch shortages"
          labelHi="डिस्पैच कमी"
          value={dispatchShortages.length}
          tone={dispatchShortages.length > 0 ? 'warning' : 'neutral'}
          onClick={() => scrollToId('dash-shortages')}
        />
        <StatCard
          labelEn="Pending approvals"
          labelHi="लंबित स्वीकृतियाँ"
          value={totalPendingApprovals}
          tone={totalPendingApprovals > 0 ? 'warning' : 'neutral'}
          onClick={() => scrollToId('dash-approvals')}
        />
      </div>

      <CostingDashboardPanel
        heats={heats}
        sheets={costingSheets}
        standards={costingStandards}
        ackRequired={costingAckRequired}
        isOwner={isOwner}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <section id="dash-heats" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText
            as="h2"
            en="Heats in progress"
            hi="प्रगति में हीट"
            className="text-lg font-bold text-slate-100"
          />
          {activeHeats.length === 0 ? (
            <p className="text-sm text-slate-400">{t('No active heats.', 'कोई सक्रिय हीट नहीं।')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 text-slate-400">
                    <th className="py-2 pr-3 font-semibold">{t('Heat', 'हीट')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('Furnace', 'फर्नेस')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('Grade', 'ग्रेड')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('Status', 'स्थिति')}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {activeHeats.map((heat) => (
                    <tr
                      key={heat.id}
                      onClick={() => openHeat(heat.id)}
                      className="cursor-pointer border-b border-slate-800/80 hover:bg-slate-700/30"
                    >
                      <td className="py-2 pr-3 font-semibold text-slate-100">{heat.heat_no}</td>
                      <td className="py-2 pr-3 text-slate-300">{heat.furnace_code}</td>
                      <td className="py-2 pr-3 text-slate-300">{heat.grade_code}</td>
                      <td className="py-2">
                        <HeatStatusBadge status={heat.status} />
                      </td>
                      <td className="py-2 text-right text-slate-300">
                        <OpenHint />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section id="dash-recovery" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText
            as="h2"
            en="Today's recovery"
            hi="आज की रिकवरी"
            className="text-lg font-bold text-slate-100"
          />
          {!recovery ? (
            <p className="text-sm text-slate-400">{t('No outputs recorded today yet.', 'आज अभी कोई आउटपुट दर्ज नहीं।')}</p>
          ) : (
            <>
              <p className="text-sm text-slate-400">
                {recovery.heatCount} {t('heats', 'हीट')}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {(
                  [
                    ['Ingot', 'इंगट', recovery.ingot_kg, recovery.ingot_pct],
                    ['Dross', 'ड्रॉस', recovery.dross_kg, recovery.dross_pct],
                    ['Rejection', 'रिजेक्शन', recovery.rejection_kg, recovery.rejection_pct],
                    ['Iron', 'आयरन', recovery.iron_kg, recovery.iron_pct],
                    ['Burn Loss', 'बर्न लॉस', recovery.burn_loss_kg, recovery.burn_loss_pct],
                  ] as const
                ).map(([en, hi, kg, pct]) => (
                  <div key={en} className="rounded-lg bg-slate-900/60 p-2 text-center">
                    <p className="text-xs text-slate-400">{t(en, hi)}</p>
                    <p className="font-bold text-slate-100">{kg.toFixed(0)} kg</p>
                    <p className="text-xs text-emerald-400">{pct.toFixed(1)}%</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section id="dash-shortages" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText
            as="h2"
            en="Pending dispatch shortages"
            hi="लंबित डिस्पैच कमी"
            className="text-lg font-bold text-slate-100"
          />
          {dispatchShortages.length === 0 ? (
            <p className="text-sm text-slate-400">{t('No shortages reported.', 'कोई कमी दर्ज नहीं।')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {dispatchShortages.slice(0, 10).map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => goTo('dispatch', { dispatchId: d.id })}
                    className={`${itemButton} border border-amber-500/40 bg-amber-950/20 text-amber-200`}
                  >
                    <div>
                      <p className="font-semibold text-amber-100">{d.party_name}</p>
                      <p className="text-amber-200/80">
                        {t('Invoice', 'इनवॉइस')} {d.invoice_no} · {t('short', 'कमी')} {d.shortage_kg?.toFixed(0)} kg
                        {d.shortage_reported_date ? ` (${d.shortage_reported_date})` : ''}
                      </p>
                    </div>
                    <OpenHint />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="dash-approvals" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText
            as="h2"
            en="Open approval requests"
            hi="खुले स्वीकृति अनुरोध"
            className="text-lg font-bold text-slate-100"
          />
          {totalPendingApprovals === 0 ? (
            <p className="text-sm text-slate-400">{t('No pending approvals.', 'कोई लंबित स्वीकृति नहीं।')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {costingToAck.map((s) => (
                <ApprovalItem key={`ack-${s.heat_id}`} onOpen={() => goTo('costing', { heatId: s.heat_id })}>
                  {t('Costing to acknowledge', 'कॉस्टिंग स्वीकृति')} · {heatNoFor(s.heat_id, heats)}
                </ApprovalItem>
              ))}
              {premiumRequests.map((s) => (
                <ApprovalItem key={`prem-${s.heat_id}`} onOpen={() => goTo('costing', { heatId: s.heat_id })}>
                  {t('Premium change', 'प्रीमियम बदलाव')} · {heatNoFor(s.heat_id, heats)} · {money(s.premium_per_kg)} →{' '}
                  {money(s.premium_requested)}
                </ApprovalItem>
              ))}
              {pendingCancels.map((r) => (
                <ApprovalItem key={r.id} onOpen={() => goTo('heat', { heatId: r.heat_id, heatApprovals: true })}>
                  {t('Heat cancellation', 'हीट रद्दीकरण')} · {heatNoFor(r.heat_id, heats)}
                </ApprovalItem>
              ))}
              {pendingCorrections.map((r) => (
                <ApprovalItem key={r.id} onOpen={() => goTo('heat', { heatId: r.heat_id, heatApprovals: true })}>
                  {t('Heat no. correction', 'हीट नं. सुधार')} · {r.original_heat_no} → {r.requested_heat_no}
                </ApprovalItem>
              ))}
              {pendingRateOverrides.map((r) => (
                <ApprovalItem key={r.id} onOpen={() => goTo('master_admin', { adminTab: 'approvals' })}>
                  {t('Rate override', 'रेट ओवरराइड')} ·{' '}
                  {t(MASTER_ADMIN_TABLE_LABELS[r.target_table].en, MASTER_ADMIN_TABLE_LABELS[r.target_table].hi)}
                </ApprovalItem>
              ))}
              {pendingMasterAdmin.map((r) => (
                <ApprovalItem key={r.id} onOpen={() => goTo('master_admin', { adminTab: 'approvals' })}>
                  {t('Master Admin change', 'मास्टर एडमिन बदलाव')} ·{' '}
                  {t(MASTER_ADMIN_TABLE_LABELS[r.target_table].en, MASTER_ADMIN_TABLE_LABELS[r.target_table].hi)}
                </ApprovalItem>
              ))}
              {isOwner &&
                pendingUserChanges.map((r) => (
                  <ApprovalItem key={r.id} onOpen={() => goTo('master_admin', { adminTab: 'users' })}>
                    {r.action === 'revoke'
                      ? t('Remove a login', 'लॉगिन हटाना')
                      : t('New login request', 'नया लॉगिन अनुरोध')}
                  </ApprovalItem>
                ))}
            </ul>
          )}
        </section>
      </div>

      {isOwner && (
        <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText
            as="h2"
            en="Batch plans awaiting review"
            hi="समीक्षा प्रतीक्षित बैच योजनाएँ"
            className="text-lg font-bold text-slate-100"
          />
          {batchPlansAwaitingReview.length === 0 ? (
            <p className="text-sm text-slate-400">{t('All batch plans reviewed.', 'सभी बैच योजनाएँ समीक्षित।')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {batchPlansAwaitingReview.map((plan) => (
                <li key={plan.id}>
                  <button
                    type="button"
                    onClick={() => goTo('batch', { planId: plan.id })}
                    className={`${itemButton} border border-purple-500/40 bg-purple-950/20 text-purple-200`}
                  >
                    <div>
                      <p className="font-semibold text-purple-100">
                        {plan.grade_code} · {plan.plan_date}
                      </p>
                      <p className="text-purple-200/70">{new Date(plan.created_at).toLocaleDateString()}</p>
                    </div>
                    <OpenHint />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

function ApprovalItem({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-center justify-between gap-3 rounded-lg border border-slate-600 bg-slate-900/50 px-3 py-2 text-left text-slate-300 hover:bg-slate-800"
      >
        <p className="font-semibold text-slate-100">{children}</p>
        <OpenHint />
      </button>
    </li>
  )
}
