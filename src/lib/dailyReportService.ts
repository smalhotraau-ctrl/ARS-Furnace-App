import { supabase } from './supabaseClient'

// Admin-only daily report (owner decision, 25 Dec 2026). One report per day, 12 am to 12 am India
// time; a heat counts on the day its Cleaning finished. Past days come back as a saved copy that
// never changes; today is live.

export interface DailyHeat {
  heatNo: string
  furnace: string
  grade: string | null
  startedBy: string | null
  finishedBy: string | null
  cycleHours: number | null
  chargedKg: number
  ingotKg: number | null
  drossKg: number | null
  costPerKg: number | null
  sellPerKg: number | null
  margin: number | null
  castWeighed: boolean
  castSkipReason: string | null
  fuelLitres: number | null
  pngScm: number | null
  operators: number | null
  temps: number
  spectro: number
}

export interface DailyReport {
  day: string
  live: boolean
  madeAt: string
  heatsStarted: number
  heats: DailyHeat[]
  materials: { name: string; kg: number }[]
  trucks: { count: number; kg: number }
  iqcLots: { count: number; kg: number }
  billsChecked: { count: number; value: number; grns: string[] }
  breakdowns: { machine: string; problem: string; status: string }[]
  machineChecks: number
  gatePasses: number
  indents: number
  dispatches: { count: number; kg: number }
  open: { weightsPending: number; verifyPending: number; costingToAck: number; trucksWaitingIqc: number }
}

export async function fetchDailyReport(day: string): Promise<DailyReport> {
  const { data, error } = await supabase.schema('common').rpc('daily_report', { p_day: day })
  if (error) throw error
  return data as DailyReport
}

/** Today's date in India as YYYY-MM-DD. */
export function todayIst(now = Date.now()): string {
  return new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10)
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The day's totals, worked out from the heats so every figure on screen is a real sum. */
export function dailyTotals(r: DailyReport) {
  const charged = r.heats.reduce((a, h) => a + h.chargedKg, 0)
  const weighed = r.heats.filter((h) => h.ingotKg != null)
  const ingot = weighed.reduce((a, h) => a + (h.ingotKg ?? 0), 0)
  const dross = weighed.reduce((a, h) => a + (h.drossKg ?? 0), 0)
  const chargedWeighed = weighed.reduce((a, h) => a + h.chargedKg, 0)
  const costed = r.heats.filter((h) => h.margin != null && h.ingotKg != null && h.costPerKg != null)
  const costedIngot = costed.reduce((a, h) => a + (h.ingotKg ?? 0), 0)
  return {
    charged,
    ingot,
    dross,
    weighedHeats: weighed.length,
    yieldPct: chargedWeighed > 0 ? (ingot / chargedWeighed) * 100 : null,
    drossPct: chargedWeighed > 0 ? (dross / chargedWeighed) * 100 : null,
    margin: costed.length ? costed.reduce((a, h) => a + (h.margin ?? 0), 0) : null,
    costedHeats: costed.length,
    avgCost: costedIngot > 0 ? costed.reduce((a, h) => a + (h.costPerKg ?? 0) * (h.ingotKg ?? 0), 0) / costedIngot : null,
    avgCycle: r.heats.filter((h) => h.cycleHours != null).length
      ? r.heats.reduce((a, h) => a + (h.cycleHours ?? 0), 0) / r.heats.filter((h) => h.cycleHours != null).length
      : null,
    fuelLitres: r.heats.reduce((a, h) => a + (h.fuelLitres ?? 0), 0),
    fuelHeats: r.heats.filter((h) => h.fuelLitres != null || h.pngScm != null).length,
    castWeighed: r.heats.filter((h) => h.castWeighed).length,
    operatorsEntered: r.heats.filter((h) => h.operators != null).length,
    temps: r.heats.reduce((a, h) => a + h.temps, 0),
    spectro: r.heats.reduce((a, h) => a + h.spectro, 0),
  }
}
