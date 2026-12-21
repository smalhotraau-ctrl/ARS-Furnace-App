const MONTH_LETTERS = 'ABCDEFGHIJKL'

export function monthLetter(date: Date): string {
  return MONTH_LETTERS[date.getMonth()] ?? 'A'
}

export function formatHeatNo(furnaceLetter: string, startDate: Date, sequence: number): string {
  const letter = furnaceLetter.toUpperCase()
  const month = monthLetter(startDate)
  const year = String(startDate.getFullYear()).slice(-2)
  const seqStr =
    sequence > 99 ? String(sequence).padStart(3, '0') : String(sequence).padStart(2, '0')
  return `${letter}${month}${year}-${seqStr}`
}

export function pendingSyncHeatNo(localId: string): string {
  return `PENDING-SYNC-${localId}`
}

export function isPendingSyncHeatNo(heatNo: string): boolean {
  return heatNo.startsWith('PENDING-SYNC-')
}

// Every heat number has one style (owner decision, Dec 2026): furnace letter + month letter + year,
// a dash, then the heat's number in 2 or 3 digits, e.g. AL26-07. Only the number part may change.
export const HEAT_NO_PATTERN = /^[A-Z]{2}[0-9]{2}-[0-9]{2,3}$/

/** Prefix + the typed number -> full heat number (pads 7 to 07), or null if the number isn't 1–999. */
export function heatNoFromNumber(prefix: string, typed: string): string | null {
  const digits = typed.trim()
  if (!/^[0-9]{1,3}$/.test(digits)) return null
  const n = Number(digits)
  if (n < 1) return null
  return `${prefix}${n > 99 ? String(n).padStart(3, '0') : String(n).padStart(2, '0')}`
}

/** The part before the number, e.g. "AL26-" from "AL26-07"; null if the heat number is off-format. */
export function prefixOfHeatNo(heatNo: string): string | null {
  return HEAT_NO_PATTERN.test(heatNo) ? heatNo.slice(0, heatNo.lastIndexOf('-') + 1) : null
}

export function heatNoPrefix(furnaceLetter: string, startDate: Date): string {
  const year = String(startDate.getFullYear()).slice(-2)
  return `${furnaceLetter.toUpperCase()}${monthLetter(startDate)}${year}-`
}

export function parseSequenceFromHeatNo(heatNo: string, prefix: string): number | null {
  if (!heatNo.startsWith(prefix)) return null
  const seqPart = heatNo.slice(prefix.length)
  const seq = parseInt(seqPart, 10)
  return Number.isNaN(seq) ? null : seq
}

export function nextSequenceFromHeatNos(heatNos: string[], prefix: string): number {
  const sequences = heatNos
    .map((no) => parseSequenceFromHeatNo(no, prefix))
    .filter((seq): seq is number => seq != null)
  return sequences.length > 0 ? Math.max(...sequences) + 1 : 1
}
