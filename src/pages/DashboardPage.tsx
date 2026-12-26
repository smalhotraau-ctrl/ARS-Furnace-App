import { readableError } from '../lib/errorMessage'
import { YesterdayCard } from '../components/daily/YesterdayCard'
import { weighbridgeVariance } from '../types/dispatch'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { BilingualText } from '../components/ui/BilingualText'
import { PlantDashboard } from '../components/dashboard/PlantDashboard'
import { QADashboard } from '../components/dashboard/QADashboard'
import { SupervisorDashboard } from '../components/dashboard/SupervisorDashboard'
import { startOfTodayIso } from '../lib/dashboardService'
import { fetchDispatches, loadLocalDispatches } from '../lib/dispatchService'
import {
  collectPlanVarianceFlags,
  fetchBatchPlansForHeat,
  fetchCancelRequests,
  fetchChargeLines,
  fetchActiveMaterials,
  fetchCycleLog,
  fetchHeatNoCorrections,
  acknowledgeHeatNoChange,
  fetchHeats,
  fetchMainFurnacesForHeat,
  loadLocalHeats,
} from '../lib/heatService'
import {
  acknowledgeCycleStageTimeFlag,
  fetchOpenCycleStageTimeFlags,
  syncCycleTimeQueue,
} from '../lib/cycleTimeService'
import { fetchChangeRequests, fetchRequiresOwnerApprovalFor } from '../lib/masterAdminService'
import { cachedWeighmentHours, fetchWeighmentHours } from '../lib/weighment'
import { acknowledgeException, ackKey, fetchExceptionAcks } from '../lib/exceptionAckService'
import { fetchCostingSheets, fetchCostingStandards, type CostingSheetRecord, type CostingStandards } from '../lib/costingSheetService'
import {
  acknowledgeYieldFlag,
  fetchHeatOutputsSince,
  fetchOpenYieldFlags,
  fetchOutputEditsAwaitingAck,
  fetchCastingSkippedOutputs,
} from '../lib/outputService'
import { isCompositionOutOfSpec } from '../lib/spectroCalc'
import { fetchHeatsForSpectro, fetchSpectroReports } from '../lib/spectroService'
import { spectroDueState } from '../lib/spectroDue'
import type { SpectroException } from '../components/heat/SpectroExceptionsPanel'
import { fetchUserChangeRequests, requestsInScope } from '../lib/userManagementService'
import type { PlanVarianceFlag } from '../lib/heatService'
import type { CycleStageTimeFlag } from '../types/cycleTime'
import type { BatchPlan, FurnaceOption } from '../types/batchPlan'
import type { Dispatch } from '../types/dispatch'
import type { Heat, HeatCancelRequest, HeatNoCorrection } from '../types/heat'
import { isActiveHeat } from '../types/heat'
import type { MasterAdminChangeRequest } from '../types/masterAdmin'
import type { HeatOutput, HeatOutputFlag } from '../types/output'
import type { SpectroReport } from '../types/spectro'
import type { UserChangeRequest } from '../types/userManagement'

// Plant setting (migration 58): weighbridge vs small scale difference that raises an exception.
const WEIGHBRIDGE_LIMIT_PCT = 0.5

export function DashboardPage() {
  const { t } = useLanguage()
  const { user } = useAuth()
  const role = user!.role

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [heats, setHeats] = useState<Heat[]>(() => loadLocalHeats())
  const [furnaces, setFurnaces] = useState<FurnaceOption[]>([])
  const [reports, setReports] = useState<SpectroReport[]>([])
  const [spectroExceptions, setSpectroExceptions] = useState<SpectroException[]>([])
  const [yieldFlags, setYieldFlags] = useState<HeatOutputFlag[]>([])
  const [todaysOutputs, setTodaysOutputs] = useState<HeatOutput[]>([])
  const [dispatches, setDispatches] = useState<Dispatch[]>(() => loadLocalDispatches())
  const [batchPlans, setBatchPlans] = useState<BatchPlan[]>([])
  const [cancelRequests, setCancelRequests] = useState<HeatCancelRequest[]>([])
  const [heatNoCorrections, setHeatNoCorrections] = useState<HeatNoCorrection[]>([])
  const [changeRequests, setChangeRequests] = useState<MasterAdminChangeRequest[]>([])
  const [userChangeRequests, setUserChangeRequests] = useState<UserChangeRequest[]>([])
  const [planVarianceFlags, setPlanVarianceFlags] = useState<PlanVarianceFlag[]>([])
  const [cycleTimeFlags, setCycleTimeFlags] = useState<CycleStageTimeFlag[]>([])
  const [materialNames, setMaterialNames] = useState<Map<string, string>>(new Map())
  const [costingSheets, setCostingSheets] = useState<CostingSheetRecord[]>([])
  const [costingStandards, setCostingStandards] = useState<CostingStandards | null>(null)
  const [costingAckRequired, setCostingAckRequired] = useState(true)
  const [exceptionAcks, setExceptionAcks] = useState<Set<string>>(new Set())
  const [outputEdits, setOutputEdits] = useState<HeatOutput[]>([])
  const [castingSkipped, setCastingSkipped] = useState<HeatOutput[]>([])
  const [weighmentHours, setWeighmentHours] = useState(() => cachedWeighmentHours())

  const refresh = useCallback(async () => {
    setError(null)
    setLoading(true)
    try {
      const todayStart = startOfTodayIso()

      if (role === 'supervisor') {
        const [nextHeats, nextFurnaces, nextHours] = await Promise.all([
          navigator.onLine ? fetchHeats() : Promise.resolve(loadLocalHeats()),
          fetchMainFurnacesForHeat(),
          fetchWeighmentHours(),
        ])
        setHeats(nextHeats)
        setFurnaces(nextFurnaces)
        setWeighmentHours(nextHours)
        return
      }

      if (role === 'qa') {
        const [nextReports, nextHeats] = await Promise.all([
          fetchSpectroReports(),
          fetchHeatsForSpectro(),
        ])
        setReports(nextReports)
        setHeats(nextHeats)
        return
      }

      const isOwner = role === 'admin_owner'
      if (navigator.onLine) await syncCycleTimeQueue()
      const [
        nextHeats,
        nextFlags,
        nextCycleTimeFlags,
        nextOutputs,
        nextDispatches,
        nextCancels,
        nextCorrections,
        nextChanges,
        nextBatchPlans,
        nextUserChanges,
        nextChargeLines,
        nextCycle,
        nextSpectro,
        nextMaterials,
        nextCostingSheets,
        nextCostingStandards,
        nextCostingAck,
        nextAcks,
        nextOutputEdits,
        nextHours,
        nextCastingSkipped,
      ] = await Promise.all([
        navigator.onLine ? fetchHeats() : Promise.resolve(loadLocalHeats()),
        fetchOpenYieldFlags(),
        fetchOpenCycleStageTimeFlags(),
        fetchHeatOutputsSince(todayStart),
        navigator.onLine ? fetchDispatches() : Promise.resolve(loadLocalDispatches()),
        fetchCancelRequests().catch(() => []),
        fetchHeatNoCorrections().catch(() => []),
        fetchChangeRequests().catch(() => []),
        navigator.onLine ? fetchBatchPlansForHeat() : Promise.resolve([]),
        isOwner
          ? fetchUserChangeRequests()
              .then((reqs) => requestsInScope(reqs, 'furnace'))
              .catch(() => [])
          : Promise.resolve([]),
        navigator.onLine ? fetchChargeLines().catch(() => []) : Promise.resolve([]),
        navigator.onLine ? fetchCycleLog().catch(() => []) : Promise.resolve([]),
        navigator.onLine ? fetchSpectroReports().catch(() => []) : Promise.resolve([] as SpectroReport[]),
        fetchActiveMaterials().catch(() => []),
        navigator.onLine ? fetchCostingSheets().catch(() => [] as CostingSheetRecord[]) : Promise.resolve([] as CostingSheetRecord[]),
        fetchCostingStandards().catch(() => null),
        fetchRequiresOwnerApprovalFor('costing_ack').catch(() => true),
        fetchExceptionAcks().catch(() => new Set<string>()),
        fetchOutputEditsAwaitingAck().catch(() => [] as HeatOutput[]),
        fetchWeighmentHours(),
        fetchCastingSkippedOutputs().catch(() => [] as HeatOutput[]),
      ])

      setHeats(nextHeats)
      setMaterialNames(new Map(nextMaterials.map((m) => [m.code, m.name])))
      setCostingSheets(nextCostingSheets)
      setCostingStandards(nextCostingStandards)
      setCostingAckRequired(nextCostingAck)
      setExceptionAcks(nextAcks)
      setOutputEdits(nextOutputEdits)
      setCastingSkipped(nextCastingSkipped)
      setWeighmentHours(nextHours)
      setYieldFlags(nextFlags)
      setCycleTimeFlags(nextCycleTimeFlags)
      setTodaysOutputs(nextOutputs)
      setDispatches(nextDispatches)
      setCancelRequests(nextCancels)
      setHeatNoCorrections(nextCorrections)
      setChangeRequests(nextChanges)
      setBatchPlans(nextBatchPlans)
      setUserChangeRequests(nextUserChanges)
      setPlanVarianceFlags(collectPlanVarianceFlags(nextHeats, nextBatchPlans, nextChargeLines))
      // Heats that reached casting without a Final Spectro report, last 30 days (reminder only).
      const since = Date.now() - 30 * 24 * 60 * 60 * 1000
      setSpectroExceptions(
        nextHeats
          .filter((h) => h.status !== 'Cancelled' && new Date(h.created_at).getTime() >= since)
          .flatMap((h) => {
            const heatReports = nextSpectro.filter((r) => r.heat_id === h.id)
            const state = spectroDueState(h, nextCycle.filter((e) => e.heat_id === h.id), heatReports)
            return state === 'final_missed'
              ? [{ heat_id: h.id, heat_no: h.heat_no, grade_code: h.grade_code, status: h.status, has_process: heatReports.some((r) => r.report_type === 'process') }]
              : []
          }),
      )
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setLoading(false)
    }
  }, [role])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const heatById = new Map(heats.map((h) => [h.id, h]))

  const flaggedReports = reports
    .filter((r) => r.composition.some((e) => isCompositionOutOfSpec(e)))
    .map((r) => ({ report: r, heatNo: heatById.get(r.heat_id)?.heat_no ?? r.heat_id, startedAt: heatById.get(r.heat_id)?.created_at }))


  const activeHeatIds = new Set(heats.filter((h) => isActiveHeat(h.status)).map((h) => h.id))
  const spectroQueue = reports
    .filter((r) => activeHeatIds.has(r.heat_id))
    .map((r) => ({ report: r, heatNo: heatById.get(r.heat_id)?.heat_no ?? r.heat_id, startedAt: heatById.get(r.heat_id)?.created_at }))

  // Acknowledged on the dashboard (migration 42) → no longer shown.
  const dispatchShortages = dispatches.filter(
    (d) => d.shortage_kg != null && d.shortage_kg > 0 && !exceptionAcks.has(ackKey('dispatch_shortage', d.id)),
  )
  // Weighbridge net differs from the small-scale kg booked by more than the plant limit (0.5%).
  const weighbridgeVariances = dispatches
    .map((d) => ({ dispatch: d, v: weighbridgeVariance(d) }))
    .filter(({ dispatch, v }) => v && Math.abs(v.pct) > WEIGHBRIDGE_LIMIT_PCT && !exceptionAcks.has(ackKey('weighbridge_variance', dispatch.id)))
    .map(({ dispatch, v }) => ({ dispatch, net: v!.net, diffKg: v!.diffKg, pct: v!.pct }))
  const openSpectroExceptions = spectroExceptions.filter((s) => !exceptionAcks.has(ackKey('spectro_final', s.heat_id)))
  const openPlanVarianceFlags = planVarianceFlags.filter(
    (f) => !exceptionAcks.has(ackKey('plan_variance', `${f.heat_id}:${f.material_code}`)),
  )
  const batchPlansAwaitingReview = batchPlans.filter((p) => !p.owner_reviewed)

  const isPlantRole = role === 'plant_head' || role === 'admin_owner'
  const layoutClass = isPlantRole ? 'mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl' : 'mx-auto max-w-3xl space-y-6 px-4 py-6'

  return (
    <div className={layoutClass}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <BilingualText as="h1" en="Dashboard" hi="डैशबोर्ड" className="text-3xl font-bold text-slate-100" />
          <p className="text-sm text-slate-400">
            {role === 'supervisor' &&
              t("Today's furnace status at a glance.", 'आज की फर्नेस स्थिति एक नज़र में।')}
            {role === 'qa' && t('Quality flags and spectro queue.', 'गुणवत्ता फ्लैग और स्पेक्ट्रो कतार।')}
            {isPlantRole && t('Full plant overview.', 'पूर्ण संयंत्र अवलोकन।')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-300 hover:bg-slate-800"
        >
          {t('Refresh', 'रीफ़्रेश')}
        </button>
      </header>

      {error && (
        <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-2 text-sm text-red-200">{error}</p>
      )}

      {loading && <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {!loading && role === 'supervisor' && <SupervisorDashboard furnaces={furnaces} heats={heats} weighmentHours={weighmentHours} />}

      {!loading && role === 'qa' && (
        <QADashboard
          flaggedReports={flaggedReports}
          spectroQueue={spectroQueue}
          activeHeatIds={activeHeatIds}
        />
      )}

      {!loading && role === 'admin_owner' && <YesterdayCard />}

      {!loading && isPlantRole && (
        <PlantDashboard
          role={role}
          currentUserId={user!.id}
          heats={heats}
          yieldFlags={yieldFlags}
          cycleTimeFlags={cycleTimeFlags}
          planVarianceFlags={openPlanVarianceFlags}
          spectroExceptions={openSpectroExceptions}
          todaysOutputs={todaysOutputs}
          dispatchShortages={dispatchShortages}
          weighbridgeVariances={weighbridgeVariances}
          castingSkipped={castingSkipped.filter((o) => !exceptionAcks.has(ackKey('casting_skipped', o.id)))}
          batchPlansAwaitingReview={batchPlansAwaitingReview}
          cancelRequests={cancelRequests}
          heatNoCorrections={heatNoCorrections}
          changeRequests={changeRequests}
          userChangeRequests={userChangeRequests}
          materialNames={materialNames}
          costingSheets={costingSheets}
          costingStandards={costingStandards}
          costingAckRequired={costingAckRequired}
          outputEdits={outputEdits}
          weighmentHours={weighmentHours}
          weighmentAcks={exceptionAcks}
          onAcknowledgeYieldFlag={async (flag, note) => {
            await acknowledgeYieldFlag(user!, flag, note)
            setYieldFlags((prev) => prev.filter((f) => f.id !== flag.id))
          }}
          onAcknowledgeException={async (kind, ref, heatId) => {
            await acknowledgeException(user!, kind, ref, heatId)
            setExceptionAcks((prev) => new Set(prev).add(ackKey(kind, ref)))
          }}
          onAcknowledgeHeatNoChange={async (id) => {
            acknowledgeHeatNoChange(user!, id)
            setHeatNoCorrections((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'acknowledged' } : c)))
          }}
          onAcknowledgeCycleTimeFlag={async (flag, note) => {
            await acknowledgeCycleStageTimeFlag(user!, flag, note)
            setCycleTimeFlags((prev) => prev.filter((f) => f.id !== flag.id))
          }}
        />
      )}
    </div>
  )
}
