import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchCastingWeighments, loadLocalCastingWeighments, totalsOf, type CastingWeighment } from '../lib/castingService'
import { getHeatIdAliases } from '../lib/heatOfflineStore'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { scrollToId, useNavigation } from '../context/NavigationContext'
import { BilingualText } from '../components/ui/BilingualText'
import { SavedConfirmation } from '../components/ui/SavedConfirmation'
import { HeatClosedBanner } from '../components/heat/HeatClosedBanner'
import { OutputEditNotice } from '../components/heat/OutputEditNotice'
import { HeatDetailHeader } from '../components/heat/HeatDetailHeader'
import { HeatList } from '../components/heat/HeatList'
import { OutputEntryForm } from '../components/heat/OutputEntryForm'
import { RecoveryBreakdownCard } from '../components/heat/RecoveryBreakdownCard'
import { VerifyOutputPanel } from '../components/heat/VerifyOutputPanel'
import { YieldExceptionsPanel } from '../components/heat/YieldExceptionsPanel'
import { floorWorkerPageClass } from '../lib/pageLayout'
import { computeChargedNetKg } from '../lib/outputCalc'
import { fetchChargeLines, fetchHeats, loadLocalHeats, syncHeatQueue } from '../lib/heatService'
import {
  acknowledgeOutputEdit,
  acknowledgeYieldFlag,
  correctHeatOutput,
  fetchHeatOutput,
  fetchOpenYieldFlags,
  fetchYieldStandards,
  getOutputPendingCount,
  saveHeatOutput,
  syncOutputQueue,
  verifyAndCloseHeatOutput,
} from '../lib/outputService'
import type { ChargeLine, Heat } from '../types/heat'
import { isActiveHeat } from '../types/heat'
import type { HeatOutput, HeatOutputFlag, MaterialYieldStandardRow } from '../types/output'

export function OutputPage() {
  const { t } = useLanguage()
  const { target: navTarget, clearTarget: clearNavTarget } = useNavigation()
  const { user } = useAuth()
  const role = user!.role

  const [heats, setHeats] = useState<Heat[]>(() => loadLocalHeats())
  const [castingRows, setCastingRows] = useState<CastingWeighment[]>([])
  const [selectedHeat, setSelectedHeat] = useState<Heat | null>(null)
  const [chargeLines, setChargeLines] = useState<ChargeLine[]>([])
  const [heatOutput, setHeatOutput] = useState<HeatOutput | null>(null)
  const [yieldStandards, setYieldStandards] = useState<MaterialYieldStandardRow[]>([])
  const [openFlags, setOpenFlags] = useState<HeatOutputFlag[]>([])
  const [loading, setLoading] = useState(true)

  // Opened from a dashboard item: select that heat.
  useEffect(() => {
    if (loading || !navTarget) return
    const heat = navTarget.heatId ? heats.find((h) => h.id === navTarget.heatId) : undefined
    if (heat) {
      setSelectedHeat(heat)
      scrollToId('output-detail')
    }
    clearNavTarget()
  }, [loading, navTarget, heats, clearNavTarget])
  const [savedVisible, setSavedVisible] = useState(false)
  const [pendingUploads, setPendingUploads] = useState(getOutputPendingCount())

  const canViewScreen = role === 'supervisor' || role === 'qa' || role === 'plant_head' || role === 'admin_owner'
  const canEnterOutput = role === 'supervisor'
  const canVerify = role === 'qa' || role === 'plant_head'
  // Yield-standard flags are visible only to Plant Head / Owner, never Supervisor or QA —
  // even on the Plant Head's own verification screen. 03f §4 / 03b.
  const canSeeYieldFlags = role === 'plant_head' || role === 'admin_owner'
  const showPendingIndicator = role === 'plant_head' || role === 'admin_owner'

  const chargedNetKg = useMemo(() => computeChargedNetKg(chargeLines), [chargeLines])
  const castingTotals = useMemo(() => totalsOf(castingRows), [castingRows])

  function showSaved() {
    setSavedVisible(true)
    window.setTimeout(() => setSavedVisible(false), 2200)
  }

  const refreshData = useCallback(async () => {
    try {
      if (navigator.onLine) {
        await Promise.all([syncHeatQueue(), syncOutputQueue()])
      }
      const nextHeats = navigator.onLine ? await fetchHeats() : loadLocalHeats()
      setHeats(nextHeats)

      // Needed by whichever role verifies (QA or Plant Head) to compute yield flags at
      // verification time — the live preview UI itself stays Plant-Head-only (canSeeYieldFlags).
      if (canVerify && navigator.onLine) {
        setYieldStandards(await fetchYieldStandards().catch(() => []))
      }
      if (canSeeYieldFlags && navigator.onLine) {
        setOpenFlags(await fetchOpenYieldFlags().catch(() => []))
      }
      setPendingUploads(getOutputPendingCount())
    } catch {
      setHeats(loadLocalHeats())
      setPendingUploads(getOutputPendingCount())
    } finally {
      setLoading(false)
    }
  }, [canVerify, canSeeYieldFlags])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  // Without this, an output entry, verification, or flag queued while offline only gets a
  // chance to sync on the next full remount of this page — it can sit invisibly stuck in local
  // storage indefinitely otherwise.
  useEffect(() => {
    function handleOnline() {
      void refreshData()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [refreshData])

  useEffect(() => {
    async function loadHeatDetail() {
      if (!selectedHeat) {
        setChargeLines([])
        setHeatOutput(null)
        return
      }
      setCastingRows(loadLocalCastingWeighments(selectedHeat.id, getHeatIdAliases(selectedHeat.id)))
      const [lines, output, casting] = await Promise.all([
        navigator.onLine ? fetchChargeLines(selectedHeat.id).catch(() => []) : Promise.resolve([]),
        fetchHeatOutput(selectedHeat.id).catch(() => null),
        navigator.onLine ? fetchCastingWeighments(selectedHeat.id).catch(() => null) : Promise.resolve(null),
      ])
      setChargeLines(lines)
      setHeatOutput(output)
      if (casting) setCastingRows(casting)
    }
    void loadHeatDetail()
  }, [selectedHeat])

  if (!canViewScreen) return null

  return (
    <div className={floorWorkerPageClass(role)}>
      <BilingualText as="h1" en="Heat Output & Close" hi="हीट आउटपुट व समापन" className="text-3xl font-bold" />

      {showPendingIndicator && pendingUploads > 0 && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">
          {t(`${pendingUploads} entries pending upload`, `${pendingUploads} प्रविष्टियाँ अपलोड बाकी`)}
        </p>
      )}

      {loading && <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {canSeeYieldFlags && (
        <YieldExceptionsPanel
          flags={openFlags}
          heats={heats}
          onAcknowledge={async (flag, note) => {
            await acknowledgeYieldFlag(user!, flag, note)
            setOpenFlags((prev) => prev.filter((f) => f.id !== flag.id))
            showSaved()
            // Count after the background upload finishes, not while it is still running.
            setPendingUploads(navigator.onLine ? await syncOutputQueue() : getOutputPendingCount())
          }}
        />
      )}

      <div>
        <BilingualText as="h2" en="Heats" hi="हीट्स" className="mb-3 text-lg font-semibold" />
        <HeatList
          heats={heats.filter((h) => isActiveHeat(h.status) || h.status === 'Closed')}
          selectedId={selectedHeat?.id ?? null}
          onSelect={setSelectedHeat}
        />
      </div>

      {selectedHeat && (
        <>
          <div id="output-detail" className="scroll-mt-24" />
          <HeatDetailHeader heat={selectedHeat} />

          {heatOutput && (role === 'plant_head' || role === 'admin_owner') && (
            <OutputEditNotice
              output={heatOutput}
              isOwner={role === 'admin_owner'}
              onAcknowledge={async () => {
                setHeatOutput(await acknowledgeOutputEdit(user!, heatOutput))
                showSaved()
              }}
            />
          )}

          {selectedHeat.status === 'Closed' && heatOutput ? (
            <HeatClosedBanner heat={selectedHeat} output={heatOutput} />
          ) : heatOutput ? (
            <>
              <RecoveryBreakdownCard output={heatOutput} />

              {canVerify ? (
                <VerifyOutputPanel
                  output={heatOutput}
                  chargeLines={chargeLines}
                  yieldStandards={yieldStandards}
                  showFlagPreview={canSeeYieldFlags}
                  canCorrect={role === 'plant_head'}
                  chargedNetKg={chargedNetKg}
                  onCorrect={async (values, note) => {
                    setHeatOutput(await correctHeatOutput(heatOutput, values, chargedNetKg, note))
                    showSaved()
                  }}
                  onVerify={async () => {
                    const { output } = await verifyAndCloseHeatOutput(user!, selectedHeat, heatOutput, chargeLines, yieldStandards)
                    setHeatOutput(output)
                    setHeats((prev) => prev.map((h) => (h.id === selectedHeat.id ? { ...h, status: 'Closed' } : h)))
                    setSelectedHeat((prev) => (prev ? { ...prev, status: 'Closed' } : prev))
                    showSaved()
                    // Count after the background upload finishes, not while it is still running.
                    setPendingUploads(navigator.onLine ? await syncOutputQueue() : getOutputPendingCount())
                    void refreshData()
                  }}
                />
              ) : (
                <p className="rounded-2xl border border-dashed border-slate-600 p-4 text-center text-slate-400">
                  {t(
                    'Awaiting Quality Control or Plant Manager verification before this heat closes.',
                    'हीट बंद होने से पहले Quality Control या प्लांट मैनेजर के सत्यापन की प्रतीक्षा है।',
                  )}
                </p>
              )}
            </>
          ) : canEnterOutput && isActiveHeat(selectedHeat.status) ? (
            <OutputEntryForm
              key={`${selectedHeat.id}-${castingTotals.batches}-${castingTotals.ingot}`}
              chargedNetKg={chargedNetKg}
              prefill={{ ingot_kg: castingTotals.ingot, rejection_kg: castingTotals.reject, batches: castingTotals.batches }}
              onSubmit={async (values, reason) => {
                const output = await saveHeatOutput(
                  user!,
                  selectedHeat,
                  values,
                  chargedNetKg,
                  castingTotals.batches > 0 ? null : reason,
                )
                setHeatOutput(output)
                setHeats((prev) => prev.map((h) => (h.id === selectedHeat.id ? { ...h, status: 'Output Entered' } : h)))
                setSelectedHeat((prev) => (prev ? { ...prev, status: 'Output Entered' } : prev))
                showSaved()
                // Count after the background upload finishes, not while it is still running.
                setPendingUploads(navigator.onLine ? await syncOutputQueue() : getOutputPendingCount())
              }}
            />
          ) : (
            <p className="rounded-2xl border border-dashed border-slate-600 p-4 text-center text-slate-400">
              {t('Output not yet entered by Production Supervisor.', 'प्रोडक्शन सुपरवाइज़र द्वारा अभी आउटपुट दर्ज नहीं किया गया है।')}
            </p>
          )}
        </>
      )}

      <SavedConfirmation visible={savedVisible} />
    </div>
  )
}
