import { COSTING_ELEMENTS, ELEMENT_LABEL, type CostingSheetResult } from './batchCosting'
import type { CostingSheetRecord } from './costingSheetService'

// A costing figure outside its approved limit. Each one needs an Action Taken Report (ATR) line
// from the Plant Head before the sheet can be completed; the Owner reads it when acknowledging.
export interface CostingIssue {
  key: string
  en: string
  hi: string
}

export interface AtrEntry {
  key: string
  issue_en: string
  issue_hi: string
  action: string
}

const f = (v: number) => v.toFixed(2)

export function costingIssues(sheet: CostingSheetRecord, r: CostingSheetResult, outputAlertPct: number): CostingIssue[] {
  const issues: CostingIssue[] = []

  if (r.output_variance_pct != null && Math.abs(r.output_variance_pct) > outputAlertPct) {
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
  const process: Array<[keyof CostingSheetRecord['targets'], number, string, string]> = [
    ['manpower', sheet.manpower_per_kg, 'Manpower', 'मैनपावर'],
    ['consumables', sheet.consumables_per_kg, 'Consumables', 'कंज़्यूमेबल्स'],
    ['electrical', sheet.electrical_per_kg, 'Electrical', 'इलेक्ट्रिकल'],
    ['transport', sheet.transport_per_kg, 'Transport', 'ट्रांसपोर्ट'],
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

  const out = COSTING_ELEMENTS.filter((e) => r.spec[e] === 'low' || r.spec[e] === 'high')
  if (out.length > 0) {
    const names = out.map((e) => ELEMENT_LABEL[e]).join(', ')
    issues.push({
      key: 'composition',
      en: `Composition outside grade range: ${names}`,
      hi: `संरचना ग्रेड सीमा से बाहर: ${names}`,
    })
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

// Issues still without a written action.
export function issuesWithoutAction(issues: CostingIssue[], atr: AtrEntry[]): CostingIssue[] {
  const done = new Map(atr.map((a) => [a.key, a.action.trim()]))
  return issues.filter((i) => !done.get(i.key))
}
