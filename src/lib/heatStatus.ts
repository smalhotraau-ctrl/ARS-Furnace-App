import type { CycleStage, CycleLogEntry, HeatStatus } from '../types/heat'

const STATUS_ORDER: HeatStatus[] = [
  'Planned',
  'Charging',
  'Melting',
  'Casting',
  'Awaiting Weighment',
  'Output Entered',
  'Closed',
  'Cancelled',
]

export function statusRank(status: HeatStatus): number {
  const rank = STATUS_ORDER.indexOf(status)
  return rank >= 0 ? rank : 0
}

export function heatStatusForCycleStage(stage: CycleStage): HeatStatus {
  switch (stage) {
    case 'preheating':
    case 'charging':
      return 'Charging'
    case 'melting':
    case 'drossing':
    case 'iron_removal':
    case 'alloying':
    case 'degassing':
      return 'Melting'
    case 'casting':
    case 'cleaning':
      return 'Casting'
    default:
      return 'Charging'
  }
}

export function deriveHeatStatus(
  current: HeatStatus,
  cycleEntries: CycleLogEntry[],
  hasChargeLines: boolean,
): HeatStatus {
  if (current === 'Closed' || current === 'Cancelled' || current === 'Output Entered') {
    return current
  }

  let derived: HeatStatus = current
  if (hasChargeLines && statusRank('Charging') > statusRank(derived)) {
    derived = 'Charging'
  }

  for (const entry of cycleEntries) {
    const fromStage = heatStatusForCycleStage(entry.stage)
    if (statusRank(fromStage) > statusRank(derived)) {
      derived = fromStage
    }
  }
  // Cleaning finished = cycle complete: the heat now waits for its weights.
  if (cycleEntries.some((e) => e.stage === 'cleaning' && e.finish_ts) && statusRank('Awaiting Weighment') > statusRank(derived)) {
    derived = 'Awaiting Weighment'
  }

  return derived
}

export function shouldAdvanceHeatStatus(current: HeatStatus, target: HeatStatus): boolean {
  if (current === 'Closed' || current === 'Cancelled' || current === 'Output Entered') {
    return false
  }
  return statusRank(target) > statusRank(current)
}

// Stages running now: the latest entry of each stage that has no finish time. An older duplicate
// left open (a double tap before Dec 2026) does not count once a later entry was finished.
export function runningStages(entries: CycleLogEntry[]): CycleLogEntry[] {
  const latest = new Map<string, CycleLogEntry>()
  for (const e of entries) {
    const prev = latest.get(e.stage)
    if (!prev || e.start_ts > prev.start_ts) latest.set(e.stage, e)
  }
  return [...latest.values()].filter((e) => !e.finish_ts)
}
