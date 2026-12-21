// Loading and saving the Batch Costing Sheet (Plant Head / Owner only — RLS returns nothing to
// Supervisor and QA). The formulas are in batchCosting.ts; this file only gathers the inputs:
// materials & kg from charge lines, actuals from heat output, standards from Master Admin, and the
// per-batch values the Plant Head enters.
import { supabase } from './supabaseClient'
import { insertIdempotent } from './offlineQueueSync'
import {
  COSTING_ELEMENTS,
  computeCostingSheet,
  type Composition,
  type CostingLineInput,
  type CostingSheetInput,
  type CostingSheetResult,
  type ProcessTargets,
  type RateMode,
} from './batchCosting'
import type { AppUser } from '../types/auth'
import type { AtrIssue } from './costingIssues'
import type { ChargeLine, Heat } from '../types/heat'
import type { HeatOutput } from '../types/output'
import type { GradeSpecRow } from '../types/masterAdmin'

const furnace = () => supabase.schema('furnace')
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))

// ---------------------------------------------------------------------------
// Standards (blue)
// ---------------------------------------------------------------------------

export interface CostingStandards {
  manpower_per_kg: number
  consumables_per_kg: number
  electrical_per_kg: number
  transport_per_kg: number
  fuel_target_per_kg: number
  manpower_target_per_kg: number
  consumables_target_per_kg: number
  electrical_target_per_kg: number
  transport_target_per_kg: number
  lshs_rate_per_litre: number | null
  png_rate_per_scm: number | null
  good_dross_credit_per_kg: number
  mix_dross_credit_per_kg: number
  iron_credit_per_kg: number
  output_variance_alert_pct: number
  updated_at: string | null
}

export const COSTING_STANDARD_NUMBER_FIELDS = [
  'manpower_per_kg',
  'consumables_per_kg',
  'electrical_per_kg',
  'transport_per_kg',
  'fuel_target_per_kg',
  'manpower_target_per_kg',
  'consumables_target_per_kg',
  'electrical_target_per_kg',
  'transport_target_per_kg',
  'lshs_rate_per_litre',
  'png_rate_per_scm',
  'good_dross_credit_per_kg',
  'mix_dross_credit_per_kg',
  'iron_credit_per_kg',
  'output_variance_alert_pct',
] as const

export async function fetchCostingStandards(): Promise<CostingStandards> {
  const { data, error } = await furnace().from('costing_standards').select('*').eq('id', 1).maybeSingle()
  if (error) throw error
  const row = (data ?? {}) as Record<string, unknown>
  const out = { updated_at: (row.updated_at as string) ?? null } as CostingStandards
  for (const f of COSTING_STANDARD_NUMBER_FIELDS) {
    const v = num(row[f])
    ;(out as unknown as Record<string, number | null>)[f] =
      f === 'lshs_rate_per_litre' || f === 'png_rate_per_scm' ? v : (v ?? 0)
  }
  return out
}

export async function updateCostingStandards(user: AppUser, patch: Partial<CostingStandards>): Promise<void> {
  const { updated_at: _ignored, ...rest } = patch
  void _ignored
  const { error } = await furnace()
    .from('costing_standards')
    .update({ ...rest, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq('id', 1)
  if (error) throw error
}

export interface MaterialStandard {
  material_code: string
  material_name: string
  /** false = retired material: still costed on old heats, hidden from the Material Standards list. */
  active: boolean
  composition: Composition
  dross_pct: number
  iron_pct: number
  melt_loss_pct: number
  has_loss_standard: boolean
  has_composition: boolean
}

const emptyComposition = (): Composition =>
  Object.fromEntries(COSTING_ELEMENTS.map((e) => [e, 0])) as Composition

export async function fetchMaterialStandards(): Promise<MaterialStandard[]> {
  const [materials, comps, losses] = await Promise.all([
    furnace().from('materials').select('code,name,active').order('code'),
    furnace().from('material_std_composition').select('material_code,element,std_pct'),
    furnace().from('material_loss_standards').select('*'),
  ])
  for (const r of [materials, comps, losses]) if (r.error) throw r.error

  const byCode = new Map<string, MaterialStandard>()
  for (const m of (materials.data ?? []) as Array<{ code: string; name: string; active: boolean }>) {
    byCode.set(m.code, {
      material_code: m.code,
      material_name: m.name,
      active: m.active,
      composition: emptyComposition(),
      dross_pct: 0,
      iron_pct: 0,
      melt_loss_pct: 0,
      has_loss_standard: false,
      has_composition: false,
    })
  }
  for (const c of (comps.data ?? []) as Array<{ material_code: string; element: string; std_pct: number }>) {
    const std = byCode.get(c.material_code)
    const el = c.element.trim().toUpperCase() as keyof Composition
    if (std && (COSTING_ELEMENTS as readonly string[]).includes(el)) {
      std.composition[el] = Number(c.std_pct)
      std.has_composition = true
    }
  }
  for (const l of (losses.data ?? []) as Array<Record<string, unknown>>) {
    const std = byCode.get(l.material_code as string)
    if (!std) continue
    std.dross_pct = Number(l.dross_pct)
    std.iron_pct = Number(l.iron_pct)
    std.melt_loss_pct = Number(l.melt_loss_pct)
    std.has_loss_standard = true
  }
  return [...byCode.values()]
}

/**
 * Saves only the loss % (dross / iron / melt loss) of materials, e.g. typed on a costing sheet for a
 * material that had none yet (owner decision, Dec 2026: loss % is compulsory when pricing a batch).
 * Composition is left untouched.
 */
export async function saveLossStandards(
  user: AppUser,
  rows: Array<{ material_code: string; dross_pct: number; iron_pct: number; melt_loss_pct: number }>,
): Promise<void> {
  if (rows.length === 0) return
  const { error } = await furnace()
    .from('material_loss_standards')
    .upsert(
      rows.map((r) => ({ ...r, updated_by: user.id, updated_at: new Date().toISOString() })),
      { onConflict: 'material_code' },
    )
  if (error) throw error
}

export async function saveMaterialStandards(user: AppUser, rows: MaterialStandard[]): Promise<void> {
  if (rows.length === 0) return
  // Older rows may spell an element in mixed case ("Si"). Reuse the existing spelling so the
  // upsert updates that row instead of adding a second one for the same element.
  const codes = rows.map((r) => r.material_code)
  const { data: existing, error: readError } = await furnace()
    .from('material_std_composition')
    .select('material_code,element')
    .in('material_code', codes)
  if (readError) throw readError
  const spelling = new Map<string, string>()
  for (const e of (existing ?? []) as Array<{ material_code: string; element: string }>) {
    spelling.set(`${e.material_code}|${e.element.trim().toUpperCase()}`, e.element)
  }
  const compRows = rows.flatMap((r) =>
    COSTING_ELEMENTS.map((element) => ({
      material_code: r.material_code,
      element: spelling.get(`${r.material_code}|${element}`) ?? element,
      std_pct: r.composition[element],
    })),
  )
  const lossRows = rows.map((r) => ({
    material_code: r.material_code,
    dross_pct: r.dross_pct,
    iron_pct: r.iron_pct,
    melt_loss_pct: r.melt_loss_pct,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }))

  const { error: compError } = await furnace()
    .from('material_std_composition')
    .upsert(compRows, { onConflict: 'material_code,element' })
  if (compError) throw compError
  const { error: lossError } = await furnace()
    .from('material_loss_standards')
    .upsert(lossRows, { onConflict: 'material_code' })
  if (lossError) throw lossError
}

// ---------------------------------------------------------------------------
// The sheet (red values + per-batch blue overrides)
// ---------------------------------------------------------------------------

export interface StoredCostingLine {
  material_code: string
  rate_mode: RateMode
  rate_value: number | null
  composition: Composition
  dross_pct: number
  std_dross_pct: number
  iron_pct: number
  melt_loss_pct: number
}

export interface CostingSheetRecord {
  id: string | null
  heat_id: string
  current_rate: number | null
  selling_price: number | null
  lshs_litres: number | null
  lshs_rate: number | null
  png_scm: number | null
  png_rate: number | null
  manpower_per_kg: number
  consumables_per_kg: number
  electrical_per_kg: number
  transport_per_kg: number
  targets: ProcessTargets
  good_dross_credit: number
  mix_dross_credit: number
  iron_credit: number
  mix_dross_kg: number | null
  lines: StoredCostingLine[]
  status: 'draft' | 'complete'
  final_cost_per_kg: number | null
  savings_per_kg: number | null
  output_variance_pct: number | null
  fuel_per_kg: number | null
  prepared_by: string | null
  completed_at: string | null
  updated_at: string | null
  // Owner-set premium over the current rate; selling price = current rate + premium (database).
  premium_per_kg: number | null
  premium_requested: number | null
  premium_request_note: string | null
  premium_requested_at: string | null
  acknowledged_by: string | null
  acknowledged_at: string | null
  ack_note: string | null
  // Action Taken Report (migration 46): the out-of-range figures, listed together, and one
  // report written by the Plant Head covering all of them.
  atr_issues: AtrIssue[]
  atr_text: string | null
  atr_by: string | null
  atr_at: string | null
}

function rowToSheet(row: Record<string, unknown>): CostingSheetRecord {
  return {
    id: row.id as string,
    heat_id: row.heat_id as string,
    current_rate: num(row.current_rate),
    selling_price: num(row.selling_price),
    lshs_litres: num(row.lshs_litres),
    lshs_rate: num(row.lshs_rate),
    png_scm: num(row.png_scm),
    png_rate: num(row.png_rate),
    manpower_per_kg: Number(row.manpower_per_kg),
    consumables_per_kg: Number(row.consumables_per_kg),
    electrical_per_kg: Number(row.electrical_per_kg),
    transport_per_kg: Number(row.transport_per_kg),
    targets: row.targets as ProcessTargets,
    good_dross_credit: Number(row.good_dross_credit),
    mix_dross_credit: Number(row.mix_dross_credit),
    iron_credit: Number(row.iron_credit),
    mix_dross_kg: num(row.mix_dross_kg),
    lines: (row.lines ?? []) as StoredCostingLine[],
    status: row.status as 'draft' | 'complete',
    final_cost_per_kg: num(row.final_cost_per_kg),
    savings_per_kg: num(row.savings_per_kg),
    output_variance_pct: num(row.output_variance_pct),
    fuel_per_kg: num(row.fuel_per_kg),
    prepared_by: (row.prepared_by as string) ?? null,
    completed_at: (row.completed_at as string) ?? null,
    updated_at: (row.updated_at as string) ?? null,
    premium_per_kg: num(row.premium_per_kg),
    premium_requested: num(row.premium_requested),
    premium_request_note: (row.premium_request_note as string) ?? null,
    premium_requested_at: (row.premium_requested_at as string) ?? null,
    acknowledged_by: (row.acknowledged_by as string) ?? null,
    acknowledged_at: (row.acknowledged_at as string) ?? null,
    ack_note: (row.ack_note as string) ?? null,
    atr_issues: (row.atr_issues as AtrIssue[] | null) ?? [],
    atr_text: (row.atr_text as string) ?? null,
    atr_by: (row.atr_by as string) ?? null,
    atr_at: (row.atr_at as string) ?? null,
  }
}

export async function fetchCostingSheets(): Promise<CostingSheetRecord[]> {
  const { data, error } = await furnace().from('batch_costing_sheets').select('*')
  if (error) throw error
  return (data ?? []).map((r) => rowToSheet(r as Record<string, unknown>))
}

export async function fetchCostingSheet(heatId: string): Promise<CostingSheetRecord | null> {
  const { data, error } = await furnace().from('batch_costing_sheets').select('*').eq('heat_id', heatId).maybeSingle()
  if (error) throw error
  return data ? rowToSheet(data as Record<string, unknown>) : null
}

// A fresh sheet: every blue value pre-filled from the standards, every red value empty.
export function newCostingSheet(heatId: string, s: CostingStandards, gradePremium: number | null = null): CostingSheetRecord {
  return {
    id: null,
    heat_id: heatId,
    current_rate: null,
    selling_price: null,
    lshs_litres: null,
    lshs_rate: s.lshs_rate_per_litre,
    png_scm: null,
    png_rate: s.png_rate_per_scm,
    manpower_per_kg: s.manpower_per_kg,
    consumables_per_kg: s.consumables_per_kg,
    electrical_per_kg: s.electrical_per_kg,
    transport_per_kg: s.transport_per_kg,
    targets: {
      fuel: s.fuel_target_per_kg,
      manpower: s.manpower_target_per_kg,
      consumables: s.consumables_target_per_kg,
      electrical: s.electrical_target_per_kg,
      transport: s.transport_target_per_kg,
    },
    good_dross_credit: s.good_dross_credit_per_kg,
    mix_dross_credit: s.mix_dross_credit_per_kg,
    iron_credit: s.iron_credit_per_kg,
    mix_dross_kg: null,
    lines: [],
    status: 'draft',
    final_cost_per_kg: null,
    savings_per_kg: null,
    output_variance_pct: null,
    fuel_per_kg: null,
    prepared_by: null,
    completed_at: null,
    updated_at: null,
    premium_per_kg: gradePremium,
    premium_requested: null,
    premium_request_note: null,
    premium_requested_at: null,
    acknowledged_by: null,
    acknowledged_at: null,
    ack_note: null,
    atr_issues: [],
    atr_text: null,
    atr_by: null,
    atr_at: null,
  }
}

export function sellingPrice(sheet: Pick<CostingSheetRecord, 'current_rate' | 'premium_per_kg'>): number | null {
  return sheet.current_rate != null && sheet.premium_per_kg != null ? sheet.current_rate + sheet.premium_per_kg : null
}

// ---------------------------------------------------------------------------
// Premium per grade (Owner sets) and Owner acknowledgement
// ---------------------------------------------------------------------------

export async function fetchGradePremiums(): Promise<Map<string, number>> {
  const { data, error } = await furnace().from('grade_premiums').select('grade_code, premium_per_kg')
  if (error) throw error
  return new Map((data ?? []).map((r) => [String(r.grade_code), Number(r.premium_per_kg)]))
}

export async function saveGradePremium(user: AppUser, gradeCode: string, premium: number | null): Promise<void> {
  if (premium == null) {
    const { error } = await furnace().from('grade_premiums').delete().eq('grade_code', gradeCode)
    if (error) throw error
    return
  }
  const { error } = await furnace()
    .from('grade_premiums')
    .upsert({ grade_code: gradeCode, premium_per_kg: premium, updated_by: user.id, updated_at: new Date().toISOString() })
  if (error) throw error
}

// Plant Head asks for a different premium on this sheet; the Owner decides.
export async function requestPremium(user: AppUser, sheetId: string, premium: number, note: string): Promise<void> {
  const { error } = await furnace()
    .from('batch_costing_sheets')
    .update({
      premium_requested: premium,
      premium_request_note: note.trim() || null,
      premium_requested_by: user.id,
      premium_requested_at: new Date().toISOString(),
    })
    .eq('id', sheetId)
  if (error) throw error
}

// Owner sets the premium on a sheet (directly, or by approving / rejecting a request). Savings are
// recalculated with the stored final cost, so the sheet and the dashboard stay in step.
export async function setSheetPremium(sheet: CostingSheetRecord, premium: number | null): Promise<void> {
  if (sheet.id == null) throw new Error('Save the sheet first.')
  const selling = sellingPrice({ current_rate: sheet.current_rate, premium_per_kg: premium })
  const { error } = await furnace()
    .from('batch_costing_sheets')
    .update({
      premium_per_kg: premium,
      premium_requested: null,
      premium_request_note: null,
      premium_requested_by: null,
      premium_requested_at: null,
      savings_per_kg:
        sheet.status === 'complete' && selling != null && sheet.final_cost_per_kg != null
          ? selling - sheet.final_cost_per_kg
          : sheet.savings_per_kg,
    })
    .eq('id', sheet.id)
  if (error) throw error
}

export async function rejectPremiumRequest(sheetId: string): Promise<void> {
  const { error } = await furnace()
    .from('batch_costing_sheets')
    .update({ premium_requested: null, premium_request_note: null, premium_requested_by: null, premium_requested_at: null })
    .eq('id', sheetId)
  if (error) throw error
}

export async function acknowledgeSheet(user: AppUser, sheetId: string, note: string): Promise<void> {
  const { error } = await furnace()
    .from('batch_costing_sheets')
    .update({ acknowledged_by: user.id, acknowledged_at: new Date().toISOString(), ack_note: note.trim() || null })
    .eq('id', sheetId)
  if (error) throw error
}

// Where a sheet stands for the Owner: used by the costing list and the dashboard.
export type CostingStage = 'not_started' | 'draft' | 'waiting_owner' | 'acknowledged' | 'complete'
export function costingStage(sheet: CostingSheetRecord | undefined, ackRequired: boolean): CostingStage {
  if (!sheet) return 'not_started'
  if (sheet.status !== 'complete') return 'draft'
  if (sheet.acknowledged_at) return 'acknowledged'
  return ackRequired ? 'waiting_owner' : 'complete'
}

// One line per material actually charged (summed across charge lines). Values the Plant Head
// already set for this batch are kept; new materials start from the standard.
export function mergeLinesWithCharges(
  stored: StoredCostingLine[],
  charges: ChargeLine[],
  standards: MaterialStandard[],
): Array<StoredCostingLine & { kg: number; material_name: string }> {
  const kgByMaterial = new Map<string, number>()
  for (const c of charges) kgByMaterial.set(c.material_code, (kgByMaterial.get(c.material_code) ?? 0) + Number(c.net_kg))
  const storedBy = new Map(stored.map((l) => [l.material_code, l]))
  const stdBy = new Map(standards.map((s) => [s.material_code, s]))

  return [...kgByMaterial.entries()].map(([code, kg]) => {
    const std = stdBy.get(code)
    const keep = storedBy.get(code)
    const base: StoredCostingLine = keep ?? {
      material_code: code,
      rate_mode: 'fixed',
      rate_value: null,
      composition: { ...(std?.composition ?? emptyComposition()) },
      dross_pct: std?.dross_pct ?? 0,
      std_dross_pct: std?.dross_pct ?? 0,
      iron_pct: std?.iron_pct ?? 0,
      melt_loss_pct: std?.melt_loss_pct ?? 0,
    }
    return { ...base, kg, material_name: std?.material_name ?? code }
  })
}

export function requiredFromGrade(gradeCode: string, specs: GradeSpecRow[]): CostingSheetInput['required'] {
  const required: CostingSheetInput['required'] = {}
  for (const s of specs) {
    if (!s.active || s.grade_code !== gradeCode) continue
    const el = s.element.trim().toUpperCase()
    if ((COSTING_ELEMENTS as readonly string[]).includes(el)) {
      required[el as keyof Composition] = { min: Number(s.min_pct), max: Number(s.max_pct) }
    }
  }
  return required
}

export function buildCostingInput(
  sheet: CostingSheetRecord,
  lines: Array<StoredCostingLine & { kg: number; material_name: string }>,
  output: HeatOutput | null,
  required: CostingSheetInput['required'],
): CostingSheetInput {
  return {
    lines: lines.map(
      (l): CostingLineInput => ({
        material_code: l.material_code,
        material_name: l.material_name,
        kg: l.kg,
        composition: l.composition,
        dross_pct: l.dross_pct,
        std_dross_pct: l.std_dross_pct,
        iron_pct: l.iron_pct,
        melt_loss_pct: l.melt_loss_pct,
        rate_mode: l.rate_mode,
        rate_value: l.rate_value,
      }),
    ),
    required,
    current_rate: sheet.current_rate,
    selling_price: sellingPrice(sheet),
    lshs_litres: sheet.lshs_litres,
    lshs_rate: sheet.lshs_rate,
    png_scm: sheet.png_scm,
    png_rate: sheet.png_rate,
    process: {
      manpower: sheet.manpower_per_kg,
      consumables: sheet.consumables_per_kg,
      electrical: sheet.electrical_per_kg,
      transport: sheet.transport_per_kg,
    },
    targets: sheet.targets,
    good_dross_credit: sheet.good_dross_credit,
    mix_dross_credit: sheet.mix_dross_credit,
    iron_credit: sheet.iron_credit,
    finished_kg: output ? Number(output.ingot_kg) : null,
    slo_kg: output ? Number(output.rejection_kg ?? 0) : null,
    dross_kg: output ? Number(output.dross_kg) : null,
    mix_dross_kg: sheet.mix_dross_kg,
    iron_kg: output ? Number(output.iron_kg ?? 0) : null,
  }
}

function sheetPayload(sheet: CostingSheetRecord, lines: StoredCostingLine[]) {
  return {
    current_rate: sheet.current_rate,
    // The database recomputes selling price and keeps the Owner's premium for a Plant Head save.
    premium_per_kg: sheet.premium_per_kg,
    selling_price: sellingPrice(sheet),
    lshs_litres: sheet.lshs_litres,
    lshs_rate: sheet.lshs_rate,
    png_scm: sheet.png_scm,
    png_rate: sheet.png_rate,
    manpower_per_kg: sheet.manpower_per_kg,
    consumables_per_kg: sheet.consumables_per_kg,
    electrical_per_kg: sheet.electrical_per_kg,
    transport_per_kg: sheet.transport_per_kg,
    targets: sheet.targets,
    good_dross_credit: sheet.good_dross_credit,
    mix_dross_credit: sheet.mix_dross_credit,
    iron_credit: sheet.iron_credit,
    mix_dross_kg: sheet.mix_dross_kg,
    lines,
    atr_issues: sheet.atr_issues,
    atr_text: sheet.atr_text,
    atr_by: sheet.atr_by,
    atr_at: sheet.atr_at,
  }
}

// Saves the sheet. With `complete`, every red item must be filled (result.missing empty) and the
// key results are stored for the Owner's dashboard alerts and reports.
export async function saveCostingSheet(
  user: AppUser,
  sheet: CostingSheetRecord,
  lines: StoredCostingLine[],
  result: CostingSheetResult,
  complete: boolean,
): Promise<CostingSheetRecord> {
  if (complete && result.missing.length > 0) {
    throw new Error(`Still to fill in: ${result.missing.join(', ')}`)
  }
  const now = new Date().toISOString()
  // A completed sheet that is edited again keeps its stored results up to date.
  const storeResults = complete || sheet.status === 'complete'
  const payload = {
    ...sheetPayload(sheet, lines),
    status: complete ? 'complete' : sheet.status,
    final_cost_per_kg: storeResults ? result.final_cost_per_kg : sheet.final_cost_per_kg,
    savings_per_kg: storeResults ? result.savings_per_kg : sheet.savings_per_kg,
    output_variance_pct: storeResults ? result.output_variance_pct : sheet.output_variance_pct,
    fuel_per_kg: storeResults ? result.fuel_per_kg : sheet.fuel_per_kg,
    prepared_by: user.id,
    completed_at: complete ? now : sheet.completed_at,
    updated_at: now,
  }

  if (sheet.id == null) {
    const { row, error } = await insertIdempotent(furnace, 'batch_costing_sheets', {
      ...payload,
      heat_id: sheet.heat_id,
      idempotency_key: crypto.randomUUID(),
    })
    if (error || !row) throw error ?? new Error('Could not save the costing sheet.')
    return rowToSheet(row)
  }

  const { data, error } = await furnace().from('batch_costing_sheets').update(payload).eq('id', sheet.id).select('*').single()
  if (error) throw error
  return rowToSheet(data as Record<string, unknown>)
}

export function computeForHeat(
  sheet: CostingSheetRecord,
  lines: Array<StoredCostingLine & { kg: number; material_name: string }>,
  output: HeatOutput | null,
  heat: Heat,
  specs: GradeSpecRow[],
): CostingSheetResult {
  return computeCostingSheet(buildCostingInput(sheet, lines, output, requiredFromGrade(heat.grade_code, specs)))
}
