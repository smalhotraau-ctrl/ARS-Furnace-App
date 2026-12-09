import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { BatchPlanDetail } from '../components/batch/BatchPlanDetail'
import { BatchPlanForm } from '../components/batch/BatchPlanForm'
import { BatchPlanList } from '../components/batch/BatchPlanList'
import { OwnerReviewForm } from '../components/batch/OwnerReviewForm'
import { SavedConfirmation } from '../components/ui/SavedConfirmation'
import { BilingualText } from '../components/ui/BilingualText'
import { useLanguage } from '../context/LanguageContext'
import { scrollToId, useNavigation } from '../context/NavigationContext'
import {
  acknowledgeBatchPlan,
  fetchActiveMaterials,
  fetchBatchPlans,
  fetchGradeCodes,
  fetchGradeSpecs,
  fetchMaterialStdComposition,
  getBatchPendingCount,
  loadLocalBatchPlans,
  saveBatchPlan,
  syncBatchPendingActions,
  updateBatchPlan,
} from '../lib/batchPlanService'
import { fetchAllProcessCostStandards } from '../lib/masterAdminService'
import { fetchRateMaster } from '../lib/costingService'
import { fetchYieldStandards } from '../lib/outputService'
import type { BatchPlan, GradeSpecRow, MaterialOption, MaterialStdRow } from '../types/batchPlan'
import type { ProcessCostStandardRow, RateMasterRow } from '../types/costing'
import type { MaterialYieldStandardRow } from '../types/output'

export function BatchPlanPage() {
  const { t } = useLanguage()
  const { target: navTarget, clearTarget: clearNavTarget } = useNavigation()
  const { user } = useAuth()
  const role = user!.role

  const [plans, setPlans] = useState<BatchPlan[]>(() => loadLocalBatchPlans())
  const [selectedPlan, setSelectedPlan] = useState<BatchPlan | null>(null)
  const [gradeCodes, setGradeCodes] = useState<string[]>([])
  const [materials, setMaterials] = useState<MaterialOption[]>([])
  const [materialStd, setMaterialStd] = useState<MaterialStdRow[]>([])
  const [gradeSpecs, setGradeSpecs] = useState<GradeSpecRow[]>([])
  const [rates, setRates] = useState<RateMasterRow[]>([])
  const [yieldStandards, setYieldStandards] = useState<MaterialYieldStandardRow[]>([])
  const [processStandards, setProcessStandards] = useState<ProcessCostStandardRow[]>([])
  const [loading, setLoading] = useState(true)

  // Opened from a dashboard item: select that plan.
  useEffect(() => {
    if (loading || !navTarget) return
    const plan = navTarget.planId ? plans.find((p) => p.id === navTarget.planId) : undefined
    if (plan) {
      setSelectedPlan(plan)
      scrollToId('plan-detail')
    }
    clearNavTarget()
  }, [loading, navTarget, plans, clearNavTarget])
  const [savedVisible, setSavedVisible] = useState(false)
  const [pendingUploads, setPendingUploads] = useState(getBatchPendingCount())
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)

  const canCreateEdit = role === 'plant_head'
  const canOwnerReview = role === 'admin_owner'
  const showEstimates = role === 'plant_head' || role === 'admin_owner'
  const isViewOnly = role === 'supervisor' || role === 'qa' || role === 'admin_owner'
  // Plant Head is the only role that writes to this queue (create/edit), so they're the only
  // one who can actually have entries stuck pending upload — same treatment as every other
  // module's indicator (shown to Plant Head or Owner, not Owner alone).
  const showPendingIndicator = role === 'plant_head' || role === 'admin_owner'

  const refreshData = useCallback(async () => {
    try {
      if (navigator.onLine) {
        await syncBatchPendingActions()
      }
      const [nextPlans, nextGrades, nextMaterials, nextMaterialStd, nextGradeSpecs, nextRates, nextYield, nextProcess] =
        await Promise.all([
          navigator.onLine ? fetchBatchPlans() : Promise.resolve(loadLocalBatchPlans()),
          fetchGradeCodes().catch(() => [] as string[]),
          fetchActiveMaterials().catch(() => [] as MaterialOption[]),
          fetchMaterialStdComposition().catch(() => [] as MaterialStdRow[]),
          fetchGradeSpecs().catch(() => [] as GradeSpecRow[]),
          showEstimates ? fetchRateMaster().catch(() => [] as RateMasterRow[]) : Promise.resolve([] as RateMasterRow[]),
          showEstimates ? fetchYieldStandards().catch(() => [] as MaterialYieldStandardRow[]) : Promise.resolve([] as MaterialYieldStandardRow[]),
          showEstimates ? fetchAllProcessCostStandards().catch(() => [] as ProcessCostStandardRow[]) : Promise.resolve([] as ProcessCostStandardRow[]),
        ])
      setPlans(nextPlans)
      setGradeCodes(nextGrades)
      setMaterials(nextMaterials)
      setMaterialStd(nextMaterialStd)
      setGradeSpecs(nextGradeSpecs)
      setRates(nextRates)
      setYieldStandards(nextYield)
      setProcessStandards(nextProcess)
      setPendingUploads(getBatchPendingCount())
    } catch {
      setPlans(loadLocalBatchPlans())
      setPendingUploads(getBatchPendingCount())
    } finally {
      setLoading(false)
    }
  }, [showEstimates])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  useEffect(() => {
    function handleOnline() {
      void refreshData()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [refreshData])

  function showSavedToast() {
    setSavedVisible(true)
    window.setTimeout(() => setSavedVisible(false), 2200)
  }

  if (!user) return null

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl">
      <header className="space-y-2">
        <BilingualText
          as="h1"
          en="Batch Plan"
          hi="बैच योजना"
          className="text-3xl font-bold text-slate-100"
        />
        {showPendingIndicator && pendingUploads > 0 && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2 text-sm text-amber-200">
            {t(
              `${pendingUploads} entries pending upload`,
              `${pendingUploads} प्रविष्टियाँ अपलोड बाकी`,
            )}
          </p>
        )}
      </header>

      {loading && (
        <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>
      )}

      {canCreateEdit && !creating && !editing && (
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="min-h-14 w-full rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent lg:w-auto lg:px-8"
        >
          {t('New Batch Plan', 'नई बैच योजना')}
        </button>
      )}

      {canCreateEdit && creating && (
        <BatchPlanForm
          gradeCodes={gradeCodes}
          materials={materials}
          materialStd={materialStd}
          gradeSpecs={gradeSpecs}
          showEstimates={showEstimates}
          rates={rates}
          yieldStandards={yieldStandards}
          processStandards={processStandards}
          onCancel={() => setCreating(false)}
          onSubmit={async (values) => {
            const saved = await saveBatchPlan(user, values)
            setPlans((prev) => [saved, ...prev])
            setCreating(false)
            showSavedToast()
            // Count after the background upload finishes, not while it is still running.
            setPendingUploads(navigator.onLine ? await syncBatchPendingActions() : getBatchPendingCount())
          }}
        />
      )}

      {canCreateEdit && editing && selectedPlan && (
        <BatchPlanForm
          gradeCodes={gradeCodes}
          materials={materials}
          materialStd={materialStd}
          gradeSpecs={gradeSpecs}
          showEstimates={showEstimates}
          rates={rates}
          yieldStandards={yieldStandards}
          processStandards={processStandards}
          initialPlan={selectedPlan}
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            const saved = await updateBatchPlan(user, selectedPlan, values)
            setPlans((prev) => prev.map((p) => (p.id === saved.id ? saved : p)))
            setSelectedPlan(saved)
            setEditing(false)
            showSavedToast()
            // Count after the background upload finishes, not while it is still running.
            setPendingUploads(navigator.onLine ? await syncBatchPendingActions() : getBatchPendingCount())
          }}
        />
      )}

      {!creating && !editing && (
        <div className="space-y-4 lg:grid lg:grid-cols-[minmax(16rem,26rem)_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0">
          <div>
            <BilingualText
              as="h2"
              en="Batch Plans"
              hi="बैच योजनाएं"
              className="mb-3 text-lg font-semibold text-slate-100"
            />
            <BatchPlanList
              plans={plans}
              selectedId={selectedPlan?.id ?? null}
              onSelect={setSelectedPlan}
            />
            {canCreateEdit && selectedPlan && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="mt-3 min-h-12 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-base font-semibold text-emerald-300"
              >
                {t('Edit selected plan', 'चयनित योजना संपादित करें')}
              </button>
            )}
          </div>

          <div id="plan-detail" className={`scroll-mt-24 space-y-4 ${isViewOnly ? '' : 'hidden lg:block'}`}>
            <BatchPlanDetail
              plan={selectedPlan}
              materialStd={materialStd}
              gradeSpecs={gradeSpecs}
              showEstimates={showEstimates}
              rates={rates}
              yieldStandards={yieldStandards}
              processStandards={processStandards}
            />
            {canOwnerReview && (
              <OwnerReviewForm
                plan={selectedPlan}
                onSubmit={async (note) => {
                  if (!selectedPlan) return
                  const saved = await acknowledgeBatchPlan(user, selectedPlan, note)
                  setPlans((prev) => prev.map((p) => (p.id === saved.id ? saved : p)))
                  setSelectedPlan(saved)
                  showSavedToast()
                  // Count after the background upload finishes, not while it is still running.
                  setPendingUploads(navigator.onLine ? await syncBatchPendingActions() : getBatchPendingCount())
                }}
              />
            )}
          </div>
        </div>
      )}

      <SavedConfirmation visible={savedVisible} />
    </div>
  )
}
