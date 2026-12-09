// Batch Costing Sheet — the formulas of the plant's "Heat Wise Batch Sheet" (F/PPC/02, Excel),
// in one place. Pure functions only: no database, no screen. Percentages are plain numbers
// (8 = 8%). Cell references in comments point at the Excel sheet this replaces.
//
// Red in the Excel = filled every batch (mandatory): materials & kg (from charge lines), rate per
// material, current rate, selling price, fuel used, actual output/dross/iron (from heat output).
// Blue = standards pre-filled from Master Admin that the Plant Head may change for one batch:
// composition, dross/iron/melt-loss %, process costs per kg, dross/iron credit rates.

export const COSTING_ELEMENTS = ['SI', 'FE', 'CU', 'MN', 'MG', 'ZN', 'NI', 'PB'] as const
export type CostingElement = (typeof COSTING_ELEMENTS)[number]
export type Composition = Record<CostingElement, number>

export const ELEMENT_LABEL: Record<CostingElement | 'AL', string> = {
  SI: 'Si', FE: 'Fe', CU: 'Cu', MN: 'Mn', MG: 'Mg', ZN: 'Zn', NI: 'Ni', PB: 'Pb', AL: 'Al',
}

// How the Plant Head prices a material for this batch: "Current rate − 10", "78% of current rate",
// or a fixed ₹/kg — the three forms used in column W of the sheet.
export type RateMode = 'relative' | 'percent' | 'fixed'

export interface CostingLineInput {
  material_code: string
  material_name: string
  kg: number // D — from the heat's charge lines
  composition: Composition // F–M (blue)
  dross_pct: number // Q (blue) — Plant Head may adjust after visual inspection
  std_dross_pct: number // the standard before any adjustment, for the dross assessment
  iron_pct: number // R (blue)
  melt_loss_pct: number // S (blue)
  rate_mode: RateMode
  rate_value: number | null // W (red)
}

export interface ProcessCosts {
  manpower: number
  consumables: number
  electrical: number
  transport: number
}

export interface ProcessTargets extends ProcessCosts {
  fuel: number
}

export interface CostingSheetInput {
  lines: CostingLineInput[]
  required: Partial<Record<CostingElement, { min: number; max: number }>> // grade spec (rows 5–6)
  current_rate: number | null // X32 (red) — aluminium scrap price for the day
  selling_price: number | null // X33 (red)
  lshs_litres: number | null // fuel (red) — LSHS / furnace oil
  lshs_rate: number | null
  png_scm: number | null // fuel (red) — PNG
  png_rate: number | null
  process: ProcessCosts // Z18–Z21 actual ₹/kg (blue)
  targets: ProcessTargets // AB column
  good_dross_credit: number // ₹/kg — was hidden inside N30 as 100
  mix_dross_credit: number // ₹/kg — Mix / MGR dross
  iron_credit: number // ₹/kg — was hidden inside N30 as 35
  finished_kg: number | null // D30 first part — finished ingots
  slo_kg: number | null // D30 second part — SLO / reject ingots
  dross_kg: number | null // H30 total
  mix_dross_kg: number | null // of which Mix / MGR (rest is good dross)
  iron_kg: number | null // K30
}

export type SpecStatus = 'ok' | 'low' | 'high' | 'spec_error' | 'no_spec'

export interface CostingLineResult extends CostingLineInput {
  input_pct: number // E
  aluminium_pct: number // N
  recovery_pct: number // T = 100 − (dross + iron + melt loss)
  expected_output_kg: number // U
  rate: number | null // W resolved to ₹/kg
  rate_after_recovery: number | null // X = W ÷ T
  cost: number | null // D × W
  expected_dross_std_kg: number
  expected_dross_kg: number
}

export interface CostingSheetResult {
  lines: CostingLineResult[]
  total_input_kg: number // D29
  expected_output_kg: number // U29
  expected_output_pct: number
  expected_composition: Record<CostingElement | 'AL', number> // row 29 / row 4
  spec: Record<CostingElement, SpecStatus>
  total_material_cost: number | null // W29
  output_kg: number | null // D30
  output_pct: number | null // E30
  output_variance_pct: number | null // actual output % − expected output %
  good_dross_kg: number | null
  dross_pct: number | null // G32
  iron_pct: number | null // K32
  burn_loss_kg: number | null // input − (output + dross + iron)
  burn_loss_pct: number | null // M32
  net_material_cost_per_kg: number | null // N30
  cost_without_dross_credit_per_kg: number | null // R30
  average_input_rate: number | null // U30
  rate_difference: number | null // T31
  fuel_per_kg: number | null // AA16 + AA17
  process_per_kg: number | null // AA22
  process_target_per_kg: number // AB22
  final_cost_per_kg: number | null // X31
  savings_per_kg: number | null // X34
  total_savings: number | null
  final_minus_current: number | null // X35
  expected_dross_std_kg: number
  expected_dross_kg: number
  dross_difference_kg: number | null // U50 = actual − expected (adjusted)
  missing: string[] // mandatory (red) items not yet filled in
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const n = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? 0 : v)

export function resolveRate(mode: RateMode, value: number | null, currentRate: number | null): number | null {
  if (value == null) return null
  if (mode === 'fixed') return value
  if (currentRate == null) return null
  return mode === 'relative' ? currentRate + value : (currentRate * value) / 100
}

function specStatus(value: number, range: { min: number; max: number } | undefined): SpecStatus {
  if (!range) return 'no_spec'
  if (range.min > range.max) return 'spec_error'
  if (value < range.min) return 'low'
  if (value > range.max) return 'high'
  return 'ok'
}

export function computeCostingSheet(input: CostingSheetInput): CostingSheetResult {
  const total_input_kg = sum(input.lines.map((l) => l.kg))
  const share = (kg: number) => (total_input_kg > 0 ? kg / total_input_kg : 0)

  const lines: CostingLineResult[] = input.lines.map((l) => {
    const recovery_pct = 100 - (l.dross_pct + l.iron_pct + l.melt_loss_pct)
    const rate = resolveRate(l.rate_mode, l.rate_value, input.current_rate)
    return {
      ...l,
      input_pct: share(l.kg) * 100,
      aluminium_pct: 100 - sum(COSTING_ELEMENTS.map((e) => l.composition[e])),
      recovery_pct,
      expected_output_kg: (l.kg * recovery_pct) / 100,
      rate,
      rate_after_recovery: rate != null && recovery_pct > 0 ? rate / (recovery_pct / 100) : null,
      cost: rate != null ? l.kg * rate : null,
      expected_dross_std_kg: (l.kg * l.std_dross_pct) / 100,
      expected_dross_kg: (l.kg * l.dross_pct) / 100,
    }
  })

  const expected_composition = {} as Record<CostingElement | 'AL', number>
  for (const e of COSTING_ELEMENTS) expected_composition[e] = sum(lines.map((l) => l.composition[e] * share(l.kg)))
  expected_composition.AL = sum(lines.map((l) => l.aluminium_pct * share(l.kg)))

  const spec = {} as Record<CostingElement, SpecStatus>
  for (const e of COSTING_ELEMENTS) spec[e] = specStatus(expected_composition[e], input.required[e])

  const expected_output_kg = sum(lines.map((l) => l.expected_output_kg))
  const allPriced = lines.length > 0 && lines.every((l) => l.cost != null)
  const total_material_cost = allPriced ? sum(lines.map((l) => l.cost as number)) : null

  const outputKnown = input.finished_kg != null
  const output_kg = outputKnown ? n(input.finished_kg) + n(input.slo_kg) : null
  const dross_kg = input.dross_kg
  const iron_kg = input.iron_kg
  const good_dross_kg = dross_kg != null ? dross_kg - n(input.mix_dross_kg) : null
  const pctOfInput = (kg: number | null) => (kg != null && total_input_kg > 0 ? (kg / total_input_kg) * 100 : null)
  const burn_loss_kg =
    output_kg != null && dross_kg != null && iron_kg != null ? total_input_kg - (output_kg + dross_kg + iron_kg) : null

  const perOutputKg = (amount: number | null) => (amount != null && output_kg ? amount / output_kg : null)
  const dross_credit =
    good_dross_kg != null && iron_kg != null
      ? good_dross_kg * input.good_dross_credit + n(input.mix_dross_kg) * input.mix_dross_credit + iron_kg * input.iron_credit
      : null
  const net_material_cost_per_kg =
    total_material_cost != null && dross_credit != null ? perOutputKg(total_material_cost - dross_credit) : null
  const average_input_rate = total_material_cost != null && total_input_kg > 0 ? total_material_cost / total_input_kg : null

  const fuelUsed = n(input.lshs_litres) > 0 || n(input.png_scm) > 0
  const fuelCost = n(input.lshs_litres) * n(input.lshs_rate) + n(input.png_scm) * n(input.png_rate)
  const fuel_per_kg = fuelUsed ? perOutputKg(fuelCost) : null
  const otherProcess = input.process.manpower + input.process.consumables + input.process.electrical + input.process.transport
  const process_per_kg = fuel_per_kg != null ? fuel_per_kg + otherProcess : null
  const t = input.targets
  const process_target_per_kg = t.fuel + t.manpower + t.consumables + t.electrical + t.transport

  const final_cost_per_kg =
    net_material_cost_per_kg != null && process_per_kg != null ? net_material_cost_per_kg + process_per_kg : null
  const savings_per_kg = final_cost_per_kg != null && input.selling_price != null ? input.selling_price - final_cost_per_kg : null

  const expected_output_pct = total_input_kg > 0 ? (expected_output_kg / total_input_kg) * 100 : 0
  const output_pct = pctOfInput(output_kg)
  const expected_dross_kg = sum(lines.map((l) => l.expected_dross_kg))

  const missing: string[] = []
  if (lines.length === 0) missing.push('Materials charged')
  for (const l of lines) if (l.rate_value == null) missing.push(`Rate for ${l.material_name}`)
  if (input.current_rate == null) missing.push('Current rate')
  // Selling price = current rate + the Owner's premium; a missing premium never blocks the
  // Plant Head (savings show once the Owner sets it).
  if (!fuelUsed) missing.push('Fuel used (LSHS litres or PNG SCM)')
  if (n(input.lshs_litres) > 0 && input.lshs_rate == null) missing.push('LSHS rate')
  if (n(input.png_scm) > 0 && input.png_rate == null) missing.push('PNG rate')
  if (!outputKnown || dross_kg == null || iron_kg == null) missing.push('Heat output (ingots, dross, iron)')

  return {
    lines,
    total_input_kg,
    expected_output_kg,
    expected_output_pct,
    expected_composition,
    spec,
    total_material_cost,
    output_kg,
    output_pct,
    output_variance_pct: output_pct != null ? output_pct - expected_output_pct : null,
    good_dross_kg,
    dross_pct: pctOfInput(dross_kg),
    iron_pct: pctOfInput(iron_kg),
    burn_loss_kg,
    burn_loss_pct: pctOfInput(burn_loss_kg),
    net_material_cost_per_kg,
    cost_without_dross_credit_per_kg: perOutputKg(total_material_cost),
    average_input_rate,
    rate_difference:
      net_material_cost_per_kg != null && average_input_rate != null ? net_material_cost_per_kg - average_input_rate : null,
    fuel_per_kg,
    process_per_kg,
    process_target_per_kg,
    final_cost_per_kg,
    savings_per_kg,
    total_savings: savings_per_kg != null && output_kg != null ? savings_per_kg * output_kg : null,
    final_minus_current:
      final_cost_per_kg != null && input.current_rate != null ? final_cost_per_kg - input.current_rate : null,
    expected_dross_std_kg: sum(lines.map((l) => l.expected_dross_std_kg)),
    expected_dross_kg,
    dross_difference_kg: dross_kg != null ? dross_kg - expected_dross_kg : null,
    missing,
  }
}
