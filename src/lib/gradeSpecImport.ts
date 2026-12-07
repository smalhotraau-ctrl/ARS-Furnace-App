// Bulk grade-spec entry from Excel / CSV / pasted cells (Master Admin → Grade Specs → Upload).
//
// Layout: one row per grade, one column per element — the way customer spec sheets are usually
// kept. First column is the grade code; every other header is an element symbol (a trailing "%"
// is ignored). Each cell is the allowed range for that element:
//   "7.5-9.5"  → min 7.5, max 9.5        "1.3" / "≤1.3" / "<1.3" / "1.3 max" → min 0, max 1.3
//   "≥0.15" / "0.15 min" → min 0.15, max 100        blank / "-" → element not in this grade
// Nothing is written here: this only turns cells into grade specs plus a per-row status that the
// preview shows before anything is saved.
import type { GradeSpecCreatePayload, GradeSpecElementInput } from '../types/masterAdmin'

export type ImportRowStatus = 'new' | 'exists' | 'error'

export interface GradeImportRow {
  line: number
  grade_code: string
  elements: GradeSpecElementInput[]
  status: ImportRowStatus
  problems: string[]
}

export const GRADE_TEMPLATE_HEADER = ['Grade', 'Si', 'Fe', 'Cu', 'Mn', 'Mg', 'Zn', 'Ni', 'Pb', 'Sn', 'Ti', 'Cr']
export const GRADE_TEMPLATE_EXAMPLE = ['ADC12-EXAMPLE', '9.6-12', '1.3', '1.5-3.5', '0.5', '0.3', '1.0', '0.5', '', '', '', '']

const NUM = String.raw`(\d+(?:[.,]\d+)?)`

function toNumber(text: string): number {
  return Number(text.replace(',', '.'))
}

// Returns null for "not specified", a range, or an error message.
export function parseRangeCell(raw: unknown): GradeSpecElementInput | null | string {
  const text = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/%/g, '')
  if (text === '' || text === '-' || text === '–' || text === 'na' || text === 'n/a') return null

  let m = text.match(new RegExp(`^${NUM} ?(?:-|–|to) ?${NUM}$`))
  if (m) return { element: '', min_pct: toNumber(m[1]), max_pct: toNumber(m[2]) }

  m = text.match(new RegExp(`^(?:≤|<=|<|max\\.? ?)${NUM}$`)) ?? text.match(new RegExp(`^${NUM} ?max\\.?$`))
  if (m) return { element: '', min_pct: 0, max_pct: toNumber(m[1]) }

  m = text.match(new RegExp(`^(?:≥|>=|>|min\\.? ?)${NUM}$`)) ?? text.match(new RegExp(`^${NUM} ?min\\.?$`))
  if (m) return { element: '', min_pct: toNumber(m[1]), max_pct: 100 }

  m = text.match(new RegExp(`^${NUM}$`))
  if (m) return { element: '', min_pct: 0, max_pct: toNumber(m[1]) }

  return `"${String(raw).trim()}" is not a number or range`
}

function normalizeElement(header: unknown): string {
  return String(header ?? '')
    .replace(/%/g, '')
    .replace(/\(.*?\)/g, '')
    .trim()
    .toUpperCase()
}

// Tab-separated text, as produced by copying cells in Excel / Google Sheets.
export function cellsFromPastedText(text: string): string[][] {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => (line.includes('\t') ? line.split('\t') : line.split(',')))
}

export function parseGradeSheet(cells: unknown[][], existingActiveGrades: Set<string>): GradeImportRow[] {
  const rows = cells.filter((r) => r.some((c) => String(c ?? '').trim() !== ''))
  if (rows.length < 2) return []

  const header = rows[0].map(normalizeElement)
  const seen = new Set<string>()
  const result: GradeImportRow[] = []

  rows.slice(1).forEach((row, index) => {
    const line = index + 2
    const grade_code = String(row[0] ?? '').trim().toUpperCase()
    const problems: string[] = []
    const elements: GradeSpecElementInput[] = []

    if (!grade_code) problems.push('Grade code is empty')

    for (let col = 1; col < header.length; col++) {
      const element = header[col]
      if (!element) continue
      const parsed = parseRangeCell(row[col])
      if (parsed == null) continue
      if (typeof parsed === 'string') {
        problems.push(`${element}: ${parsed}`)
        continue
      }
      if (parsed.min_pct > parsed.max_pct) problems.push(`${element}: minimum is above maximum`)
      else if (parsed.max_pct > 100) problems.push(`${element}: above 100%`)
      else elements.push({ ...parsed, element })
    }

    if (grade_code && elements.length === 0 && problems.length === 0) problems.push('No element values filled in')
    if (grade_code && seen.has(grade_code)) problems.push('Same grade appears twice in this file')

    let status: ImportRowStatus = problems.length > 0 ? 'error' : 'new'
    if (status === 'new' && existingActiveGrades.has(grade_code)) {
      status = 'exists'
      problems.push('Already in the app — skipped. A changed spec needs a new grade code.')
    }

    if (grade_code) seen.add(grade_code)
    result.push({ line, grade_code, elements, status, problems })
  })

  return result
}

export function toCreatePayloads(rows: GradeImportRow[]): GradeSpecCreatePayload[] {
  return rows
    .filter((r) => r.status === 'new')
    .map((r) => ({ grade_code: r.grade_code, elements: r.elements, supersedes_grade_code: null }))
}
