import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { scrollToId, useNavigation } from '../context/NavigationContext'
import { HeatList } from '../components/heat/HeatList'
import { ChargeLineContext, SpectroReportForm } from '../components/spectro/SpectroReportForm'
import { CorrectionSuggestionPanel } from '../components/spectro/CorrectionSuggestionPanel'
import { SpectroReportDetail, SpectroReportList } from '../components/spectro/SpectroReportList'
import { SavedConfirmation } from '../components/ui/SavedConfirmation'
import { BilingualText } from '../components/ui/BilingualText'
import { computeCorrectionSuggestion, isCompositionOutOfSpec, totalChargedKg } from '../lib/spectroCalc'
import {
  fetchChargeLines,
  fetchGradeSpecs,
  fetchHeatsForSpectro,
  fetchMaterialStdComposition,
  fetchActiveMaterials,
  fetchSpectroReports,
  getSpectroPendingCount,
  loadLocalSpectroReports,
  saveSpectroReport,
  syncSpectroQueue,
  updateReportCorrection,
} from '../lib/spectroService'
import { floorWorkerPageClass } from '../lib/pageLayout'
import type { GradeSpecRow, MaterialStdRow } from '../types/batchPlan'
import type { ChargeLine, Heat } from '../types/heat'
import type { CorrectionSuggestion, SpectroCompositionEntry, SpectroReport } from '../types/spectro'
import { isActiveHeat } from '../types/heat'
import type { CycleLogEntry } from '../types/heat'
import { fetchCycleLog } from '../lib/heatService'
import { SPECTRO_DUE_LABEL, TONE_CLASS, spectroDueState, type SpectroDueState } from '../lib/spectroDue'

export function SpectroPage() {
  const { t } = useLanguage()
  const { target: navTarget, clearTarget: clearNavTarget } = useNavigation()
  const { user } = useAuth()
  const role = user!.role

  const canEnter = role === 'qa'
  const canView = role === 'supervisor' || role === 'qa' || role === 'plant_head' || role === 'admin_owner'
  const showPendingIndicator = role === 'plant_head' || role === 'admin_owner'

  const [heats, setHeats] = useState<Heat[]>([])
  const [selectedHeat, setSelectedHeat] = useState<Heat | null>(null)
  const [chargeLines, setChargeLines] = useState<ChargeLine[]>([])
  const [gradeSpecs, setGradeSpecs] = useState<GradeSpecRow[]>([])
  const [materialStd, setMaterialStd] = useState<MaterialStdRow[]>([])
  const [activeMaterialCodes, setActiveMaterialCodes] = useState<Set<string>>(new Set())
  const [reports, setReports] = useState<SpectroReport[]>([])
  const [selectedReport, setSelectedReport] = useState<SpectroReport | null>(null)
  const [liveComposition, setLiveComposition] = useState<SpectroCompositionEntry[]>([])
  const [pendingCorrection, setPendingCorrection] = useState<CorrectionSuggestion[] | null>(null)
  const [savedVisible, setSavedVisible] = useState(false)
  const [loading, setLoading] = useState(true)

  // Opened from a dashboard item: select that heat.
  useEffect(() => {
    if (loading || !navTarget) return
    const heat = navTarget.heatId ? heats.find((h) => h.id === navTarget.heatId) : undefined
    if (heat) {
      setSelectedHeat(heat)
      scrollToId('spectro-detail')
    }
    clearNavTarget()
  }, [loading, navTarget, heats, clearNavTarget])
  const [computingDraft, setComputingDraft] = useState(false)
  const [computingReportId, setComputingReportId] = useState<string | null>(null)
  const [pendingUploads, setPendingUploads] = useState(getSpectroPendingCount())
  // Sample status per heat (process due after melting, final due before casting).
  const [dueByHeat, setDueByHeat] = useState<Map<string, SpectroDueState>>(new Map())

  const meltKg = useMemo(() => totalChargedKg(chargeLines), [chargeLines])

  const refreshData = useCallback(async () => {
    try {
      if (navigator.onLine) await syncSpectroQueue()
      const [nextHeats, nextSpecs, nextMaterialStd, nextMaterials] = await Promise.all([
        fetchHeatsForSpectro(),
        fetchGradeSpecs().catch(() => [] as GradeSpecRow[]),
        fetchMaterialStdComposition().catch(() => [] as MaterialStdRow[]),
        fetchActiveMaterials().catch(() => []),
      ])
      const active = nextHeats.filter((h) => isActiveHeat(h.status))
      setHeats(active)
      if (navigator.onLine) {
        const [allCycle, allReports] = await Promise.all([
          fetchCycleLog().catch(() => [] as CycleLogEntry[]),
          fetchSpectroReports().catch(() => [] as SpectroReport[]),
        ])
        setDueByHeat(
          new Map(
            active.map((h) => [
              h.id,
              spectroDueState(h, allCycle.filter((e) => e.heat_id === h.id), allReports.filter((r) => r.heat_id === h.id)),
            ]),
          ),
        )
      }
      setGradeSpecs(nextSpecs)
      setMaterialStd(nextMaterialStd)
      setActiveMaterialCodes(new Set(nextMaterials.map((m) => m.code)))
      setPendingUploads(getSpectroPendingCount())
    } catch {
      setHeats([])
      setPendingUploads(getSpectroPendingCount())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  // Without this, a report queued while offline only gets a chance to sync on the next full
  // remount of this page — it can sit invisibly stuck in local storage indefinitely otherwise.
  useEffect(() => {
    function handleOnline() {
      void refreshData()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [refreshData])

  useEffect(() => {
    async function loadHeatData() {
      if (!selectedHeat) {
        setChargeLines([])
        setReports([])
        setSelectedReport(null)
        setPendingCorrection(null)
        return
      }
      const [lines, heatReports] = await Promise.all([
        fetchChargeLines(selectedHeat.id).catch(() => []),
        navigator.onLine
          ? fetchSpectroReports(selectedHeat.id).catch(() => [])
          : Promise.resolve(loadLocalSpectroReports().filter((r) => r.heat_id === selectedHeat.id)),
      ])
      setChargeLines(lines)
      setReports(heatReports)
      setSelectedReport(null)
      setPendingCorrection(null)
    }
    void loadHeatData()
  }, [selectedHeat])

  function showSaved() {
    setSavedVisible(true)
    window.setTimeout(() => setSavedVisible(false), 2200)
  }

  const draftOutOfSpec = liveComposition.some((e) => isCompositionOutOfSpec(e))

  async function computeCorrectionForReport(report: SpectroReport) {
    setComputingReportId(report.id)
    try {
      const suggestions = computeCorrectionSuggestion(
        report.composition,
        chargeLines,
        materialStd,
        activeMaterialCodes,
      )
      const updated = await updateReportCorrection(report, suggestions)
      setReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      setSelectedReport(updated)
      showSaved()
    } finally {
      setComputingReportId(null)
    }
  }

  const handleCompositionChange = useCallback((composition: SpectroCompositionEntry[]) => {
    setLiveComposition(composition)
    setPendingCorrection(null)
  }, [])

  if (!canView) return null

  return (
    <div className={floorWorkerPageClass(role)}>
      <BilingualText as="h1" en="Spectro" hi="स्पेक्ट्रो" className="text-3xl font-bold" />

      {showPendingIndicator && pendingUploads > 0 && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">
          {t(`${pendingUploads} entries pending upload`, `${pendingUploads} प्रविष्टियाँ अपलोड बाकी`)}
        </p>
      )}

      {loading && <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      <div>
        <BilingualText as="h2" en="Select Heat" hi="हीट चुनें" className="mb-3 text-lg font-semibold" />
        <HeatList
          heats={heats}
          selectedId={selectedHeat?.id ?? null}
          onSelect={setSelectedHeat}
          renderExtra={(heat) => {
            const state = dueByHeat.get(heat.id)
            if (!state || state === 'not_yet') return null
            const label = SPECTRO_DUE_LABEL[state]
            return (
              <span className={`mt-2 block rounded-lg border px-3 py-1.5 text-sm font-semibold ${TONE_CLASS[label.tone]}`}>
                {state === 'done' ? '✓ ' : '● '}
                {t(label.en, label.hi)}
              </span>
            )
          }}
        />
      </div>

      {selectedHeat && (
        <>
          <section id="spectro-detail" className="scroll-mt-24 rounded-2xl border border-slate-700 bg-slate-800/60 p-5">
            <p className="text-2xl font-bold text-emerald-400">{selectedHeat.heat_no}</p>
            <p className="text-sm text-slate-400">
              {selectedHeat.grade_code} · {selectedHeat.status}
            </p>
          </section>

          <ChargeLineContext lines={chargeLines} />

          {canEnter && (
            <>
              <SpectroReportForm
                gradeCode={selectedHeat.grade_code}
                gradeSpecs={gradeSpecs}
                defaultReportType={dueByHeat.get(selectedHeat.id) === 'process_due' ? 'process' : dueByHeat.get(selectedHeat.id) === 'final_due' || dueByHeat.get(selectedHeat.id) === 'final_missed' ? 'final' : undefined}
                onCompositionChange={handleCompositionChange}
                onSubmit={async (values) => {
                  const saved = await saveSpectroReport(user!, {
                    ...values,
                    heat_id: selectedHeat.id,
                    correction_suggested: pendingCorrection,
                  })
                  setReports((prev) => [saved, ...prev])
                  // Saving a report moves the heat's sample status on (e.g. process → final due).
                  setDueByHeat((prev) => {
                    const next = new Map(prev)
                    if (values.report_type === 'final') next.set(selectedHeat.id, 'done')
                    else if (prev.get(selectedHeat.id) === 'process_due') next.set(selectedHeat.id, 'final_due')
                    return next
                  })
                  setPendingCorrection(null)
                  setPendingUploads(getSpectroPendingCount())
                  showSaved()
                }}
              />

              <CorrectionSuggestionPanel
                suggestions={pendingCorrection}
                meltKg={meltKg}
                loading={computingDraft}
                disabled={!draftOutOfSpec}
                compositionOutOfSpec={draftOutOfSpec}
                contextNote={t(
                  'Applies to the new report form above (not saved reports)',
                  'ऊपर के नए रिपोर्ट फॉर्म पर लागू (सहेजी रिपोर्ट नहीं)',
                )}
                onRequest={() => {
                  setComputingDraft(true)
                  const suggestions = computeCorrectionSuggestion(
                    liveComposition,
                    chargeLines,
                    materialStd,
                    activeMaterialCodes,
                  )
                  setPendingCorrection(suggestions)
                  setComputingDraft(false)
                }}
              />
            </>
          )}

          <div>
            <BilingualText as="h2" en="Reports" hi="रिपोर्ट" className="mb-3 text-lg font-semibold" />
            <SpectroReportList
              reports={reports}
              selectedId={selectedReport?.id ?? null}
              onSelect={setSelectedReport}
            />
          </div>

          <SpectroReportDetail
            report={selectedReport}
            canComputeCorrection={canEnter}
            meltKg={meltKg}
            computingCorrection={selectedReport != null && computingReportId === selectedReport.id}
            onComputeCorrection={computeCorrectionForReport}
          />
        </>
      )}

      <SavedConfirmation visible={savedVisible} />
    </div>
  )
}
