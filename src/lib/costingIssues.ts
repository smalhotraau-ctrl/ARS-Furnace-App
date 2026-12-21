import type { CostingSheetResult } from './batchCosting'
import type { CostingSheetRecord } from './costingSheetService'

// A costing figure outside its approved limit. Each one needs an Action Taken Report (ATR) line
// from the Plant Head before the sheet can be completed; the Owner reads it when acknowledging.
export interface CostingIssue {
  key: string
  en: string
  hi: string
}

// One figure listed in the Action Taken Report, worded as it was when the report was written.
export interface AtrIssue {
  key: string
  issue_en: string
  issue_hi: string
}

const f = (v: number) => v.toFixed(2)

export interface CostingIssueContext {
  /** Plant standard ₹/kg (Costing Standards). Manpower and transport are flagged only above these. */
  plantStandard: { manpower: number; transport: number } | null
  /** Charged materials with no loss % (dross / iron / melt loss) anywhere: expected output can't be worked out. */
  lossStandardMissing: string[]
}

// Rules (owner decision, Dec 2026, after reviewing the first 10 reports):
// - Manpower and transport: only when the heat's figure is ABOVE the plant standard (the standard
//   itself being above target is a known plant-wide gap, not a heat problem).
// - Consumables and electrical: above target, as before. Fuel: above target. Loss: always.
// - Composition: not in the report; Spectro is the composition check (it has its own exception).
// - Output: if any charged material has no loss %, the report says the standards are missing
//   (instead of comparing against a false 100% expected output); otherwise beyond the ± limit.
export function costingIssues(
  sheet: CostingSheetRecord,
  r: CostingSheetResult,
  outputAlertPct: number,
  ctx: CostingIssueContext,
): CostingIssue[] {
  const issues: CostingIssue[] = []

  if (ctx.lossStandardMissing.length > 0) {
    const names = ctx.lossStandardMissing.join(', ')
    issues.push({
      key: 'output',
      en: `Output can't be checked: loss % (dross, iron, melt loss) missing for ${names}. Fill them in Costing → Material Standards.`,
      hi: `आउटपुट जांच नहीं हो सकती: ${names} के लिए लॉस % (ड्रॉस, आयरन, मेल्ट लॉस) नहीं भरा। कॉस्टिंग → मटीरियल स्टैंडर्ड्स में भरें।`,
    })
  } else if (r.output_variance_pct != null && Math.abs(r.output_variance_pct) > outputAlertPct) {
    const sign = r.output_variance_pct > 0 ? '+' : ''
    issues.push({
      key: 'output',
      en: `Output ${sign}${f(r.output_variance_pct)}% vs expected (limit ±${outputAlertPct}%)`,
      hi: `आउटपुट अपेक्षित से ${sign}${f(r.output_variance_pct)}% (सीमा ±${outputAlertPct}%)`,
    })
  }

  const t = sheet.targets ?? ({} as CostingSheetRecord['targets'])
  if (r.fuel_per_kg != null && t.fuel != null && r.fuel_per_kg > t.fuel) {
    issues.push({
      key: 'fuel',
      en: `Fuel ₹${f(r.fuel_per_kg)}/kg, target ₹${f(t.fuel)}`,
      hi: `ईंधन ₹${f(r.fuel_per_kg)}/kg, लक्ष्य ₹${f(t.fuel)}`,
    })
  }
  const aboveStandard: Array<['manpower' | 'transport', number, string, string]> = [
    ['manpower', sheet.manpower_per_kg, 'Manpower', 'मैनपावर'],
    ['transport', sheet.transport_per_kg, 'Transport', 'ट्रांसपोर्ट'],
  ]
  for (const [k, actual, en, hi] of aboveStandard) {
    const standard = ctx.plantStandard?.[k]
    if (standard != null && Number(actual) > Number(standard)) {
      issues.push({
        key: k,
        en: `${en} ₹${f(Number(actual))}/kg, above plant standard ₹${f(Number(standard))}`,
        hi: `${hi} ₹${f(Number(actual))}/kg, प्लांट मानक ₹${f(Number(standard))} से अधिक`,
      })
    }
  }
  const process: Array<[keyof CostingSheetRecord['targets'], number, string, string]> = [
    ['consumables', sheet.consumables_per_kg, 'Consumables', 'कंज़्यूमेबल्स'],
    ['electrical', sheet.electrical_per_kg, 'Electrical', 'इलेक्ट्रिकल'],
  ]
  for (const [k, actual, en, hi] of process) {
    const target = t[k]
    if (target != null && Number(actual) > Number(target)) {
      issues.push({
        key: k,
        en: `${en} ₹${f(Number(actual))}/kg, target ₹${f(Number(target))}`,
        hi: `${hi} ₹${f(Number(actual))}/kg, लक्ष्य ₹${f(Number(target))}`,
      })
    }
  }

  if (r.savings_per_kg != null && r.savings_per_kg < 0) {
    issues.push({
      key: 'savings',
      en: `Loss: final cost ₹${f(-r.savings_per_kg)}/kg above selling price`,
      hi: `घाटा: अंतिम लागत बिक्री मूल्य से ₹${f(-r.savings_per_kg)}/kg अधिक`,
    })
  }
  return issues
}
