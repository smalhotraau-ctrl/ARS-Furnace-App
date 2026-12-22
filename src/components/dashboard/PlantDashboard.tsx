import { HeatStarted } from '../heat/HeatStarted'
import { useState, type ReactNode } from 'react'
import type { BatchPlan } from '../../types/batchPlan'
import type { Dispatch } from '../../types/dispatch'
import type { Heat, HeatCancelRequest, HeatNoCorrection } from '../../types/heat'
import { isActiveHeat } from '../../types/heat'
import type { MasterAdminChangeRequest } from '../../types/masterAdmin'
import { MASTER_ADMIN_TABLE_LABELS } from '../../types/masterAdmin'
import type { HeatOutput, HeatOutputFlag } from '../../types/output'
import { YIELD_METRIC_LABELS } from '../../types/output'
import type { UserChangeRequest } from '../../types/userManagement'
import { aggregateRecovery } from '../../lib/dashboardService'
import type { PlanVarianceFlag } from '../../lib/heatService'
import { CYCLE_STAGE_META } from '../../lib/heatLabels'
import type { SpectroException } from '../heat/SpectroExceptionsPanel'
import type { CycleStageTimeFlag } from '../../types/cycleTime'
import { HeatStatusBadge } from '../heat/HeatStatusBadge'
import { BilingualText } from '../ui/BilingualText'
import { StatCard } from './StatCard'
import { CostingDashboardPanel } from './CostingDashboardPanel'
import { costingStage, type CostingSheetRecord, type CostingStandards } from '../../lib/costingSheetService'
import { ackKey, type ExceptionKind } from '../../lib/exceptionAckService'
import { awaitingWeighment, hoursMinutes, weighmentClock } from '../../lib/weighment'
import { money } from '../costing/CostingInputs'
import { useLanguage } from '../../context/LanguageContext'
import { scrollToId, useNavigation } from '../../context/NavigationContext'
import { readableError } from '../../lib/errorMessage'
import { OpenHint } from '../ui/OpenHint'

interface PlantDashboardProps {
  role: 'plant_head' | 'admin_owner'
  /** Logged-in user: their own heat-number changes are checked by someone else. */
  currentUserId: string
  heats: Heat[]
  yieldFlags: HeatOutputFlag[]
  cycleTimeFlags: CycleStageTimeFlag[]
  planVarianceFlags: PlanVarianceFlag[]
  spectroExceptions: SpectroException[]
  todaysOutputs: HeatOutput[]
  dispatchShortages: Dispatch[]
  /** Weighbridge net vs small-scale kg beyond the plant limit (0.5%). */
  weighbridgeVariances: Array<{ dispatch: Dispatch; net: number; diffKg: number; pct: number }>
  /** Outputs entered without casting weights, with the Supervisor's reason (Owner reviews). */
  castingSkipped: HeatOutput[]
  batchPlansAwaitingReview: BatchPlan[]
  cancelRequests: HeatCancelRequest[]
  heatNoCorrections: HeatNoCorrection[]
  changeRequests: MasterAdminChangeRequest[]
  userChangeRequests: UserChangeRequest[]
  materialNames: Map<string, string>
  costingSheets: CostingSheetRecord[]
  costingStandards: CostingStandards | null
  costingAckRequired: boolean
  outputEdits: HeatOutput[]
  weighmentHours: number
  /** Acknowledged dashboard exceptions (to hide overdue weighments already seen). */
  weighmentAcks: Set<string>
  onAcknowledgeYieldFlag: (flag: HeatOutputFlag, note: string | null) => Promise<void>
  onAcknowledgeCycleTimeFlag: (flag: CycleStageTimeFlag, note: string | null) => Promise<void>
  onAcknowledgeException: (kind: ExceptionKind, ref: string, heatId: string | null) => Promise<void>
  /** Plant Head / Owner check a heat-number change made directly on a heat. */
  onAcknowledgeHeatNoChange: (correctionId: string) => Promise<void>
}

// Plant Head / Owner dashboard, top to bottom: four summary boxes, what waits for a decision,
// exceptions (each can be acknowledged right here), the floor today, then batch costing.
// Sections with nothing in them collapse to one quiet line.
export function PlantDashboard({
  role,
  currentUserId,
  heats,
  yieldFlags,
  cycleTimeFlags,
  planVarianceFlags,
  spectroExceptions,
  todaysOutputs,
  dispatchShortages,
  weighbridgeVariances,
  castingSkipped,
  batchPlansAwaitingReview,
  cancelRequests,
  heatNoCorrections,
  changeRequests,
  userChangeRequests,
  materialNames,
  costingSheets,
  costingStandards,
  costingAckRequired,
  outputEdits,
  weighmentHours,
  weighmentAcks,
  onAcknowledgeYieldFlag,
  onAcknowledgeCycleTimeFlag,
  onAcknowledgeException,
  onAcknowledgeHeatNoChange,
}: PlantDashboardProps) {
  const { t } = useLanguage()
  const isOwner = role === 'admin_owner'
  const { goTo } = useNavigation()
  const openHeat = (heatId: string, heatTab?: 'charge' | 'cycle') => goTo('heat', { heatId, heatTab })
  const heatNo = (heatId: string) => heats.find((h) => h.id === heatId)?.heat_no ?? ''
  const startedAt = (heatId: string) => heats.find((h) => h.id === heatId)?.created_at

  const activeHeats = heats.filter((h) => isActiveHeat(h.status))
  const recovery = aggregateRecovery(todaysOutputs)

  // ---- Waiting for a decision ----
  const pendingCancels = cancelRequests.filter((r) => r.status === 'pending')
  const pendingCorrections = heatNoCorrections.filter((r) => r.status === 'pending')
  const heatNoChanges = heatNoCorrections.filter((r) => r.status === 'applied' && r.requested_by !== currentUserId)
  const pendingChanges = changeRequests.filter((r) => r.status === 'pending')
  const pendingUserChanges = isOwner ? userChangeRequests.filter((r) => r.status === 'pending') : []
  const heatIds = new Set(heats.map((h) => h.id))
  const costingToAck = costingSheets.filter((s) => heatIds.has(s.heat_id) && costingStage(s, costingAckRequired) === 'waiting_owner')
  const premiumRequests = costingSheets.filter((s) => heatIds.has(s.heat_id) && s.premium_requested != null)
  const plansToReview = isOwner ? batchPlansAwaitingReview : []

  const waiting: Array<{ key: string; label: string; heatId?: string; onOpen: () => void }> = [
    ...costingToAck.map((s) => ({
      key: `ack-${s.heat_id}`,
      heatId: s.heat_id,
      label:
        `${t('Acknowledge costing', 'कॉस्टिंग स्वीकार करें')} · ${heatNo(s.heat_id)} · ${t('final cost', 'अंतिम लागत')} ${money(s.final_cost_per_kg)}/kg` +
        (s.atr_issues.length > 0 && s.atr_text
          ? ` · ${t('Action Taken Report', 'कार्रवाई रिपोर्ट')} (${s.atr_issues.length} ${s.atr_issues.length === 1 ? t('issue', 'मुद्दा') : t('issues', 'मुद्दे')})`
          : ''),
      onOpen: () => goTo('costing', { heatId: s.heat_id }),
    })),
    ...outputEdits
      .filter((o) => heatIds.has(o.heat_id))
      .map((o) => ({
        key: `outedit-${o.id}`,
        heatId: o.heat_id,
        label: `${t('Output corrected by Plant Manager', 'प्लांट मैनेजर ने आउटपुट सुधारा')} · ${heatNo(o.heat_id)}`,
        onOpen: () => goTo('output', { heatId: o.heat_id }),
      })),
    ...premiumRequests.map((s) => ({
      key: `prem-${s.heat_id}`,
      heatId: s.heat_id,
      label: `${t('Premium change', 'प्रीमियम बदलाव')} · ${heatNo(s.heat_id)} · ${money(s.premium_per_kg)} → ${money(s.premium_requested)}`,
      onOpen: () => goTo('costing', { heatId: s.heat_id }),
    })),
    ...pendingCancels.map((r) => ({
      key: `cancel-${r.id}`,
      heatId: r.heat_id,
      label: `${t('Heat cancellation', 'हीट रद्दीकरण')} · ${heatNo(r.heat_id)}`,
      onOpen: () => goTo('heat', { heatId: r.heat_id, heatApprovals: true }),
    })),
    ...pendingCorrections.map((r) => ({
      key: `corr-${r.id}`,
      heatId: r.heat_id,
      label: `${t('Heat no. correction', 'हीट नं. सुधार')} · ${r.original_heat_no} → ${r.requested_heat_no}`,
      onOpen: () => goTo('heat', { heatId: r.heat_id, heatApprovals: true }),
    })),
    ...pendingChanges.map((r) => ({
      key: `ma-${r.id}`,
      label: `${t('Master Admin change', 'मास्टर एडमिन बदलाव')} · ${t(MASTER_ADMIN_TABLE_LABELS[r.target_table].en, MASTER_ADMIN_TABLE_LABELS[r.target_table].hi)}`,
      onOpen: () => goTo('master_admin', { adminTab: 'approvals' }),
    })),
    ...pendingUserChanges.map((r) => ({
      key: `user-${r.id}`,
      label: r.action === 'revoke' ? t('Remove a login', 'लॉगिन हटाना') : t('New login request', 'नया लॉगिन अनुरोध'),
      onOpen: () => goTo('master_admin', { adminTab: 'users' }),
    })),
    ...plansToReview.map((p) => ({
      key: `plan-${p.id}`,
      label: `${t('Batch plan to review', 'बैच योजना समीक्षा')} · ${p.grade_code} · ${p.plan_date}`,
      onOpen: () => goTo('batch', { planId: p.id }),
    })),
  ]

  // ---- Exceptions (each acknowledged here) ----
  const now = Date.now()
  const overdueWeighments = awaitingWeighment(heats)
    .map((h) => ({ heat: h, clock: weighmentClock(h, weighmentHours, now) }))
    .filter((w) => w.clock.overdue && !weighmentAcks.has(ackKey('weighment_overdue', w.heat.id)))
    .sort((a, b) => a.clock.dueAt - b.clock.dueAt)
  const exceptionCount =
    heatNoChanges.length +
    overdueWeighments.length +
    yieldFlags.length +
    cycleTimeFlags.length +
    spectroExceptions.length +
    planVarianceFlags.length +
    dispatchShortages.length +
    weighbridgeVariances.length +
    (isOwner ? castingSkipped.length : 0)

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          labelEn={isOwner ? 'Waiting for you' : 'Waiting for Admin'}
          labelHi={isOwner ? 'आपकी प्रतीक्षा' : 'एडमिन की प्रतीक्षा'}
          value={waiting.length}
          tone={waiting.length > 0 ? 'warning' : 'neutral'}
          onClick={() => scrollToId('dash-waiting')}
        />
        <StatCard
          labelEn="Open exceptions"
          labelHi="खुले अपवाद"
          value={exceptionCount}
          tone={exceptionCount > 0 ? 'danger' : 'success'}
          onClick={() => scrollToId('dash-exceptions')}
        />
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
          tone="neutral"
          onClick={() => scrollToId('dash-recovery')}
        />
      </div>

      {/* Waiting for a decision */}
      <Panel
        id="dash-waiting"
        title={isOwner ? t('Waiting for you', 'आपकी प्रतीक्षा') : t('Waiting for Admin approval', 'एडमिन की स्वीकृति की प्रतीक्षा')}
        count={waiting.length}
        tone="amber"
        empty={t('Nothing waiting.', 'कुछ भी प्रतीक्षा में नहीं।')}
      >
        <ul className="space-y-2">
          {waiting.map((w) => (
            <Row key={w.key} onOpen={w.onOpen}>
              <span className="font-semibold text-slate-100">{w.label}</span>
              {w.heatId && <HeatStarted at={startedAt(w.heatId)} />}
            </Row>
          ))}
        </ul>
      </Panel>

      {/* Exceptions */}
      <Panel
        id="dash-exceptions"
        title={t('Exceptions', 'अपवाद')}
        count={exceptionCount}
        tone="red"
        empty={t('No open exceptions — all clear.', 'कोई खुला अपवाद नहीं — सब ठीक।')}
        note={t('Reminders only, the floor is never stopped. Acknowledge once you have looked at it.', 'केवल याद दिलाने के लिए, काम नहीं रुकता। देखने के बाद स्वीकार करें।')}
      >
        <Group title={t('Heat number changed', 'हीट नंबर बदला')} count={heatNoChanges.length}>
          {heatNoChanges.map((r) => (
            <Row
              key={r.id}
              onOpen={() => goTo('heat', { heatId: r.heat_id })}
              onAcknowledge={() => onAcknowledgeHeatNoChange(r.id)}
            >
              <span className="font-semibold text-slate-100">
                {r.original_heat_no} → {r.requested_heat_no}
              </span>
              <HeatStarted at={startedAt(r.heat_id)} />
              <span className="text-sm text-slate-400">{r.reason}</span>
            </Row>
          ))}
        </Group>
        <Group title={t('Weighment overdue', 'वज़न में देरी')} count={overdueWeighments.length}>
          {overdueWeighments.map(({ heat, clock }) => (
            <Row
              key={heat.id}
              onOpen={() => goTo('output', { heatId: heat.id })}
              onAcknowledge={() => onAcknowledgeException('weighment_overdue', heat.id, heat.id)}
            >
              <span className="font-semibold text-slate-100">
                {heat.heat_no} · {heat.furnace_code}
              </span>
              <HeatStarted at={heat.created_at} />
              <span className="text-sm text-slate-300">
                {t('No weights yet', 'अभी वज़न नहीं')} · {t('overdue by', 'देर')} {hoursMinutes(clock.minutesLeft)} ·{' '}
                {t('window', 'समय सीमा')} {weighmentHours} h
              </span>
            </Row>
          ))}
        </Group>
        <Group title={t('Yield', 'यील्ड')} count={yieldFlags.length}>
          {yieldFlags.map((f) => (
            <Row
              key={f.id}
              onOpen={() => goTo('output', { heatId: f.heat_id })}
              onAcknowledge={() => onAcknowledgeYieldFlag(f, null)}
            >
              <span className="font-semibold text-slate-100">{heatNo(f.heat_id)}</span> <HeatStarted at={startedAt(f.heat_id)} />
              <span className="text-sm text-slate-300">
                {t(YIELD_METRIC_LABELS[f.metric].en, YIELD_METRIC_LABELS[f.metric].hi)} {f.actual_pct.toFixed(1)}% ·{' '}
                {t('expected', 'अनुमानित')} {f.expected_min_pct.toFixed(1)}–{f.expected_max_pct.toFixed(1)}%
              </span>
            </Row>
          ))}
        </Group>
        <Group title={t('Cycle time', 'साइकिल समय')} count={cycleTimeFlags.length}>
          {cycleTimeFlags.map((f) => {
            const meta = CYCLE_STAGE_META[f.stage]
            return (
              <Row
                key={f.id}
                onOpen={() => openHeat(f.heat_id, 'cycle')}
                onAcknowledge={() => onAcknowledgeCycleTimeFlag(f, null)}
              >
                <span className="font-semibold text-slate-100">{heatNo(f.heat_id)}</span> <HeatStarted at={startedAt(f.heat_id)} />
                <span className="text-sm text-slate-300">
                  {t(meta.en, meta.hi)} {f.actual_minutes.toFixed(0)} {t('min', 'मिन')} · {t('target', 'लक्ष्य')} {f.target_minutes}{' '}
                  {t('min', 'मिन')}
                </span>
              </Row>
            )
          })}
        </Group>
        <Group title={t('Spectro', 'स्पेक्ट्रो')} count={spectroExceptions.length}>
          {spectroExceptions.map((s) => (
            <Row
              key={s.heat_id}
              onOpen={() =>
                isActiveHeat(s.status as Heat['status']) ? goTo('spectro', { heatId: s.heat_id }) : openHeat(s.heat_id)
              }
              onAcknowledge={() => onAcknowledgeException('spectro_final', s.heat_id, s.heat_id)}
            >
              <span className="font-semibold text-slate-100">
                {s.heat_no} · {s.grade_code}
              </span>
              <HeatStarted at={startedAt(s.heat_id)} />
              <span className="text-sm text-slate-300">
                {t('No Final report before casting', 'कास्टिंग से पहले फाइनल रिपोर्ट नहीं')}
                {s.has_process ? '' : ` · ${t('no Process report either', 'प्रोसेस रिपोर्ट भी नहीं')}`}
              </span>
            </Row>
          ))}
        </Group>
        <Group title={t('Plan vs actual', 'योजना बनाम वास्तविक')} count={planVarianceFlags.length}>
          {planVarianceFlags.map((f) => (
            <Row
              key={`${f.heat_id}-${f.material_code}`}
              onOpen={() => openHeat(f.heat_id, 'charge')}
              onAcknowledge={() => onAcknowledgeException('plan_variance', `${f.heat_id}:${f.material_code}`, f.heat_id)}
            >
              <span className="font-semibold text-slate-100">
                {f.heat_no} · {materialNames.get(f.material_code) ?? f.material_code}
              </span>
              <HeatStarted at={startedAt(f.heat_id)} />
              <span className="text-sm text-slate-300">
                {t('Plan', 'योजना')} {f.planned_kg} kg · {t('Actual', 'वास्तविक')} {f.actual_kg.toFixed(0)} kg
              </span>
            </Row>
          ))}
        </Group>
        {isOwner && (
          <Group title={t('Weights not taken at casting', 'कास्टिंग पर वज़न नहीं लिया')} count={castingSkipped.length}>
            {castingSkipped.map((o) => (
              <Row
                key={o.id}
                onOpen={() => goTo('output', { heatId: o.heat_id })}
                onAcknowledge={() => onAcknowledgeException('casting_skipped', o.id, o.heat_id)}
              >
                <span className="font-semibold text-slate-100">{heatNo(o.heat_id) || t('Heat', 'हीट')}</span>
                <HeatStarted at={startedAt(o.heat_id)} />
                <span className="text-sm text-slate-300">“{o.casting_skip_reason}”</span>
              </Row>
            ))}
          </Group>
        )}
        <Group title={t('Weighbridge difference', 'धर्म-कांटा अंतर')} count={weighbridgeVariances.length}>
          {weighbridgeVariances.map(({ dispatch: d, net, diffKg, pct }) => (
            <Row
              key={d.id}
              onOpen={() => goTo('dispatch', { dispatchId: d.id })}
              onAcknowledge={() => onAcknowledgeException('weighbridge_variance', d.id, null)}
            >
              <span className="font-semibold text-slate-100">
                {d.party_name} · {t('Invoice', 'इनवॉइस')} {d.invoice_no}
              </span>
              <span className="text-sm text-slate-300">
                {t('Weighbridge', 'धर्म-कांटा')} {Math.round(net).toLocaleString('en-IN')} kg ·{' '}
                {t('small scale', 'छोटा कांटा')} {Math.round(d.kg_dispatched).toLocaleString('en-IN')} kg ·{' '}
                {diffKg > 0 ? '+' : ''}
                {Math.round(diffKg).toLocaleString('en-IN')} kg ({pct > 0 ? '+' : ''}
                {pct.toFixed(2)}%)
              </span>
            </Row>
          ))}
        </Group>
        <Group title={t('Dispatch shortages', 'डिस्पैच कमी')} count={dispatchShortages.length}>
          {dispatchShortages.map((d) => (
            <Row
              key={d.id}
              onOpen={() => goTo('dispatch', { dispatchId: d.id })}
              onAcknowledge={() => onAcknowledgeException('dispatch_shortage', d.id, null)}
            >
              <span className="font-semibold text-slate-100">{d.party_name}</span>
              <span className="text-sm text-slate-300">
                {t('Invoice', 'इनवॉइस')} {d.invoice_no} · {t('short', 'कमी')} {d.shortage_kg?.toFixed(0)} kg
                {d.shortage_reported_date ? ` · ${d.shortage_reported_date}` : ''}
              </span>
            </Row>
          ))}
        </Group>
      </Panel>

      {/* The floor today */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section id="dash-heats" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText as="h2" en="Heats in progress" hi="प्रगति में हीट" className="text-lg font-bold text-slate-100" />
          {activeHeats.length === 0 ? (
            <p className="text-sm text-slate-400">{t('No active heats.', 'कोई सक्रिय हीट नहीं।')}</p>
          ) : (
            <ul className="space-y-2">
              {activeHeats.map((heat) => (
                <li key={heat.id}>
                  <button
                    type="button"
                    onClick={() => openHeat(heat.id)}
                    className="group flex w-full items-center justify-between gap-3 rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2 text-left text-slate-300 hover:bg-slate-800"
                  >
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-semibold text-slate-100">{heat.heat_no}</span>
                      <HeatStarted at={heat.created_at} />
                      <span className="text-sm">
                        {heat.furnace_code} · {heat.grade_code}
                      </span>
                      <HeatStatusBadge status={heat.status} />
                    </span>
                    <OpenHint />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="dash-recovery" className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
          <BilingualText as="h2" en="Today's recovery" hi="आज की रिकवरी" className="text-lg font-bold text-slate-100" />
          {!recovery ? (
            <p className="text-sm text-slate-400">{t('No outputs recorded today yet.', 'आज अभी कोई आउटपुट दर्ज नहीं।')}</p>
          ) : (
            <>
              <p className="text-sm text-slate-400">
                {recovery.heatCount} {recovery.heatCount === 1 ? t('heat', 'हीट') : t('heats', 'हीट')}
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
                    <p className="text-xs text-slate-300">{pct.toFixed(1)}%</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <CostingDashboardPanel
        heats={heats}
        sheets={costingSheets}
        standards={costingStandards}
        ackRequired={costingAckRequired}
        isOwner={isOwner}
        showWaiting={false}
      />
    </div>
  )
}

function Panel({
  id,
  title,
  count,
  tone,
  empty,
  note,
  children,
}: {
  id: string
  title: string
  count: number
  tone: 'amber' | 'red'
  empty: string
  note?: string
  children: ReactNode
}) {
  const active = count > 0
  const border = !active ? 'border-slate-700' : tone === 'amber' ? 'border-amber-500/60' : 'border-red-500/60'
  const badge = tone === 'amber' ? 'bg-amber-500 text-on-accent' : 'bg-red-500 text-white'
  return (
    <section id={id} className={`scroll-mt-24 space-y-3 rounded-2xl border bg-slate-800/40 p-4 ${border}`}>
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-bold text-slate-100">{title}</h2>
        {active && <span className={`rounded-full px-2.5 py-0.5 text-sm font-extrabold ${badge}`}>{count}</span>}
      </div>
      {!active ? (
        <p className="text-sm text-slate-400">✓ {empty}</p>
      ) : (
        <>
          {note && <p className="text-sm text-slate-400">{note}</p>}
          <div className="space-y-4">{children}</div>
        </>
      )}
    </section>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-slate-300">
        {title} <span className="font-semibold text-slate-400">({count})</span>
      </h3>
      <ul className="space-y-2">{children}</ul>
    </div>
  )
}

// One line per item: what it is, then Acknowledge (where it applies) and Open.
function Row({ onOpen, onAcknowledge, children }: { onOpen: () => void; onAcknowledge?: () => Promise<void>; children: ReactNode }) {
  const { t } = useLanguage()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <li className="rounded-lg border border-slate-700 bg-slate-900/50">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <button type="button" onClick={onOpen} className="group flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-slate-300">
          <span className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">{children}</span>
          <OpenHint />
        </button>
        {onAcknowledge && (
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
                setBusy(false)
              }
            }}
            className="min-h-10 shrink-0 rounded-lg border border-slate-500 px-3 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {busy ? t('Saving…', 'सेव हो रहा है…') : t('Acknowledge', 'स्वीकार करें')}
          </button>
        )}
      </div>
      {error && <p className="px-3 pb-2 text-sm text-red-300">{error}</p>}
    </li>
  )
}
