import { useMemo, useState, type ReactNode } from 'react'
import { HeatStarted } from '../heat/HeatStarted'
import {
  COSTING_ELEMENTS,
  ELEMENT_LABEL,
  computeCostingSheet,
  type CostingElement,
  type RateMode,
  type SpecStatus,
} from '../../lib/batchCosting'
import {
  buildCostingInput,
  mergeLinesWithCharges,
  requiredFromGrade,
  sellingPrice,
  type CostingSheetRecord,
  type MaterialStandard,
  type StoredCostingLine,
} from '../../lib/costingSheetService'
import type { ChargeLine, Heat } from '../../types/heat'
import type { HeatOutput } from '../../types/output'
import type { GradeSpecRow } from '../../types/masterAdmin'
import { CostingNumber, fmt, money } from './CostingInputs'
import { costingIssues } from '../../lib/costingIssues'
import { useLanguage } from '../../context/LanguageContext'

interface BatchCostingSheetProps {
  heat: Heat
  charges: ChargeLine[]
  output: HeatOutput | null
  standards: MaterialStandard[]
  gradeSpecs: GradeSpecRow[]
  initial: CostingSheetRecord
  isOwner: boolean
  currentUserId: string
  /** Output % limit from Costing Standards: beyond it, the Plant Head must file an action. */
  outputAlertPct: number
  /** Plant standard manpower / transport ₹/kg: the report flags a heat only above these. */
  plantStandard: { manpower: number; transport: number } | null
  /** Saves loss % typed here for materials that had no standard yet, so the next sheet has them. */
  onSaveLossStandards: (rows: Array<{ material_code: string; dross_pct: number; iron_pct: number; melt_loss_pct: number }>) => Promise<void>
  ackRequired: boolean
  gradePremium: number | null
  // Premium and acknowledgement actions; each returns the sheet as now saved.
  onRequestPremium: (sheet: CostingSheetRecord, premium: number, note: string) => Promise<CostingSheetRecord | null>
  onDecidePremium: (sheet: CostingSheetRecord, approve: boolean) => Promise<CostingSheetRecord | null>
  onAcknowledge: (sheet: CostingSheetRecord, note: string) => Promise<CostingSheetRecord | null>
  // Returns the saved record (with its id) or null if saving failed — the page shows the error.
  onSave: (sheet: CostingSheetRecord, lines: StoredCostingLine[], complete: boolean) => Promise<CostingSheetRecord | null>
  onClose: () => void
}

const SPEC_CLASS: Record<SpecStatus, string> = {
  ok: 'text-emerald-300',
  low: 'text-red-300 font-bold',
  high: 'text-red-300 font-bold',
  spec_error: 'text-red-300 font-bold',
  no_spec: 'text-slate-300',
}

// A section folded by default, to keep the sheet uncluttered. The summary line keeps the key
// figure (and any red warning) visible while it is closed.
function FoldCard({
  title,
  summary,
  warn = false,
  children,
  note,
}: {
  title: string
  summary: string
  warn?: boolean
  children: ReactNode
  note?: string
}) {
  return (
    <details className="group rounded-2xl border border-slate-700 bg-slate-900/50">
      <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <span aria-hidden className="inline-block text-slate-400 transition-transform group-open:rotate-90">▸</span>
          <span className="text-lg font-bold text-slate-100">{title}</span>
        </span>
        <span className={`text-sm font-semibold ${warn ? 'text-red-300' : 'text-slate-400'}`}>{summary}</span>
      </summary>
      <div className="space-y-3 px-4 pb-4">
        {note && <p className="text-sm text-slate-400">{note}</p>}
        {children}
      </div>
    </details>
  )
}

function Card({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/50 p-4">
      <h3 className="text-lg font-bold text-slate-100">{title}</h3>
      {note && <p className="text-sm text-slate-400">{note}</p>}
      {children}
    </section>
  )
}

function Th({ children, right = true }: { children: ReactNode; right?: boolean }) {
  return (
    <th className={`whitespace-nowrap px-2 py-2 text-xs font-semibold uppercase tracking-wide text-slate-400 ${right ? 'text-right' : 'text-left'}`}>
      {children}
    </th>
  )
}

function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${className}`}>{children}</td>
}

function Stat({ label, value, tone = 'normal', big = false }: { label: string; value: string; tone?: 'normal' | 'good' | 'bad'; big?: boolean }) {
  const color = tone === 'good' ? 'text-emerald-300' : tone === 'bad' ? 'text-red-300' : 'text-slate-100'
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/60 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`${big ? 'text-2xl' : 'text-lg'} font-bold tabular-nums ${color}`}>{value}</p>
    </div>
  )
}

export function BatchCostingSheet({
  heat,
  charges,
  output,
  standards,
  gradeSpecs,
  initial,
  isOwner,
  currentUserId,
  outputAlertPct,
  plantStandard,
  onSaveLossStandards,
  ackRequired,
  gradePremium,
  onRequestPremium,
  onDecidePremium,
  onAcknowledge,
  onSave,
  onClose,
}: BatchCostingSheetProps) {
  const { t } = useLanguage()
  const [sheet, setSheet] = useState<CostingSheetRecord>(initial)
  const [requestOpen, setRequestOpen] = useState(false)
  const [requestValue, setRequestValue] = useState<number | null>(null)
  const [requestNote, setRequestNote] = useState('')
  const [ackNote, setAckNote] = useState('')
  const [busy, setBusy] = useState(false)

  // Fields the database owns (premium, acknowledgement, request) are taken from the saved row.
  function takeSaved(saved: CostingSheetRecord | null) {
    if (!saved) return
    setSheet((prev) => ({
      ...prev,
      id: saved.id,
      status: saved.status,
      completed_at: saved.completed_at,
      premium_per_kg: saved.premium_per_kg,
      premium_requested: saved.premium_requested,
      premium_request_note: saved.premium_request_note,
      premium_requested_at: saved.premium_requested_at,
      acknowledged_by: saved.acknowledged_by,
      acknowledged_at: saved.acknowledged_at,
      ack_note: saved.ack_note,
      atr_issues: saved.atr_issues,
      atr_text: saved.atr_text,
      atr_by: saved.atr_by,
      atr_at: saved.atr_at,
      savings_per_kg: saved.savings_per_kg,
    }))
  }
  async function run(action: () => Promise<CostingSheetRecord | null>) {
    setBusy(true)
    try {
      takeSaved(await action())
    } finally {
      setBusy(false)
    }
  }
  const [lines, setLines] = useState(() => mergeLinesWithCharges(initial.lines, charges, standards))
  const [saving, setSaving] = useState(false)

  const required = useMemo(() => requiredFromGrade(heat.grade_code, gradeSpecs), [heat.grade_code, gradeSpecs])
  const result = useMemo(
    () => computeCostingSheet(buildCostingInput(sheet, lines, output, required)),
    [sheet, lines, output, required],
  )

  const set = <K extends keyof CostingSheetRecord>(key: K, value: CostingSheetRecord[K]) =>
    setSheet((prev) => ({ ...prev, [key]: value }))
  const setLine = (code: string, patch: Partial<StoredCostingLine>) =>
    setLines((prev) => prev.map((l) => (l.material_code === code ? { ...l, ...patch } : l)))
  const setElement = (code: string, el: CostingElement, value: number | null) =>
    setLines((prev) =>
      prev.map((l) => (l.material_code === code ? { ...l, composition: { ...l.composition, [el]: value ?? 0 } } : l)),
    )

  // Dross %, iron % and melt loss % are each compulsory for a material with no saved standard
  // (owner decision, Dec 2026), so expected output and the Action Taken Report are real.
  const lossComplete = (l: Pick<StoredCostingLine, 'dross_pct' | 'iron_pct' | 'melt_loss_pct'>) =>
    Number(l.dross_pct) > 0 && Number(l.iron_pct) > 0 && Number(l.melt_loss_pct) > 0

  async function save(complete: boolean) {
    setSaving(true)
    try {
      // Loss % typed here for a material with no standard yet becomes its standard (Material Standards).
      const newStandards = lines
        .filter(
          (l) =>
            !standards.find((s) => s.material_code === l.material_code)?.has_loss_standard &&
            lossComplete(l),
        )
        .map((l) => ({
          material_code: l.material_code,
          dross_pct: Number(l.dross_pct),
          iron_pct: Number(l.iron_pct),
          melt_loss_pct: Number(l.melt_loss_pct),
        }))
      if (newStandards.length > 0) await onSaveLossStandards(newStandards)
      const stored: StoredCostingLine[] = lines.map(({ kg: _kg, material_name: _name, ...rest }) => {
        void _kg
        void _name
        return rest
      })
      // Keep only actions for figures still out of range, with today's wording.
      // The report lists today's out-of-range figures; with none, there is no report.
      const atrText = sheet.atr_text?.trim() || null
      const report =
        issues.length > 0
          ? { atr_issues: issues.map((i) => ({ key: i.key, issue_en: i.en, issue_hi: i.hi })), atr_text: atrText }
          : { atr_issues: [], atr_text: null }
      takeSaved(await onSave({ ...sheet, ...report }, stored, complete))
    } finally {
      setSaving(false)
    }
  }

  // Fixed ₹ first: it is the default for a new sheet (owner decision, Dec 2026).
  const rateModeLabel: Record<RateMode, string> = {
    fixed: t('Fixed ₹', 'निश्चित ₹'),
    relative: t('Current ± ₹', 'वर्तमान ± ₹'),
    percent: t('% of current', 'वर्तमान का %'),
  }
  const selling = sellingPrice(sheet)
  const r = result
  // A charged material with no loss % on this sheet and none in Material Standards.
  const lossStandardMissing = [
    ...new Set(
      lines
        .filter(
          (l) =>
            !lossComplete(l) &&
            !standards.find((s) => s.material_code === l.material_code)?.has_loss_standard,
        )
        .map((l) => l.material_name),
    ),
  ]
  const issues = costingIssues(sheet, r, outputAlertPct, { plantStandard, lossStandardMissing })
  const reportMissing = issues.length > 0 && !sheet.atr_text?.trim()
  // Loss % is compulsory for every charged material (owner decision, Dec 2026), so expected output
  // is real; the sheet cannot be completed until each has a value.
  const lossMissingCodes = new Set(
    lines
      .filter(
        (l) =>
          !lossComplete(l) &&
          !standards.find((s) => s.material_code === l.material_code)?.has_loss_standard,
      )
      .map((l) => l.material_code),
  )
  const blockers = [
    ...r.missing,
    ...(lossStandardMissing.length > 0
      ? [`${t('Dross %, iron % and melt loss % for', 'ड्रॉस %, आयरन % और मेल्ट लॉस %')}: ${lossStandardMissing.join(', ')}`]
      : []),
    ...(reportMissing ? [t('Action Taken Report', 'कार्रवाई रिपोर्ट')] : []),
  ]
  function setReport(text: string) {
    setSheet((prev) => ({ ...prev, atr_text: text, atr_by: currentUserId, atr_at: new Date().toISOString() }))
  }
  const outOfRange = COSTING_ELEMENTS.filter((e) => r.spec[e] === 'low' || r.spec[e] === 'high' || r.spec[e] === 'spec_error').map(
    (e) => ELEMENT_LABEL[e],
  )

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('Heat Wise Batch Sheet', 'हीट वार बैच शीट')} · F/PPC/02
          </p>
          <h2 className="text-2xl font-bold text-slate-100">
            {heat.heat_no} · {heat.grade_code} · {t('Furnace', 'फर्नेस')} {heat.furnace_code}
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
            <HeatStarted at={heat.created_at} />
            {sheet.status === 'complete'
              ? `${t('Completed', 'पूर्ण')} ${sheet.completed_at ? new Date(sheet.completed_at).toLocaleString() : ''}`
              : t('Draft', 'ड्राफ्ट')}
          </p>
        </div>
        <button type="button" onClick={onClose} className="min-h-10 rounded-lg border border-slate-600 px-4 text-sm text-slate-300">
          ← {t('All heats', 'सभी हीट')}
        </button>
      </div>

      <div className="flex flex-wrap gap-4 text-sm">
        <span className="inline-flex items-center gap-2 text-slate-300">
          <span className="inline-block h-4 w-6 rounded border-2 border-red-500" /> {t('Fill every batch', 'हर बैच में भरें')}
        </span>
        <span className="inline-flex items-center gap-2 text-sky-300">
          <span className="inline-block h-4 w-6 rounded border border-sky-500/50" /> {t('Standard — change for this batch if needed', 'मानक — ज़रूरत हो तो इस बैच के लिए बदलें')}
        </span>
      </div>

      {/* Owner acknowledgement */}
      {sheet.status === 'complete' &&
        (sheet.acknowledged_at ? (
          <p className="rounded-xl border border-emerald-500/50 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200">
            ✓ <b>{t('Acknowledged by Admin', 'एडमिन द्वारा स्वीकृत')}</b> · {new Date(sheet.acknowledged_at).toLocaleString()}
            {sheet.ack_note ? ` · ${sheet.ack_note}` : ''}
          </p>
        ) : ackRequired ? (
          isOwner ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/60 bg-amber-950/30 px-4 py-3">
              <p className="text-sm font-semibold text-amber-100">
                {t('Check this sheet, then acknowledge it.', 'यह शीट जाँचें, फिर स्वीकार करें।')}
              </p>
              <input
                value={ackNote}
                onChange={(e) => setAckNote(e.target.value)}
                placeholder={t('Note (optional)', 'टिप्पणी (वैकल्पिक)')}
                className="min-h-11 min-w-48 flex-1 rounded-lg border border-amber-500/40 bg-slate-900 px-3 text-sm text-slate-100"
              />
              <button
                type="button"
                disabled={busy || sheet.id == null}
                onClick={() => void run(() => onAcknowledge(sheet, ackNote))}
                className="min-h-11 rounded-lg bg-amber-500 px-5 text-sm font-bold text-on-accent disabled:opacity-50"
              >
                {t('Acknowledge', 'स्वीकार करें')}
              </button>
            </div>
          ) : (
            <p className="rounded-xl border border-amber-500/60 bg-amber-950/30 px-4 py-3 text-sm font-semibold text-amber-100">
              {t('Waiting for Admin acknowledgement.', 'एडमिन की स्वीकृति की प्रतीक्षा।')}
            </p>
          )
        ) : null)}

      {/* Action Taken Report, read-only at the top for the Owner */}
      {isOwner && sheet.atr_issues.length > 0 && sheet.atr_text && (
        <section className="space-y-2 rounded-xl border border-sky-500/50 bg-sky-950/30 px-4 py-3">
          <p className="font-bold text-sky-100">
            {t('Action Taken Report by Plant Manager', 'प्लांट मैनेजर की कार्रवाई रिपोर्ट')}
            {sheet.atr_at ? ` · ${new Date(sheet.atr_at).toLocaleString()}` : ''}
          </p>
          <ul className="space-y-0.5 text-sm text-red-200">
            {sheet.atr_issues.map((a) => (
              <li key={a.key}>⚠ {t(a.issue_en, a.issue_hi)}</li>
            ))}
          </ul>
          <p className="whitespace-pre-line text-sm text-slate-100">{sheet.atr_text}</p>
        </section>
      )}

      {blockers.length > 0 && (
        <p className="rounded-xl border border-red-500/50 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          <b>{t('Still to fill in:', 'अभी भरना बाकी:')}</b> {blockers.join(' · ')}
        </p>
      )}

      {/* Batch prices */}
      <Card title={t('Prices for this batch', 'इस बैच के भाव')}>
        <div className="flex flex-wrap items-end gap-6">
          <label className="space-y-1">
            <span className="block text-sm font-semibold text-slate-200">{t('Current rate (Aluminium scrap, ₹/kg)', 'वर्तमान भाव (एल्युमिनियम स्क्रैप, ₹/kg)')}</span>
            <CostingNumber tone="red" width="w-32" ariaLabel="Current rate" value={sheet.current_rate} onChange={(v) => set('current_rate', v)} />
          </label>
          {isOwner ? (
            <label className="space-y-1">
              <span className="block text-sm font-semibold text-slate-200">{t('Premium (₹/kg, set by Admin)', 'प्रीमियम (₹/kg, एडमिन तय करें)')}</span>
              <CostingNumber tone="blue" width="w-32" ariaLabel="Premium" value={sheet.premium_per_kg} onChange={(v) => set('premium_per_kg', v)} />
            </label>
          ) : (
            <div className="space-y-1">
              <span className="block text-sm font-semibold text-slate-200">{t('Premium (set by Admin)', 'प्रीमियम (एडमिन तय करते हैं)')}</span>
              <p className="flex min-h-11 items-center text-lg font-bold text-slate-100">
                {sheet.premium_per_kg != null ? money(sheet.premium_per_kg) : <span className="text-base font-semibold text-amber-300">{t('Not set yet', 'अभी तय नहीं')}</span>}
              </p>
            </div>
          )}
          <div className="space-y-1">
            <span className="block text-sm font-semibold text-slate-200">{t('Selling price (₹/kg)', 'बिक्री मूल्य (₹/kg)')}</span>
            <p className="flex min-h-11 items-center text-lg font-bold text-slate-100">{money(selling)}</p>
          </div>
          <p className="pb-2 text-sm text-slate-400">
            {t('Selling price = current rate + premium', 'बिक्री मूल्य = वर्तमान भाव + प्रीमियम')}
            {gradePremium != null && ` · ${t('Grade standard', 'ग्रेड मानक')} ${heat.grade_code}: ${money(gradePremium)}`}
          </p>
        </div>

        {/* Premium change request: Plant Head asks, Owner decides */}
        {sheet.premium_requested != null ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/60 bg-amber-950/30 px-4 py-3 text-sm">
            <p className="text-amber-100">
              <b>{t('Premium change requested', 'प्रीमियम बदलाव का अनुरोध')}:</b> {money(sheet.premium_per_kg)} → {money(sheet.premium_requested)}
              {sheet.premium_request_note ? ` · ${sheet.premium_request_note}` : ''}
            </p>
            {isOwner ? (
              <span className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => onDecidePremium(sheet, false))}
                  className="min-h-10 rounded-lg border border-slate-500 px-4 font-semibold text-slate-200 disabled:opacity-50"
                >
                  {t('Reject', 'अस्वीकार')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => onDecidePremium(sheet, true))}
                  className="min-h-10 rounded-lg bg-emerald-500 px-4 font-bold text-on-accent disabled:opacity-50"
                >
                  {t('Approve', 'स्वीकृत')}
                </button>
              </span>
            ) : (
              <span className="font-semibold text-amber-200">{t('Waiting for Admin approval', 'एडमिन की स्वीकृति की प्रतीक्षा')}</span>
            )}
          </div>
        ) : (
          !isOwner &&
          (sheet.id == null ? (
            <p className="text-sm text-slate-400">{t('Save the sheet once to request a different premium.', 'अलग प्रीमियम माँगने के लिए पहले शीट सेव करें।')}</p>
          ) : requestOpen ? (
            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-600 bg-slate-800/60 px-4 py-3">
              <label className="space-y-1">
                <span className="block text-sm font-semibold text-slate-200">{t('Premium you propose (₹/kg)', 'प्रस्तावित प्रीमियम (₹/kg)')}</span>
                <CostingNumber tone="blue" width="w-28" ariaLabel="Proposed premium" value={requestValue} onChange={setRequestValue} />
              </label>
              <input
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder={t('Reason', 'कारण')}
                className="min-h-11 min-w-48 flex-1 rounded-lg border border-slate-600 bg-slate-900 px-3 text-sm text-slate-100"
              />
              <button
                type="button"
                disabled={busy || requestValue == null}
                onClick={() =>
                  void run(async () => {
                    const saved = await onRequestPremium(sheet, requestValue!, requestNote)
                    if (saved) setRequestOpen(false)
                    return saved
                  })
                }
                className="min-h-11 rounded-lg bg-emerald-500 px-4 text-sm font-bold text-on-accent disabled:opacity-50"
              >
                {t('Send to Admin', 'एडमिन को भेजें')}
              </button>
              <button type="button" onClick={() => setRequestOpen(false)} className="min-h-11 px-2 text-sm text-slate-400">
                {t('Cancel', 'रद्द')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setRequestOpen(true)}
              className="min-h-10 rounded-lg border border-slate-500 px-4 text-sm font-semibold text-slate-200"
            >
              {t('Request a different premium', 'अलग प्रीमियम का अनुरोध')}
            </button>
          ))
        )}
      </Card>

      {/* Materials */}
      <Card
        title={t('Materials used, rates & recovery', 'उपयोग सामग्री, भाव व रिकवरी')}
        note={t(
          'Materials and kg come from the charge lines. Dross % can be adjusted after visual inspection of the material.',
          'सामग्री व किलो चार्ज लाइनों से आते हैं। सामग्री देखकर ड्रॉस % बदला जा सकता है।',
        )}
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm text-slate-200">
            <thead className="border-b border-slate-700">
              <tr>
                <Th right={false}>{t('Material', 'सामग्री')}</Th>
                <Th>{t('Kg', 'किलो')}</Th>
                <Th>{t('Input %', 'इनपुट %')}</Th>
                <Th right={false}>{t('Rate', 'भाव')}</Th>
                <Th>₹/kg</Th>
                <Th>{t('Dross %', 'ड्रॉस %')}</Th>
                <Th>{t('Iron %', 'आयरन %')}</Th>
                <Th>{t('Melt loss %', 'मेल्ट लॉस %')}</Th>
                <Th>{t('Recovery %', 'रिकवरी %')}</Th>
                <Th>{t('Exp. output kg', 'अपेक्षित आउटपुट')}</Th>
                <Th>{t('Rate after recovery', 'रिकवरी बाद भाव')}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {r.lines.map((l) => (
                <tr key={l.material_code}>
                  <td className="px-2 py-1.5 font-semibold text-slate-100">{l.material_name}</td>
                  <Td>{fmt(l.kg, 0)}</Td>
                  <Td>{fmt(l.input_pct)}</Td>
                  <td className="px-2 py-1.5">
                    <div className="flex items-center gap-1">
                      <select
                        value={l.rate_mode}
                        aria-label={`Rate type for ${l.material_name}`}
                        onChange={(e) => setLine(l.material_code, { rate_mode: e.target.value as RateMode })}
                        className="min-h-9 rounded-lg border border-slate-600 bg-slate-800 px-1 text-xs text-slate-200"
                      >
                        {(Object.keys(rateModeLabel) as RateMode[]).map((m) => (
                          <option key={m} value={m}>
                            {rateModeLabel[m]}
                          </option>
                        ))}
                      </select>
                      <CostingNumber
                        tone="red"
                        width="w-20"
                        ariaLabel={`Rate for ${l.material_name}`}
                        value={l.rate_value}
                        onChange={(v) => setLine(l.material_code, { rate_value: v })}
                      />
                    </div>
                  </td>
                  <Td className="font-semibold">{fmt(l.rate)}</Td>
                  <Td>
                    <CostingNumber tone="blue" missing={lossMissingCodes.has(l.material_code) && !(Number(l.dross_pct) > 0)} width="w-16" ariaLabel={`Dross % for ${l.material_name}`} value={l.dross_pct} onChange={(v) => setLine(l.material_code, { dross_pct: v ?? 0 })} />
                  </Td>
                  <Td>
                    <CostingNumber tone="blue" missing={lossMissingCodes.has(l.material_code) && !(Number(l.iron_pct) > 0)} width="w-16" ariaLabel={`Iron % for ${l.material_name}`} value={l.iron_pct} onChange={(v) => setLine(l.material_code, { iron_pct: v ?? 0 })} />
                  </Td>
                  <Td>
                    <CostingNumber tone="blue" missing={lossMissingCodes.has(l.material_code) && !(Number(l.melt_loss_pct) > 0)} width="w-16" ariaLabel={`Melt loss % for ${l.material_name}`} value={l.melt_loss_pct} onChange={(v) => setLine(l.material_code, { melt_loss_pct: v ?? 0 })} />
                  </Td>
                  <Td>{fmt(l.recovery_pct)}</Td>
                  <Td>{fmt(l.expected_output_kg, 0)}</Td>
                  <Td>{fmt(l.rate_after_recovery)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-600 font-bold text-slate-100">
              <tr>
                <td className="px-2 py-2">{t('Total input', 'कुल इनपुट')}</td>
                <Td>{fmt(r.total_input_kg, 0)}</Td>
                <Td>100.00</Td>
                <td className="px-2 py-2 text-xs font-normal text-slate-400">{t('Total material cost', 'कुल सामग्री लागत')}</td>
                <Td>{money(r.total_material_cost, 0)}</Td>
                <td colSpan={4} />
                <Td>{fmt(r.expected_output_kg, 0)}</Td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Composition */}
      <FoldCard
        title={t('Composition', 'संरचना')}
        summary={
          outOfRange.length > 0
            ? `${t('Red (check)', 'लाल (जाँचें)')}: ${outOfRange.join(', ')}`
            : t('All elements within grade range', 'सभी तत्व ग्रेड सीमा में')
        }
        warn={outOfRange.length > 0}
        note={t('Expected composition is the kg-weighted average. Red = outside the grade range.', 'अपेक्षित संरचना किलो-भारित औसत है। लाल = ग्रेड सीमा से बाहर।')}
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm text-slate-200">
            <thead className="border-b border-slate-700">
              <tr>
                <Th right={false}>{t('Material', 'सामग्री')}</Th>
                {COSTING_ELEMENTS.map((e) => (
                  <Th key={e}>{ELEMENT_LABEL[e]}</Th>
                ))}
                <Th>Al</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {r.lines.map((l) => (
                <tr key={l.material_code}>
                  <td className="px-2 py-1.5 font-semibold text-slate-100">{l.material_name}</td>
                  {COSTING_ELEMENTS.map((e) => (
                    <Td key={e}>
                      <CostingNumber tone="blue" width="w-16" ariaLabel={`${ELEMENT_LABEL[e]} % in ${l.material_name}`} value={l.composition[e]} onChange={(v) => setElement(l.material_code, e, v)} />
                    </Td>
                  ))}
                  <Td>{fmt(l.aluminium_pct)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-600">
              <tr className="font-bold">
                <td className="px-2 py-2 text-slate-100">{t('Expected', 'अपेक्षित')}</td>
                {COSTING_ELEMENTS.map((e) => (
                  <Td key={e} className={SPEC_CLASS[r.spec[e]]}>
                    {r.spec[e] === 'low' || r.spec[e] === 'high' ? '✗ ' : r.spec[e] === 'ok' ? '✓ ' : ''}
                    {fmt(r.expected_composition[e])}
                  </Td>
                ))}
                <Td className="text-slate-100">{fmt(r.expected_composition.AL)}</Td>
              </tr>
              {(['min', 'max'] as const).map((k) => (
                <tr key={k} className="text-slate-400">
                  <td className="px-2 py-1">{k === 'min' ? t('Required min', 'न्यूनतम') : t('Required max', 'अधिकतम')}</td>
                  {COSTING_ELEMENTS.map((e) => (
                    <Td key={e} className={r.spec[e] === 'spec_error' ? 'text-red-300' : ''}>
                      {required[e] ? fmt(required[e]![k]) : '—'}
                    </Td>
                  ))}
                  <td />
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
        {COSTING_ELEMENTS.some((e) => r.spec[e] === 'spec_error') && (
          <p className="text-sm text-red-300">
            {t('Grade spec error: minimum is above maximum for', 'ग्रेड स्पेक त्रुटि: न्यूनतम, अधिकतम से अधिक है —')}{' '}
            {COSTING_ELEMENTS.filter((e) => r.spec[e] === 'spec_error').map((e) => ELEMENT_LABEL[e]).join(', ')}
          </p>
        )}
      </FoldCard>

      {/* Actual output */}
      <Card
        title={t('Actual output & losses', 'वास्तविक आउटपुट व हानि')}
        note={output ? t('From the heat output entry.', 'हीट आउटपुट प्रविष्टि से।') : t('Heat output not entered yet.', 'हीट आउटपुट अभी दर्ज नहीं।')}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t('Finished ingots kg', 'तैयार इंगट किलो')} value={fmt(output?.ingot_kg, 0)} />
          <Stat label={t('SLO / reject ingots kg', 'SLO / रिजेक्ट इंगट किलो')} value={fmt(output?.rejection_kg, 0)} />
          <Stat label={t('Total output kg', 'कुल आउटपुट किलो')} value={fmt(r.output_kg, 0)} big />
          <Stat
            label={t('Output % (expected)', 'आउटपुट % (अपेक्षित)')}
            value={`${fmt(r.output_pct)}% (${fmt(r.expected_output_pct)}%)`}
            tone={r.output_variance_pct == null ? 'normal' : r.output_variance_pct < 0 ? 'bad' : 'good'}
          />
          <Stat label={t('Dross kg (total)', 'ड्रॉस किलो (कुल)')} value={`${fmt(output?.dross_kg, 0)} · ${fmt(r.dross_pct)}%`} />
          <div className="rounded-xl border border-slate-700 bg-slate-800/60 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t('of which Mix / MGR dross kg', 'इसमें मिक्स / MGR ड्रॉस किलो')}</p>
            <CostingNumber tone="blue" width="w-28" ariaLabel="Mix dross kg" value={sheet.mix_dross_kg} onChange={(v) => set('mix_dross_kg', v)} />
            <p className="mt-1 text-xs text-slate-400">
              {t('Good dross', 'अच्छा ड्रॉस')}: {fmt(r.good_dross_kg, 0)} kg
            </p>
          </div>
          <Stat label={t('Iron kg', 'आयरन किलो')} value={`${fmt(output?.iron_kg, 0)} · ${fmt(r.iron_pct)}%`} />
          <Stat label={t('Burn loss', 'बर्न लॉस')} value={`${fmt(r.burn_loss_kg, 0)} kg · ${fmt(r.burn_loss_pct)}%`} />
        </div>
      </Card>

      {/* Fuel & process cost */}
      <Card title={t('Fuel & process cost (₹ per kg of output)', 'ईंधन व प्रक्रिया लागत (₹ प्रति किलो आउटपुट)')}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <p className="text-sm text-slate-400">{t('Fill the fuel actually used (LSHS, PNG or both).', 'वास्तव में उपयोग ईंधन भरें (LSHS, PNG या दोनों)।')}</p>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-200">
              <span className="w-14 font-semibold">LSHS</span>
              <CostingNumber tone="red" satisfied={(sheet.png_scm ?? 0) > 0} ariaLabel="LSHS litres" value={sheet.lshs_litres} onChange={(v) => set('lshs_litres', v)} />
              <span>{t('litres ×', 'लीटर ×')} ₹</span>
              <CostingNumber tone="blue" width="w-20" ariaLabel="LSHS rate per litre" value={sheet.lshs_rate} onChange={(v) => set('lshs_rate', v)} />
              <span>/ {t('litre', 'लीटर')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-200">
              <span className="w-14 font-semibold">PNG</span>
              <CostingNumber tone="red" satisfied={(sheet.lshs_litres ?? 0) > 0} ariaLabel="PNG SCM" value={sheet.png_scm} onChange={(v) => set('png_scm', v)} />
              <span>SCM × ₹</span>
              <CostingNumber tone="blue" width="w-20" ariaLabel="PNG rate per SCM" value={sheet.png_rate} onChange={(v) => set('png_rate', v)} />
              <span>/ SCM</span>
            </div>
            <p className="text-xs text-slate-400">{t('Fill at least one: LSHS or PNG.', 'LSHS या PNG में से कम से कम एक भरें।')}</p>
          </div>
          <table className="text-sm text-slate-200">
            <thead className="border-b border-slate-700">
              <tr>
                <Th right={false}>{t('Cost', 'लागत')}</Th>
                <Th>{t('Actual ₹/kg', 'वास्तविक ₹/kg')}</Th>
                <Th>{t('Target ₹/kg', 'लक्ष्य ₹/kg')}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              <tr>
                <td className="px-2 py-1.5">{t('Fuel (LSHS + PNG)', 'ईंधन (LSHS + PNG)')}</td>
                <Td className={r.fuel_per_kg != null && r.fuel_per_kg > sheet.targets.fuel ? 'font-bold text-red-300' : 'font-semibold'}>{fmt(r.fuel_per_kg)}</Td>
                <Td>{fmt(sheet.targets.fuel)}</Td>
              </tr>
              {(
                [
                  ['manpower_per_kg', 'manpower', t('Manpower', 'मैनपावर')],
                  ['consumables_per_kg', 'consumables', t('Consumables', 'उपभोग्य')],
                  ['electrical_per_kg', 'electrical', t('Electrical', 'बिजली')],
                  ['transport_per_kg', 'transport', t('Transport', 'परिवहन')],
                ] as const
              ).map(([field, target, label]) => (
                <tr key={field}>
                  <td className="px-2 py-1.5">{label}</td>
                  <Td>
                    <CostingNumber tone="blue" width="w-20" ariaLabel={`${label} per kg`} value={sheet[field]} onChange={(v) => set(field, v ?? 0)} />
                  </Td>
                  <Td>{fmt(sheet.targets[target])}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-600 font-bold">
              <tr>
                <td className="px-2 py-2">{t('Process cost', 'प्रक्रिया लागत')}</td>
                <Td className={r.process_per_kg != null && r.process_per_kg > r.process_target_per_kg ? 'text-red-300' : 'text-emerald-300'}>{fmt(r.process_per_kg)}</Td>
                <Td>{fmt(r.process_target_per_kg)}</Td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Credits */}
      <FoldCard
        title={t('Dross & iron sale value (credited to cost)', 'ड्रॉस व आयरन बिक्री मूल्य (लागत में घटाया)')}
        summary={`${t('Good dross', 'अच्छा ड्रॉस')} ₹${fmt(sheet.good_dross_credit, 0)} · ${t('Mix', 'मिक्स')} ₹${fmt(sheet.mix_dross_credit, 0)} · ${t('Iron', 'आयरन')} ₹${fmt(sheet.iron_credit, 0)} /kg`}
        note={t('These were hidden inside the Excel formula (₹100 dross, ₹35 iron). Now visible and adjustable.', 'ये पहले Excel फ़ॉर्मूले में छिपे थे। अब दिखते हैं और बदले जा सकते हैं।')}
      >
        <div className="flex flex-wrap gap-6 text-sm text-slate-200">
          {(
            [
              ['good_dross_credit', t('Good dross ₹/kg', 'अच्छा ड्रॉस ₹/kg')],
              ['mix_dross_credit', t('Mix / MGR dross ₹/kg', 'मिक्स / MGR ड्रॉस ₹/kg')],
              ['iron_credit', t('Iron ₹/kg', 'आयरन ₹/kg')],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="space-y-1">
              <span className="block font-semibold">{label}</span>
              <CostingNumber tone="blue" ariaLabel={label} value={sheet[field]} onChange={(v) => set(field, v ?? 0)} />
            </label>
          ))}
        </div>
      </FoldCard>

      {/* Result */}
      <Card title={t('Batch cost result', 'बैच लागत परिणाम')}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t('Net material cost ₹/kg', 'शुद्ध सामग्री लागत ₹/kg')} value={money(r.net_material_cost_per_kg)} />
          <Stat label={t('Process cost ₹/kg', 'प्रक्रिया लागत ₹/kg')} value={money(r.process_per_kg)} />
          <Stat label={t('Final cost ₹/kg', 'अंतिम लागत ₹/kg')} value={money(r.final_cost_per_kg)} big />
          <Stat
            label={t('Savings ₹/kg', 'बचत ₹/kg')}
            value={money(r.savings_per_kg)}
            tone={r.savings_per_kg == null ? 'normal' : r.savings_per_kg >= 0 ? 'good' : 'bad'}
            big
          />
          <Stat
            label={t('Total savings this heat', 'इस हीट की कुल बचत')}
            value={money(r.total_savings, 0)}
            tone={r.total_savings == null ? 'normal' : r.total_savings >= 0 ? 'good' : 'bad'}
          />
          <Stat label={t('Final cost − current rate', 'अंतिम लागत − वर्तमान भाव')} value={money(r.final_minus_current)} />
          <Stat label={t('Cost without dross credit ₹/kg', 'ड्रॉस क्रेडिट बिना ₹/kg')} value={money(r.cost_without_dross_credit_per_kg)} />
          <Stat label={t('Average input rate ₹/kg', 'औसत इनपुट भाव ₹/kg')} value={money(r.average_input_rate)} />
        </div>
        <p className="text-sm text-slate-400">
          {t('Recovery cost (net material cost − average input rate)', 'रिकवरी लागत (शुद्ध सामग्री लागत − औसत इनपुट भाव)')}: <b className="text-slate-200">{money(r.rate_difference)}</b>
        </p>
      </Card>

      {/* Dross assessment */}
      <FoldCard
        title={t('Dross assessment', 'ड्रॉस आकलन')}
        summary={
          r.dross_difference_kg == null
            ? `${t('Expected', 'अपेक्षित')} ${fmt(r.expected_dross_kg, 1)} kg`
            : `${t('Actual', 'वास्तविक')} ${fmt(output?.dross_kg, 1)} kg · ${t('expected', 'अपेक्षित')} ${fmt(r.expected_dross_kg, 1)} kg (${r.dross_difference_kg > 0 ? '+' : ''}${fmt(r.dross_difference_kg, 1)})`
        }
        warn={r.dross_difference_kg != null && r.dross_difference_kg > 0}
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm text-slate-200">
            <thead className="border-b border-slate-700">
              <tr>
                <Th right={false}>{t('Material', 'सामग्री')}</Th>
                <Th>{t('Kg', 'किलो')}</Th>
                <Th>{t('Standard %', 'मानक %')}</Th>
                <Th>{t('This batch %', 'इस बैच %')}</Th>
                <Th>{t('Expected at standard kg', 'मानक पर अपेक्षित किलो')}</Th>
                <Th>{t('Expected this batch kg', 'इस बैच अपेक्षित किलो')}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {r.lines.map((l) => (
                <tr key={l.material_code}>
                  <td className="px-2 py-1.5">{l.material_name}</td>
                  <Td>{fmt(l.kg, 0)}</Td>
                  <Td>{fmt(l.std_dross_pct)}</Td>
                  <Td className={l.dross_pct !== l.std_dross_pct ? 'font-semibold text-sky-300' : ''}>{fmt(l.dross_pct)}</Td>
                  <Td>{fmt(l.expected_dross_std_kg, 1)}</Td>
                  <Td>{fmt(l.expected_dross_kg, 1)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-600 font-bold">
              <tr>
                <td className="px-2 py-2">{t('Total expected', 'कुल अपेक्षित')}</td>
                <td colSpan={3} />
                <Td>{fmt(r.expected_dross_std_kg, 1)}</Td>
                <Td>{fmt(r.expected_dross_kg, 1)}</Td>
              </tr>
              <tr>
                <td className="px-2 py-1">{t('Actual dross', 'वास्तविक ड्रॉस')}</td>
                <td colSpan={4} />
                <Td>{fmt(output?.dross_kg, 1)}</Td>
              </tr>
              <tr>
                <td className="px-2 py-1">{t('Actual − expected', 'वास्तविक − अपेक्षित')}</td>
                <td colSpan={4} />
                <Td className={r.dross_difference_kg != null && r.dross_difference_kg > 0 ? 'text-red-300' : 'text-emerald-300'}>
                  {r.dross_difference_kg != null && r.dross_difference_kg > 0 ? '+' : ''}
                  {fmt(r.dross_difference_kg, 1)}
                </Td>
              </tr>
            </tfoot>
          </table>
        </div>
      </FoldCard>

      {/* Action Taken Report: every figure outside its approved limit, one report for all */}
      {issues.length > 0 && (
        <section className="space-y-3 rounded-2xl border-2 border-red-500/60 bg-red-950/20 p-4">
          <div>
            <h3 className="text-lg font-bold text-slate-100">{t('Action Taken Report (required)', 'कार्रवाई रिपोर्ट (आवश्यक)')}</h3>
            <p className="text-sm text-slate-300">
              {t(
                'These figures are outside their approved limits. Write what you have done so they do not happen again. The Admin reads this when acknowledging the sheet.',
                'ये आंकड़े स्वीकृत सीमा से बाहर हैं। लिखें कि दोबारा न हों इसके लिए आपने क्या किया। एडमिन शीट स्वीकार करते समय इसे पढ़ेंगे।',
              )}
            </p>
          </div>
          <ul className="space-y-1 text-sm font-semibold text-red-200">
            {issues.map((i) => (
              <li key={i.key}>⚠ {t(i.en, i.hi)}</li>
            ))}
          </ul>
          <textarea
            rows={4}
            value={sheet.atr_text ?? ''}
            onChange={(e) => setReport(e.target.value)}
            placeholder={t('Action taken…', 'की गई कार्रवाई…')}
            aria-label={t('Action Taken Report', 'कार्रवाई रिपोर्ट')}
            className="w-full rounded-xl border border-slate-600 bg-slate-900 px-3 py-2 text-base text-slate-100"
          />
        </section>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(false)}
          className="min-h-12 rounded-xl border border-slate-500 px-6 text-base font-semibold text-slate-200 disabled:opacity-50"
        >
          {t('Save draft', 'ड्राफ्ट सेव करें')}
        </button>
        <button
          type="button"
          disabled={saving || blockers.length > 0}
          onClick={() => void save(true)}
          className="min-h-12 rounded-xl bg-emerald-500 px-6 text-base font-bold text-on-accent disabled:opacity-50"
        >
          {sheet.status === 'complete' ? t('Update completed sheet', 'पूर्ण शीट अपडेट करें') : t('Mark complete', 'पूर्ण करें')}
        </button>
        {blockers.length > 0 && (
          <p className="self-center text-sm text-slate-400">{t('Complete is available once every red item and every action is filled.', 'सभी लाल आइटम और कार्रवाई भरने के बाद पूर्ण कर सकते हैं।')}</p>
        )}
      </div>
    </div>
  )
}
