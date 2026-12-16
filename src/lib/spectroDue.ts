import { withFallback } from './safeLookup'
// When Spectro samples are due for a heat — reminders only, nothing is ever blocked (owner
// decision, Dec 2026; hard stops may come in a later version).
//   Process sample: due once Melting is finished.
//   Final sample:   due before Casting starts. Casting started with no Final report = missed.
import type { CycleLogEntry, Heat } from '../types/heat'
import type { SpectroReport } from '../types/spectro'

export type SpectroDueState = 'not_yet' | 'process_due' | 'final_due' | 'final_missed' | 'done'

export function spectroDueState(heat: Pick<Heat, 'status'>, cycle: CycleLogEntry[], reports: SpectroReport[]): SpectroDueState {
  const hasFinal = reports.some((r) => r.report_type === 'final')
  if (hasFinal) return 'done'
  const castingStarted = cycle.some((e) => e.stage === 'casting')
  const pastCasting = castingStarted || ['Awaiting Weighment', 'Output Entered', 'Closed'].includes(heat.status)
  if (pastCasting) return 'final_missed'
  const meltingFinished = cycle.some((e) => e.stage === 'melting' && e.finish_ts)
  if (!meltingFinished) return 'not_yet'
  return reports.some((r) => r.report_type === 'process') ? 'final_due' : 'process_due'
}

export const SPECTRO_DUE_LABEL: Record<SpectroDueState, { en: string; hi: string; tone: 'amber' | 'red' | 'green' | 'slate' }> = withFallback({
  not_yet: { en: 'No sample due yet', hi: 'अभी सैंपल नहीं', tone: 'slate' },
  process_due: { en: 'Process sample due (melting finished)', hi: 'प्रोसेस सैंपल बाकी (पिघलना पूरा)', tone: 'amber' },
  final_due: { en: 'Final sample due before casting', hi: 'कास्टिंग से पहले फाइनल सैंपल बाकी', tone: 'amber' },
  final_missed: { en: 'Final sample missed (casting started)', hi: 'फाइनल सैंपल छूटा (कास्टिंग शुरू)', tone: 'red' },
  done: { en: 'Final report recorded', hi: 'फाइनल रिपोर्ट दर्ज', tone: 'green' },
}, { en: 'Sample status unknown', hi: 'सैंपल स्थिति अज्ञात', tone: 'slate' })

export const TONE_CLASS = {
  amber: 'bg-amber-950/40 text-amber-200 border-amber-500/40',
  red: 'bg-red-950/40 text-red-200 border-red-500/40',
  green: 'bg-emerald-950/40 text-emerald-200 border-emerald-500/40',
  slate: 'bg-slate-800/60 text-slate-300 border-slate-700',
} as const
