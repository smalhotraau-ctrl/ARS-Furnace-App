import { ShiftPanel } from '../components/shift/ShiftPanel'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { ChargePanel } from '../components/heat/ChargePanel'
import { HeatQuickBar } from '../components/heat/HeatQuickBar'
import { SpectroStrip } from '../components/heat/SpectroStrip'
import { fetchGradeSpecs, fetchSpectroReports, loadLocalSpectroReports, saveSpectroReport } from '../lib/spectroService'
import { SpectroEntrySheet } from '../components/heat/SpectroEntrySheet'
import { OperatorsCard } from '../components/heat/OperatorsCard'
import { FinalSampleReminder, type FinalReminderChoice } from '../components/heat/FinalSampleReminder'
import type { GradeSpecRow } from '../types/batchPlan'
import { spectroDueState } from '../lib/spectroDue'
import type { SpectroReport } from '../types/spectro'
import { CycleStageGrid } from '../components/heat/CycleStageGrid'
import { HeatDetailHeader } from '../components/heat/HeatDetailHeader'
import { HeatNoChangeCard } from '../components/heat/HeatNoChangeCard'
import { CastingWeightsCard } from '../components/heat/CastingWeightsCard'
import {
  addCastingWeighment,
  fetchCastingWeighments,
  loadLocalCastingWeighments,
  removeCastingWeighment,
  syncCastingQueue,
  type CastingWeighment,
} from '../lib/castingService'
import { getHeatIdAliases } from '../lib/heatOfflineStore'
import { DownloadHeatSheetButton } from '../components/heat/DownloadHeatSheetButton'
import { HeatList } from '../components/heat/HeatList'
import { MakerCheckerForms } from '../components/heat/MakerCheckerForms'
import { StartHeatForm } from '../components/heat/StartHeatForm'
import { TempReadingsList } from '../components/heat/TempReadingsList'
import { SavedConfirmation } from '../components/ui/SavedConfirmation'
import { BilingualText } from '../components/ui/BilingualText'
import { useLanguage } from '../context/LanguageContext'
import { scrollToId, useNavigation } from '../context/NavigationContext'
import { fetchGradeCodes } from '../lib/batchPlanService'
import { getCachedBatchPlans } from '../lib/batchPlanOfflineStore'
import {
  addChargeLine,
  addTempReading,
  decideCancelRequest,
  deleteChargeLine,
  decideHeatNoCorrection,
  fetchActiveMaterials,
  fetchBatchPlansForHeat,
  fetchCancelRequests,
  fetchChargeLines,
  fetchCycleLog,
  fetchHeatNoCorrections,
  acknowledgeHeatNoChange,
  changeHeatNo,
  heatNoPrefixFor,
  suggestHeatNo,
  fetchHeats,
  fetchMainFurnacesForHeat,
  fetchTempReadings,
  finishCycleStage,
  getHeatPendingCount,
  getHeatSyncErrors,
  loadLocalChargeLines,
  loadLocalCycleLog,
  loadLocalHeats,
  loadLocalTempReadings,
  recordHeatFuel,
  recordOperatorCount,
  startCycleStage,
  startHeat,
  submitCancelRequest,
  submitHeatNoCorrection,
  syncHeatQueue,
  updateChargeLine,
} from '../lib/heatService'
import { floorWorkerPageClass } from '../lib/pageLayout'
import { fetchCycleStageTimeStandards, syncCycleTimeQueue } from '../lib/cycleTimeService'
import { heatStatusForCycleStage, runningStages, shouldAdvanceHeatStatus } from '../lib/heatStatus'
import type { CycleStageTimeStandardRow } from '../types/cycleTime'
import type { BatchPlan, FurnaceOption, MaterialOption } from '../types/batchPlan'
import type { ChargeLine, CycleLogEntry, Heat, HeatNoCorrection, TempReading } from '../types/heat'
import { isActiveHeat, occupiesFurnace, type CycleStage } from '../types/heat'
import { StageStartWarning, type StageStartChoice } from '../components/heat/StageStartWarning'

// Charging and Cycle Log were previously two separate screens/tabs. Per the
// updated 03d note, they are now one combined screen: Start New Heat when
// there's no active heat, then one view combining the cycle-tap grid and
// charge-line entry for the active heat. Access rules are unchanged —
// Supervisor enters both, QA has view-only access to charging (no access to
// cycle/temps), Plant Head/Owner view both.
export function HeatChargingPage() {
  const { t } = useLanguage()
  const { target: navTarget, clearTarget: clearNavTarget, goTo } = useNavigation()
  const { user } = useAuth()
  const role = user!.role

  const [heats, setHeats] = useState<Heat[]>(() => loadLocalHeats())
  const [selectedHeat, setSelectedHeat] = useState<Heat | null>(null)
  const [chargeLines, setChargeLines] = useState<ChargeLine[]>([])
  const [cycleEntries, setCycleEntries] = useState<CycleLogEntry[]>([])
  const [tempReadings, setTempReadings] = useState<TempReading[]>([])
  const [castingRows, setCastingRows] = useState<CastingWeighment[]>([])
  const [spectroReports, setSpectroReports] = useState<SpectroReport[]>([])
  const [cycleStageTimeStandards, setCycleStageTimeStandards] = useState<CycleStageTimeStandardRow[]>([])
  const [furnaces, setFurnaces] = useState<FurnaceOption[]>([])
  const [materials, setMaterials] = useState<MaterialOption[]>([])
  const [gradeCodes, setGradeCodes] = useState<string[]>([])
  const [batchPlans, setBatchPlans] = useState<BatchPlan[]>([])
  const [pendingCancels, setPendingCancels] = useState<Array<{ id: string; heat_id: string; reason: string }>>([])
  const [pendingCorrections, setPendingCorrections] = useState<
    Array<{ id: string; heat_id: string; original_heat_no: string; requested_heat_no: string; reason: string }>
  >([])
  // Heat-number changes made directly on a heat, still waiting for Plant Head / Owner to check.
  const [heatNoChanges, setHeatNoChanges] = useState<HeatNoCorrection[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [savedVisible, setSavedVisible] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pendingUploads, setPendingUploads] = useState(getHeatPendingCount())
  const [syncErrors, setSyncErrors] = useState(getHeatSyncErrors())
  const [tab, setTab] = useState<'charge' | 'cycle'>('charge')
  const [fuelPrompt, setFuelPrompt] = useState(false)
  const [spectroSheet, setSpectroSheet] = useState<'process' | 'final' | null>(null)
  const [gradeSpecs, setGradeSpecs] = useState<GradeSpecRow[]>([])
  const [finalAsk, setFinalAsk] = useState<((choice: FinalReminderChoice) => void) | null>(null)
  const [startAsk, setStartAsk] = useState<{
    stage: CycleStage
    running: CycleLogEntry[]
    resolve: (choice: StageStartChoice) => void
  } | null>(null)
  const [showStartForm, setShowStartForm] = useState(false)
  const [startFurnace, setStartFurnace] = useState('')
  // How often each material has been charged across all heats — tiles show most-used first.
  const [usage, setUsage] = useState<Map<string, number>>(new Map())

  const canStartAndCharge = role === 'supervisor'
  const canViewCharging = role === 'supervisor' || role === 'qa' || role === 'plant_head' || role === 'admin_owner'
  // QA views the cycle log read-only (owner decision, migration 33); only Supervisor taps.
  const canViewCycle =
    role === 'supervisor' || role === 'qa' || role === 'plant_head' || role === 'admin_owner'
  const canRequestCancel = role === 'plant_head'
  // Heat numbers are now changed directly on the heat (owner decision, Dec 2026); Plant Head no
  // longer raises requests. Old pending requests can still be decided by the Owner.
  const canRequestCorrection = false
  const canDecide = role === 'admin_owner'
  const canAckHeatNo = role === 'plant_head' || role === 'admin_owner'
  const showPendingIndicator = role === 'plant_head' || role === 'admin_owner'
  // Plant Head / Owner use this screen on a desktop: heat list beside the heat, charging and
  // cycle side by side. Supervisor and QA keep the phone layout with Charge / Cycle tabs.
  const isPower = role === 'plant_head' || role === 'admin_owner'

  const linkedPlan = useMemo(
    () => batchPlans.find((p) => p.id === selectedHeat?.batch_plan_id) ?? null,
    [batchPlans, selectedHeat],
  )


  const refreshData = useCallback(async () => {
    try {
      if (navigator.onLine) await syncHeatQueue()
      if (navigator.onLine) await syncCycleTimeQueue()
      setPendingUploads(getHeatPendingCount())
      setSyncErrors(getHeatSyncErrors())
      const [nextHeats, nextFurnaces, nextMaterials, nextGradeCodes, nextPlans] = await Promise.all([
        navigator.onLine ? fetchHeats() : Promise.resolve(loadLocalHeats()),
        fetchMainFurnacesForHeat().catch(() => []),
        fetchActiveMaterials().catch(() => []),
        fetchGradeCodes().catch(() => []),
        fetchBatchPlansForHeat().catch(() => getCachedBatchPlans()),
      ])
      setHeats(nextHeats)
      setFurnaces(nextFurnaces)
      setMaterials(nextMaterials)
      setGradeCodes(nextGradeCodes)
      setBatchPlans(nextPlans)

      if (navigator.onLine) {
        const all = await fetchChargeLines().catch(() => [] as ChargeLine[])
        const counts = new Map<string, number>()
        for (const l of all) counts.set(l.material_code, (counts.get(l.material_code) ?? 0) + 1)
        setUsage(counts)
      }

      if (canViewCycle) {
        const standards = await fetchCycleStageTimeStandards().catch(() => [] as CycleStageTimeStandardRow[])
        setCycleStageTimeStandards(standards)
      }
      // Grade ranges for the Spectro sheet, kept on the phone so it works offline too.
      if (canStartAndCharge) {
        try {
          const specs = await fetchGradeSpecs()
          setGradeSpecs(specs)
          localStorage.setItem('furnace:grade_specs', JSON.stringify(specs))
        } catch {
          try {
            setGradeSpecs(JSON.parse(localStorage.getItem('furnace:grade_specs') ?? '[]') as GradeSpecRow[])
          } catch {
            setGradeSpecs([])
          }
        }
      }

      if (canDecide && navigator.onLine) {
        const cancels = await fetchCancelRequests().catch(() => [])
        setPendingCancels(cancels.filter((r) => r.status === 'pending'))
      }
      if ((canStartAndCharge || canAckHeatNo) && navigator.onLine) {
        const corrections = await fetchHeatNoCorrections().catch(() => [])
        if (canDecide) setPendingCorrections(corrections.filter((r) => r.status === 'pending'))
        setHeatNoChanges(corrections.filter((r) => r.status === 'applied'))
      }
      setPendingUploads(getHeatPendingCount())
      setSyncErrors(getHeatSyncErrors())
    } catch {
      setHeats(loadLocalHeats())
      setPendingUploads(getHeatPendingCount())
      setSyncErrors(getHeatSyncErrors())
    } finally {
      setLoading(false)
    }
  }, [canDecide, canViewCycle, canStartAndCharge, canAckHeatNo])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  // Without this, a request/entry queued while offline (e.g. a Plant Head's cancel request
  // submitted with no connection) only ever gets a chance to sync on the next full remount of
  // this page — it can sit invisibly stuck in local storage indefinitely otherwise, which is
  // why an approved-looking submission can fail to ever reach the Owner's approval queue.
  useEffect(() => {
    function handleOnline() {
      void refreshData()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [refreshData])

  useEffect(() => {
    if (!selectedHeat) return
    const updated = heats.find((h) => h.id === selectedHeat.id)
    if (
      updated &&
      (updated.status !== selectedHeat.status ||
        updated.heat_no !== selectedHeat.heat_no ||
        updated.updated_at !== selectedHeat.updated_at)
    ) {
      setSelectedHeat(updated)
    }
  }, [heats, selectedHeat])

  useEffect(() => {
    async function loadHeatDetail() {
      if (!selectedHeat) {
        setChargeLines([])
        setCycleEntries([])
        setTempReadings([])
        setSpectroReports([])
        return
      }
      // Render whatever's already cached immediately, before any network round-trip. cycle_log
      // is permanent/immutable — if a fetch fails (offline, a flaky floor connection) and we fell
      // back to an empty list instead of the last known state, an already-started or already-
      // finished stage would flash as "not started", inviting a second Start tap that creates a
      // duplicate row for the same stage. Same risk applies to charge lines/temp readings, so all
      // three now fall back to cache instead of blank on failure.
      setChargeLines(loadLocalChargeLines(selectedHeat.id))
      setCycleEntries(loadLocalCycleLog(selectedHeat.id))
      setTempReadings(loadLocalTempReadings(selectedHeat.id))
      setCastingRows(loadLocalCastingWeighments(selectedHeat.id, getHeatIdAliases(selectedHeat.id)))
      if (navigator.onLine) {
        const castingHeatId = selectedHeat.id
        void fetchCastingWeighments(castingHeatId)
          .then((rows) => setCastingRows(rows))
          .catch(() => undefined)
      }

      const [lines, entries, readings] = await Promise.all([
        navigator.onLine
          ? fetchChargeLines(selectedHeat.id).catch(() => loadLocalChargeLines(selectedHeat.id))
          : Promise.resolve(loadLocalChargeLines(selectedHeat.id)),
        navigator.onLine
          ? fetchCycleLog(selectedHeat.id).catch(() => loadLocalCycleLog(selectedHeat.id))
          : Promise.resolve(loadLocalCycleLog(selectedHeat.id)),
        navigator.onLine
          ? fetchTempReadings(selectedHeat.id).catch(() => loadLocalTempReadings(selectedHeat.id))
          : Promise.resolve(loadLocalTempReadings(selectedHeat.id)),
      ])
      setChargeLines(lines)
      setCycleEntries(entries)
      setTempReadings(readings)
      const heatId = selectedHeat.id
      setSpectroReports(
        navigator.onLine
          ? await fetchSpectroReports(heatId).catch(() => [] as SpectroReport[])
          : loadLocalSpectroReports().filter((r) => r.heat_id === heatId),
      )
    }
    void loadHeatDetail()
  }, [selectedHeat])

  function showSaved() {
    setSavedVisible(true)
    window.setTimeout(() => setSavedVisible(false), 2200)
  }

  async function flushSyncState() {
    await syncHeatQueue()
    setPendingUploads(getHeatPendingCount())
    setSyncErrors(getHeatSyncErrors())
  }

  // Charge lines stay correctable by the Supervisor until the output is entered.
  const runningStatuses = ['Planned', 'Charging', 'Melting', 'Casting', 'Awaiting Weighment']
  const activeSelected = Boolean(selectedHeat && isActiveHeat(selectedHeat.status))
  const heatRunning = Boolean(selectedHeat && runningStatuses.includes(selectedHeat.status))

  const activeHeats = heats.filter((h) => isActiveHeat(h.status))
  const historyHeats = heats.filter((h) => h.status === 'Closed' || h.status === 'Cancelled')
  const listHeats = showHistory ? historyHeats : activeHeats
  const singleActiveHeat = !showHistory && activeHeats.length === 1 ? activeHeats[0] : null
  const showHeatPicker = isPower || showHistory || activeHeats.length !== 1
  // A heat whose weights are pending no longer holds its furnace.
  const busyFurnaces = new Map(activeHeats.filter((h) => occupiesFurnace(h.status)).map((h) => [h.furnace_code, h.heat_no]))
  const meltingStarted = cycleEntries.some((e) => e.stage === 'melting')
  const totalKg = chargeLines.reduce((sum, l) => sum + Number(l.net_kg), 0)

  useEffect(() => {
    if (singleActiveHeat && selectedHeat?.id !== singleActiveHeat.id) {
      setSelectedHeat(singleActiveHeat)
    }
  }, [singleActiveHeat, selectedHeat?.id])

  // Opened from a dashboard item: select that heat (from history if it is closed).
  useEffect(() => {
    if (loading || !navTarget) return
    if (navTarget.startFurnace) {
      setStartFurnace(navTarget.startFurnace)
      setShowStartForm(true)
    }
    const heat = navTarget.heatId ? heats.find((h) => h.id === navTarget.heatId) : undefined
    if (heat) {
      if (!isActiveHeat(heat.status)) setShowHistory(true)
      setSelectedHeat(heat)
      if (navTarget.heatTab) setTab(navTarget.heatTab)
      if (!navTarget.heatApprovals) scrollToId('heat-detail')
    }
    clearNavTarget()
  }, [loading, navTarget, heats, clearNavTarget])

  if (!canViewCharging) return null

  function patchSelected(next: Heat) {
    setHeats((prev) => prev.map((h) => (h.id === next.id ? next : h)))
    setSelectedHeat(next)
  }

  async function finishEntry(entry: CycleLogEntry) {
    if (!selectedHeat) return
    const updated = await finishCycleStage(entry)
    setCycleEntries((prev) => prev.map((e) => (e.id === entry.id ? updated : e)))
    // Cleaning done: weights are now pending and the furnace is free for the next heat.
    if (entry.stage === 'cleaning' && shouldAdvanceHeatStatus(selectedHeat.status, 'Awaiting Weighment')) {
      patchSelected({ ...selectedHeat, status: 'Awaiting Weighment', cycle_completed_at: updated.finish_ts })
    }
    await flushSyncState()
    showSaved()
    // Fuel is entered once, when the heat finishes.
    const fuelMissing = selectedHeat.lshs_litres == null && selectedHeat.png_end_reading == null
    if (entry.stage === 'cleaning' && canStartAndCharge && fuelMissing) setFuelPrompt(true)
  }

  // Shown in place on a phone (tabs) and side by side for Plant Head / Owner on a desktop.
  const panelClass = (which: 'charge' | 'cycle') =>
    `${tab === which ? 'block' : 'hidden'} ${isPower ? 'lg:block' : ''} space-y-4`

  return (
    <div className={floorWorkerPageClass(role)}>
      <BilingualText as="h1" en="Heat Charging & Cycle Log" hi="हीट चार्जिंग व साइकिल लॉग" className="text-3xl font-bold" />
      <ShiftPanel heats={heats} />

      {showPendingIndicator && pendingUploads > 0 && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">
          {t(`${pendingUploads} entries pending upload`, `${pendingUploads} प्रविष्टियाँ अपलोड बाकी`)}
        </p>
      )}

      {syncErrors.length > 0 && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          <p className="font-semibold">{t('Some entries failed to save', 'कुछ प्रविष्टियाँ सहेजी नहीं गईं')}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {syncErrors.slice(0, 3).map((err) => (
              <li key={`${err.at}-${err.action}`}>{err.message}</li>
            ))}
          </ul>
          {syncErrors.length > 3 && (
            <p className="mt-2 text-red-300">{t(`+ ${syncErrors.length - 3} more`, `+ ${syncErrors.length - 3} और`)}</p>
          )}
        </div>
      )}

      {loading && <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {/* Owner's pending approvals first: the maker-checker queue for heat cancellation and
          heat-number corrections (03b §3). */}
      {canDecide && (pendingCancels.length > 0 || pendingCorrections.length > 0) && (
        <MakerCheckerForms
          heat={null}
          canRequestCancel={false}
          canRequestCorrection={false}
          canDecide
          pendingCancels={pendingCancels}
          pendingCorrections={pendingCorrections}
          onCancelRequest={async () => {}}
          onCorrectionRequest={async () => {}}
          onDecideCancel={async (requestId, approve, note) => {
            const req = pendingCancels.find((r) => r.id === requestId)
            if (!req) return
            await decideCancelRequest(user!, requestId, req.heat_id, approve, note)
            showSaved()
            void refreshData()
          }}
          onDecideCorrection={async (requestId, approve) => {
            const req = pendingCorrections.find((r) => r.id === requestId)
            if (!req) return
            await decideHeatNoCorrection(user!, requestId, req.heat_id, req.requested_heat_no, approve)
            showSaved()
            void refreshData()
          }}
        />
      )}

      <div className={isPower ? 'space-y-6 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0' : 'space-y-6'}>
        <div className="space-y-4">
          {canStartAndCharge &&
            (activeHeats.length === 0 || showStartForm ? (
              <StartHeatForm
                key={startFurnace}
                initialFurnace={startFurnace}
                furnaces={furnaces}
                batchPlans={batchPlans}
                gradeCodes={gradeCodes}
                busyFurnaces={busyFurnaces}
                suggestHeatNo={suggestHeatNo}
                onStart={async (values) => {
                  const result = await startHeat(user!, values, heats)
                  if (result.error) return { error: result.error }
                  setHeats((prev) => [result.heat, ...prev])
                  setSelectedHeat(result.heat)
                  setShowStartForm(false)
                  setTab('charge')
                  await flushSyncState()
                  showSaved()
                  return {}
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setShowStartForm(true)}
                className="min-h-12 w-full rounded-2xl border border-dashed border-slate-600 text-sm font-semibold text-slate-300"
              >
                + {t('Start another heat', 'एक और हीट शुरू करें')}
              </button>
            ))}

          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              {showHeatPicker ? (
                <BilingualText as="h2" en="Heats" hi="हीट्स" className="text-lg font-semibold" />
              ) : (
                <p className="text-sm text-slate-400">{t('Active heat', 'सक्रिय हीट')}</p>
              )}
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className="min-h-10 rounded-xl border border-slate-600 px-3 text-sm font-semibold text-slate-300 hover:bg-slate-800"
              >
                {showHistory ? t('Show active heats', 'सक्रिय हीट दिखाएँ') : t('View history', 'इतिहास देखें')}
              </button>
            </div>
            {showHeatPicker && (
              <HeatList
                heats={listHeats}
                selectedId={selectedHeat?.id ?? null}
                onSelect={setSelectedHeat}
                emptyLabelEn={showHistory ? 'No closed or cancelled heats' : 'No active heats'}
                emptyLabelHi={showHistory ? 'कोई बंद या रद्द हीट नहीं' : 'कोई सक्रिय हीट नहीं'}
              />
            )}
          </div>
        </div>

        {selectedHeat ? (
          <div id="heat-detail" className="min-w-0 scroll-mt-24 space-y-4">
            <HeatDetailHeader
              heat={selectedHeat}
              action={
                <DownloadHeatSheetButton
                  heat={selectedHeat}
                  chargeLines={chargeLines}
                  cycleEntries={cycleEntries}
                  tempReadings={tempReadings}
                />
              }
            />

            <HeatNoChangeCard
              key={selectedHeat.id}
              heat={selectedHeat}
              canChange={
                role === 'admin_owner' ||
                (role === 'plant_head' && selectedHeat.status !== 'Cancelled') ||
                (canStartAndCharge && selectedHeat.status !== 'Closed' && selectedHeat.status !== 'Cancelled')
              }
              canAcknowledge={canAckHeatNo}
              currentUserId={user!.id}
              unchecked={heatNoChanges.filter(
                (c) => c.heat_id === selectedHeat.id || c.heat_id === selectedHeat._localId,
              )}
              onChange={async (newNo, reason) => {
                const result = await changeHeatNo(user!, selectedHeat, newNo, reason)
                if (result.heatNo) {
                  patchSelected({ ...selectedHeat, heat_no: result.heatNo })
                  await flushSyncState()
                  showSaved()
                  void refreshData()
                }
                return result
              }}
              getPrefix={() => heatNoPrefixFor(selectedHeat).catch(() => null)}
              onAcknowledge={async (id) => {
                acknowledgeHeatNoChange(user!, id)
                setHeatNoChanges((prev) => prev.filter((c) => c.id !== id))
                await flushSyncState()
                showSaved()
              }}
            />

            {/* Cycle done: point straight to where the weights are entered. */}
            {(selectedHeat.status === 'Awaiting Weighment' ||
              (cycleEntries.some((e) => e.stage === 'cleaning' && e.finish_ts) && isActiveHeat(selectedHeat.status))) && (
              <button
                type="button"
                onClick={() => goTo('output', { heatId: selectedHeat.id })}
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border-2 border-yellow-400 bg-yellow-950/30 px-4 py-3 text-left"
              >
                <span>
                  <span className="block text-lg font-bold text-slate-100">
                    ⚖️ {selectedHeat.status === 'Output Entered'
                      ? t('Weights entered — waiting for verification', 'वज़न दर्ज — सत्यापन प्रतीक्षित')
                      : t('Cycle complete — enter weights', 'साइकिल पूरी — वज़न दर्ज करें')}
                  </span>
                  <span className="block text-sm text-slate-300">
                    {t('Furnace is free for the next heat.', 'फर्नेस अगली हीट के लिए खाली है।')}
                  </span>
                </span>
                <span className="shrink-0 text-base font-bold text-slate-100">{t('Open', 'खोलें')} →</span>
              </button>
            )}

            {canViewCycle && (
              <HeatQuickBar
                heat={selectedHeat}
                totalKg={totalKg}
                temps={tempReadings}
                canEnter={canStartAndCharge && activeSelected}
                fuelPrompt={fuelPrompt}
                onFuelPromptHandled={() => setFuelPrompt(false)}
                onSaveTemp={async (checkpoint, value) => {
                  const reading = await addTempReading(user!, {
                    checkpoint,
                    value,
                    spec_min: null,
                    spec_max: null,
                    heat_id: selectedHeat.id,
                  })
                  setTempReadings((prev) => [reading, ...prev])
                  await flushSyncState()
                  showSaved()
                }}
                onSaveFuel={async (fuel) => {
                  patchSelected(recordHeatFuel(user!, selectedHeat, fuel))
                  await flushSyncState()
                  showSaved()
                }}
              />
            )}

            <SpectroStrip
              reports={spectroReports}
              due={spectroDueState(selectedHeat, cycleEntries, spectroReports)}
              onRecord={canStartAndCharge && activeSelected ? (type) => setSpectroSheet(type) : undefined}
            />

            <div className={`grid grid-cols-2 gap-1 rounded-2xl bg-slate-900/60 p-1 ${isPower ? 'lg:hidden' : ''}`}>
              {(['charge', 'cycle'] as const).map((which) => (
                <button
                  key={which}
                  type="button"
                  onClick={() => setTab(which)}
                  className={`min-h-11 rounded-xl text-base font-extrabold ${
                    tab === which ? 'bg-emerald-500 text-on-accent' : 'text-slate-300'
                  }`}
                >
                  {which === 'charge' ? t('Charge', 'चार्ज') : t('Cycle', 'साइकिल')}
                </button>
              ))}
            </div>

            <div className={isPower ? 'lg:grid lg:grid-cols-2 lg:items-start lg:gap-6' : ''}>
              <section className={panelClass('charge')}>
                <BilingualText as="h2" en="Charging" hi="चार्जिंग" className={`text-xl font-bold ${isPower ? 'hidden lg:block' : 'hidden'}`} />
                <ChargePanel
                  lines={chargeLines}
                  plan={linkedPlan}
                  materials={materials}
                  usage={usage}
                  canAdd={canStartAndCharge && heatRunning}
                  canCorrect={(canStartAndCharge && heatRunning) || isPower}
                  meltingStarted={meltingStarted}
                  onAdd={async (materialCode, netKg, midHeat, details) => {
                    const line = await addChargeLine(user!, {
                      heat_id: selectedHeat.id,
                      material_code: materialCode,
                      net_kg: netKg,
                      is_mid_heat_addition: midHeat,
                      ...details,
                    })
                    setChargeLines((prev) => [line, ...prev])
                    if (selectedHeat.status === 'Planned') patchSelected({ ...selectedHeat, status: 'Charging' })
                    await flushSyncState()
                    showSaved()
                  }}
                  onUpdate={async (line, patch) => {
                    const updated = updateChargeLine(user!, line, patch)
                    setChargeLines((prev) => prev.map((l) => (l.id === line.id ? updated : l)))
                    await flushSyncState()
                    showSaved()
                  }}
                  onDelete={async (line) => {
                    deleteChargeLine(line)
                    setChargeLines((prev) => prev.filter((l) => l.id !== line.id))
                    await flushSyncState()
                    showSaved()
                  }}
                />
              </section>

              {canViewCycle && (
                <section className={panelClass('cycle')}>
                  <CycleStageGrid
                    entries={cycleEntries}
                    stageTimeStandards={cycleStageTimeStandards}
                    disabled={!canStartAndCharge || !activeSelected}
                    readOnly={!canStartAndCharge}
                    onStart={async (stage) => {
                      // Never record a stage twice while it is already running: check the screen and
                      // this phone's saved copy (the screen can briefly lag behind after a refresh).
                      const isOpen = (e: CycleLogEntry) => e.stage === stage && !e.finish_ts
                      if (cycleEntries.some(isOpen) || loadLocalCycleLog(selectedHeat.id).some(isOpen)) return
                      // Casting without a Final Spectro report: remind (never block).
                      if (stage === 'casting' && canStartAndCharge && !spectroReports.some((r) => r.report_type === 'final')) {
                        const choice = await new Promise<FinalReminderChoice>((resolve) => setFinalAsk(() => resolve))
                        setFinalAsk(null)
                        if (choice === 'cancel') return
                        if (choice === 'record') {
                          setSpectroSheet('final')
                          return
                        }
                      }
                      // Another stage still running? Warn (never block): finish it first, start anyway, or go back.
                      const running = runningStages(cycleEntries).filter((e) => e.stage !== stage)
                      if (running.length > 0) {
                        const choice = await new Promise<StageStartChoice>((resolve) => setStartAsk({ stage, running, resolve }))
                        setStartAsk(null)
                        if (choice === 'cancel') return
                        if (choice === 'finish_then_start') {
                          for (const e of running) await finishEntry(e)
                        }
                      }
                      const entry = await startCycleStage(user!, selectedHeat.id, stage)
                      const nextStatus = heatStatusForCycleStage(stage)
                      setCycleEntries((prev) => [...prev, entry])
                      if (shouldAdvanceHeatStatus(selectedHeat.status, nextStatus)) {
                        patchSelected({ ...selectedHeat, status: nextStatus })
                      }
                      await flushSyncState()
                      showSaved()
                    }}
                    onFinish={finishEntry}
                  />
                  <TempReadingsList readings={tempReadings} />
                </section>
              )}
            </div>

            {(cycleEntries.some((e) => e.stage === 'casting') ||
              ['Casting', 'Awaiting Weighment', 'Output Entered', 'Closed'].includes(selectedHeat.status) ||
              castingRows.length > 0) && (
              <CastingWeightsCard
                rows={castingRows}
                canEdit={canStartAndCharge && ['Planned', 'Charging', 'Melting', 'Casting', 'Awaiting Weighment'].includes(selectedHeat.status)}
                onAdd={async (kind, grossKg, tareKg) => {
                  const row = addCastingWeighment(user!, selectedHeat.id, kind, grossKg, tareKg)
                  setCastingRows((prev) => [...prev, row])
                  showSaved()
                  const heatId = selectedHeat.id
                  await syncCastingQueue()
                  setCastingRows(loadLocalCastingWeighments(heatId, getHeatIdAliases(heatId)))
                }}
                onRemove={async (row) => {
                  removeCastingWeighment(user!, row)
                  setCastingRows((prev) => prev.filter((r) => r.id !== row.id))
                  await syncCastingQueue()
                }}
              />
            )}

            <OperatorsCard
              heat={selectedHeat}
              canEdit={canStartAndCharge && activeSelected}
              remind={cycleEntries.some((e) => e.stage === 'cleaning' && e.finish_ts)}
              onSave={async (count) => {
                patchSelected(recordOperatorCount(user!, selectedHeat, count))
                await flushSyncState()
                showSaved()
              }}
            />

            <MakerCheckerForms
              heat={selectedHeat}
              canRequestCancel={canRequestCancel}
              canRequestCorrection={canRequestCorrection}
              canDecide={canDecide}
              pendingCancels={pendingCancels.filter((r) => r.heat_id === selectedHeat.id)}
              pendingCorrections={pendingCorrections.filter((r) => r.heat_id === selectedHeat.id)}
              onCancelRequest={async (reason) => {
                await submitCancelRequest(user!, selectedHeat.id, reason)
                showSaved()
                void refreshData()
              }}
              onCorrectionRequest={async (requestedHeatNo, reason) => {
                await submitHeatNoCorrection(user!, selectedHeat.id, selectedHeat.heat_no, requestedHeatNo, reason)
                showSaved()
                void refreshData()
              }}
              onDecideCancel={async (requestId, approve, note) => {
                await decideCancelRequest(user!, requestId, selectedHeat.id, approve, note)
                showSaved()
                void refreshData()
              }}
              onDecideCorrection={async (requestId, approve) => {
                const req = pendingCorrections.find((r) => r.id === requestId)
                if (!req) return
                await decideHeatNoCorrection(user!, requestId, req.heat_id, req.requested_heat_no, approve)
                showSaved()
                void refreshData()
              }}
            />
          </div>
        ) : (
          isPower && (
            <p className="hidden rounded-2xl border border-dashed border-slate-600 p-8 text-center text-slate-400 lg:block">
              {t('Pick a heat on the left to see its charging and cycle log.', 'चार्जिंग व साइकिल लॉग देखने के लिए बाईं ओर हीट चुनें।')}
            </p>
          )
        )}
      </div>

      {finalAsk && <FinalSampleReminder onChoose={(c) => finalAsk(c)} />}

      {spectroSheet && selectedHeat && (
        <SpectroEntrySheet
          heatNo={selectedHeat.heat_no}
          gradeCode={selectedHeat.grade_code}
          gradeSpecs={gradeSpecs}
          defaultType={spectroSheet}
          onClose={() => setSpectroSheet(null)}
          onSave={async ({ report_type, composition }) => {
            const saved = await saveSpectroReport(user!, {
              heat_id: selectedHeat.id,
              report_type,
              composition,
              sample_time: new Date().toISOString(),
              correction_suggested: null,
            })
            setSpectroReports((prev) => [saved, ...prev])
            setSpectroSheet(null)
            showSaved()
          }}
        />
      )}

      {startAsk && (
        <StageStartWarning stage={startAsk.stage} running={startAsk.running} onChoose={(c) => startAsk.resolve(c)} />
      )}

      <SavedConfirmation visible={savedVisible} />
    </div>
  )
}
