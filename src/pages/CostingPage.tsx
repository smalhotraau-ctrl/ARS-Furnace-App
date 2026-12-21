import { readableError } from '../lib/errorMessage'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { BilingualText } from '../components/ui/BilingualText'
import { SavedConfirmation } from '../components/ui/SavedConfirmation'
import { ApprovalSettingsSection } from '../components/costing/ApprovalSettingsSection'
import { BatchCostingList } from '../components/costing/BatchCostingList'
import { BatchCostingSheet } from '../components/costing/BatchCostingSheet'
import { MaterialStandardsSection } from '../components/costing/MaterialStandardsSection'
import { CostingStandardsSection } from '../components/costing/CostingStandardsSection'
import { GradePremiumsSection } from '../components/costing/GradePremiumsSection'
import { WeighmentWindowSetting } from '../components/costing/WeighmentWindowSetting'
import { cachedWeighmentHours, fetchWeighmentHours, saveWeighmentHours } from '../lib/weighment'
import { useNavigation } from '../context/NavigationContext'
import {
  fetchAllApprovalSettings,
  fetchAllGradeSpecs,
  fetchRequiresOwnerApprovalFor,
  updateApprovalSetting,
} from '../lib/masterAdminService'
import { fetchChargeLines, fetchHeats } from '../lib/heatService'
import { fetchHeatOutput } from '../lib/outputService'
import {
  acknowledgeSheet,
  computeForHeat,
  fetchCostingSheet,
  fetchGradePremiums,
  rejectPremiumRequest,
  requestPremium,
  saveGradePremium,
  setSheetPremium,
  fetchCostingSheets,
  fetchCostingStandards,
  fetchMaterialStandards,
  mergeLinesWithCharges,
  newCostingSheet,
  saveCostingSheet,
  saveMaterialStandards,
  saveLossStandards,
  updateCostingStandards,
  type CostingSheetRecord,
  type CostingStandards,
  type MaterialStandard,
} from '../lib/costingSheetService'
import type { ChargeLine, Heat } from '../types/heat'
import { pngScm } from '../components/heat/HeatQuickBar'
import type { HeatOutput } from '../types/output'
import type { GradeSpecRow } from '../types/masterAdmin'
import type { ApprovalSetting } from '../types/costing'

type Tab = 'batch_costing' | 'material_standards' | 'costing_standards' | 'approval_settings'

interface OpenSheet {
  heat: Heat
  charges: ChargeLine[]
  output: HeatOutput | null
  sheet: CostingSheetRecord
}

export function CostingPage() {
  const { t } = useLanguage()
  const { user } = useAuth()
  const role = user!.role

  // 03i §1: Supervisor and QA have zero access to costing — RLS-enforced on every table this
  // page touches; this is only the matching UI-level guard.
  const hasAccess = role === 'plant_head' || role === 'admin_owner'

  const [tab, setTab] = useState<Tab>('batch_costing')
  const [heats, setHeats] = useState<Heat[]>([])
  const [sheets, setSheets] = useState<CostingSheetRecord[]>([])
  const [costingStandards, setCostingStandards] = useState<CostingStandards | null>(null)
  const [materialStandards, setMaterialStandards] = useState<MaterialStandard[]>([])
  const [gradeSpecs, setGradeSpecs] = useState<GradeSpecRow[]>([])
  const [approvalSettings, setApprovalSettings] = useState<ApprovalSetting[]>([])
  const [open, setOpen] = useState<OpenSheet | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [savedVisible, setSavedVisible] = useState(false)
  const [gradePremiums, setGradePremiums] = useState<Map<string, number>>(new Map())
  const [ackRequired, setAckRequired] = useState(true)
  const [weighmentHours, setWeighmentHours] = useState(() => cachedWeighmentHours())
  const { target: navTarget, clearTarget: clearNavTarget } = useNavigation()
  const isOwner = role === 'admin_owner'

  const refreshData = useCallback(async () => {
    if (!hasAccess) {
      setLoading(false)
      return
    }
    try {
      const [nextHeats, nextSheets, nextStandards, nextMaterials, nextSpecs, nextPremiums, nextAck] = await Promise.all([
        fetchHeats(),
        fetchCostingSheets(),
        fetchCostingStandards(),
        fetchMaterialStandards(),
        fetchAllGradeSpecs(),
        fetchGradePremiums(),
        fetchRequiresOwnerApprovalFor('costing_ack'),
      ])
      setGradePremiums(nextPremiums)
      setAckRequired(nextAck)
      setHeats(nextHeats)
      setSheets(nextSheets)
      setCostingStandards(nextStandards)
      setMaterialStandards(nextMaterials)
      setGradeSpecs(nextSpecs)
      if (role === 'admin_owner') {
        setApprovalSettings(await fetchAllApprovalSettings())
        setWeighmentHours(await fetchWeighmentHours())
      }
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAccess, role])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  function showSavedToast() {
    setSavedVisible(true)
    window.setTimeout(() => setSavedVisible(false), 2200)
  }

  async function guarded(action: () => Promise<void>) {
    setError(null)
    try {
      await action()
      showSavedToast()
      await refreshData()
    } catch (err) {
      setError(readableError(err, t))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  async function openHeat(heat: Heat) {
    if (!costingStandards) return
    setError(null)
    try {
      const [charges, output, existing] = await Promise.all([
        fetchChargeLines(heat.id),
        fetchHeatOutput(heat.id),
        fetchCostingSheet(heat.id),
      ])
      // A new sheet takes the fuel the Supervisor entered on the heat, so nobody types it twice.
      const fresh = newCostingSheet(heat.id, costingStandards, gradePremiums.get(heat.grade_code) ?? null)
      const heatFuel = { lshs_litres: heat.lshs_litres ?? null, png_scm: pngScm(heat) }
      const noFuelYet = (sheet: typeof fresh) => sheet.lshs_litres == null && sheet.png_scm == null
      const sheet = existing ? (noFuelYet(existing) ? { ...existing, ...heatFuel } : existing) : { ...fresh, ...heatFuel }
      setOpen({ heat, charges, output, sheet })
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(readableError(err, t))
    }
  }

  // Opened from a dashboard item: open that heat's sheet.
  useEffect(() => {
    if (loading || !navTarget) return
    const heat = navTarget.heatId ? heats.find((h) => h.id === navTarget.heatId) : undefined
    clearNavTarget()
    if (heat) void openHeat(heat)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, navTarget, heats, clearNavTarget])

  // Premium / acknowledgement actions: run, then hand the sheet back as now saved.
  async function sheetAction(heatId: string, action: () => Promise<void>): Promise<CostingSheetRecord | null> {
    let saved: CostingSheetRecord | null = null
    await guarded(async () => {
      await action()
      saved = await fetchCostingSheet(heatId)
    })
    return saved
  }

  if (!user) return null

  if (!hasAccess) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-6 lg:max-w-6xl">
        <p className="rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-sm text-slate-400">
          {t('You do not have access to Costing.', 'आपके पास कॉस्टिंग तक पहुंच नहीं है।')}
        </p>
      </div>
    )
  }

  const TABS: Array<{ id: Tab; en: string; hi: string }> = [
    { id: 'batch_costing', en: 'Batch Costing', hi: 'बैच कॉस्टिंग' },
    { id: 'material_standards', en: 'Material Standards', hi: 'सामग्री मानक' },
    { id: 'costing_standards', en: 'Costing Standards', hi: 'कॉस्टिंग मानक' },
    { id: 'approval_settings', en: 'Approval Settings', hi: 'स्वीकृति सेटिंग्स' },
  ]

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-7xl">
      <header className="space-y-2">
        <BilingualText as="h1" en="Costing" hi="कॉस्टिंग" className="text-3xl font-bold text-slate-100" />
        <p className="text-sm text-slate-400">
          {t('Heat-wise batch costing sheet, material standards and costing standards.', 'हीट वार बैच कॉस्टिंग शीट, सामग्री मानक व कॉस्टिंग मानक।')}
        </p>
      </header>

      {error && <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-2 text-sm text-red-200">{error}</p>}
      {loading && <p className="text-center text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {!open && (
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          {TABS.map((item) => {
            if (item.id === 'approval_settings' && role !== 'admin_owner') return null
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-10 rounded-xl px-3 text-sm font-semibold transition ${
                  tab === item.id
                    ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-500/40'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {t(item.en, item.hi)}
              </button>
            )
          })}
        </div>
      )}

      {!loading && open && (
        <BatchCostingSheet
          key={open.heat.id}
          heat={open.heat}
          charges={open.charges}
          output={open.output}
          standards={materialStandards}
          gradeSpecs={gradeSpecs}
          initial={open.sheet}
          isOwner={isOwner}
          currentUserId={user.id}
          outputAlertPct={costingStandards?.output_variance_alert_pct ?? 2}
          onSaveLossStandards={async (rows) => {
            try {
              await saveLossStandards(user, rows)
              setMaterialStandards(await fetchMaterialStandards())
            } catch (err) {
              setError(readableError(err, t))
            }
          }}
          plantStandard={
            costingStandards
              ? { manpower: costingStandards.manpower_per_kg, transport: costingStandards.transport_per_kg }
              : null
          }
          ackRequired={ackRequired}
          gradePremium={gradePremiums.get(open.heat.grade_code) ?? null}
          onRequestPremium={(sheet, premium, note) => sheetAction(sheet.heat_id, () => requestPremium(user, sheet.id!, premium, note))}
          onDecidePremium={(sheet, approve) =>
            sheetAction(sheet.heat_id, () =>
              approve ? setSheetPremium(sheet, sheet.premium_requested) : rejectPremiumRequest(sheet.id!),
            )
          }
          onAcknowledge={(sheet, note) => sheetAction(sheet.heat_id, () => acknowledgeSheet(user, sheet.id!, note))}
          onClose={() => setOpen(null)}
          onSave={async (sheet, lines, complete) => {
            let saved: CostingSheetRecord | null = null
            await guarded(async () => {
              const merged = mergeLinesWithCharges(lines, open.charges, materialStandards)
              const result = computeForHeat({ ...sheet, lines }, merged, open.output, open.heat, gradeSpecs)
              saved = await saveCostingSheet(user, { ...sheet, lines }, lines, result, complete)
            })
            if (saved && complete) setOpen(null)
            return saved
          }}
        />
      )}

      {!loading && !open && tab === 'batch_costing' && costingStandards && (
        <BatchCostingList
          heats={heats}
          sheets={sheets}
          standards={costingStandards}
          ackRequired={ackRequired}
          onOpen={(h) => void openHeat(h)}
        />
      )}

      {!loading && !open && tab === 'material_standards' && (
        <MaterialStandardsSection
          standards={materialStandards.filter((s) => s.active)}
          onSave={(rows) =>
            guarded(async () => {
              await saveMaterialStandards(user, rows)
            })
          }
        />
      )}

      {!loading && !open && tab === 'costing_standards' && (
        <GradePremiumsSection
          grades={[...new Set(gradeSpecs.filter((g) => g.active).map((g) => g.grade_code))].sort()}
          premiums={gradePremiums}
          canEdit={isOwner}
          onSave={(changes) =>
            guarded(async () => {
              for (const c of changes) await saveGradePremium(user, c.grade, c.premium)
            })
          }
        />
      )}

      {!loading && !open && tab === 'costing_standards' && costingStandards && (
        <CostingStandardsSection
          standards={costingStandards}
          onSave={(next) =>
            guarded(async () => {
              const clean = { ...next }
              for (const [k, v] of Object.entries(clean)) {
                if (v == null && k !== 'lshs_rate_per_litre' && k !== 'png_rate_per_scm' && k !== 'updated_at') {
                  ;(clean as unknown as Record<string, number>)[k] = 0
                }
              }
              await updateCostingStandards(user, clean)
            })
          }
        />
      )}

      {!loading && !open && tab === 'approval_settings' && role === 'admin_owner' && (
        <WeighmentWindowSetting
          hours={weighmentHours}
          onSave={(hours) =>
            guarded(async () => {
              await saveWeighmentHours(user, hours)
            })
          }
        />
      )}

      {!loading && !open && tab === 'approval_settings' && role === 'admin_owner' && (
        <ApprovalSettingsSection
          settings={approvalSettings}
          onToggle={(actionType, requiresOwnerApproval) =>
            guarded(async () => {
              await updateApprovalSetting(user, actionType, requiresOwnerApproval)
            })
          }
        />
      )}

      <SavedConfirmation visible={savedVisible} />
    </div>
  )
}
