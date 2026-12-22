import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { COSTING_ELEMENTS, ELEMENT_LABEL, type CostingElement } from '../../lib/batchCosting'
import type { MaterialStandard } from '../../lib/costingSheetService'
import { cellsFromPastedText } from '../../lib/gradeSpecImport'
import { CostingNumber, fmt } from './CostingInputs'
import { useLanguage } from '../../context/LanguageContext'

// Per-material standards (blue in the Excel): composition + dross / iron / melt-loss %. These
// pre-fill every new Batch Costing Sheet; the Plant Head can still change them for one batch.
const LOSS_FIELDS = ['dross_pct', 'iron_pct', 'melt_loss_pct'] as const
const TEMPLATE_HEADER = ['Material', ...COSTING_ELEMENTS.map((e) => ELEMENT_LABEL[e]), 'Dross %', 'Iron %', 'Melt loss %']

function normalizeHeader(h: unknown): string {
  return String(h ?? '').replace(/%/g, '').trim().toUpperCase().replace(/\s+/g, ' ')
}

interface ImportOutcome {
  updated: MaterialStandard[]
  problems: string[]
}

function applySheet(cells: unknown[][], current: MaterialStandard[]): ImportOutcome {
  const rows = cells.filter((r) => r.some((c) => String(c ?? '').trim() !== ''))
  if (rows.length < 2) return { updated: [], problems: ['No rows found — the first row must be headings.'] }
  const header = rows[0].map(normalizeHeader)
  const col = (name: string) => header.indexOf(name)
  const elementCols = COSTING_ELEMENTS.map((e) => [e, col(e)] as const)
  const lossCols = { dross_pct: col('DROSS'), iron_pct: col('IRON'), melt_loss_pct: col('MELT LOSS') }

  const byKey = new Map<string, MaterialStandard>()
  for (const m of current) {
    byKey.set(m.material_code.toUpperCase(), m)
    byKey.set(m.material_name.toUpperCase(), m)
  }

  const updated: MaterialStandard[] = []
  const problems: string[] = []
  rows.slice(1).forEach((row, i) => {
    const name = String(row[0] ?? '').trim()
    const match = byKey.get(name.toUpperCase())
    if (!match) {
      problems.push(`Row ${i + 2}: "${name}" is not a material in the app — add it under Master Admin → Materials first.`)
      return
    }
    const next: MaterialStandard = { ...match, composition: { ...match.composition } }
    let bad = false
    const read = (index: number, label: string): number | undefined => {
      if (index < 0) return undefined
      const raw = String(row[index] ?? '').trim().replace(',', '.')
      if (raw === '') return 0
      const v = Number(raw)
      if (!Number.isFinite(v) || v < 0 || v > 100) {
        problems.push(`Row ${i + 2} (${name}): ${label} "${raw}" is not a % between 0 and 100.`)
        bad = true
        return undefined
      }
      return v
    }
    for (const [e, idx] of elementCols) {
      const v = read(idx, ELEMENT_LABEL[e])
      if (v !== undefined) next.composition[e] = v
    }
    for (const f of LOSS_FIELDS) {
      const v = read(lossCols[f], f.replace('_pct', '').replace('_', ' '))
      if (v !== undefined) next[f] = v
    }
    if (!bad) updated.push(next)
  })
  return { updated, problems }
}

export function MaterialStandardsSection({
  standards,
  onSave,
}: {
  standards: MaterialStandard[]
  onSave: (rows: MaterialStandard[]) => Promise<void>
}) {
  const { t } = useLanguage()
  const [rows, setRows] = useState(standards)
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [pasted, setPasted] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setRows(standards)
    setDirty(new Set())
  }, [standards])

  const missingCount = useMemo(() => rows.filter((r) => !r.has_composition || !r.has_loss_standard).length, [rows])

  function patch(code: string, change: (r: MaterialStandard) => MaterialStandard) {
    setRows((prev) => prev.map((r) => (r.material_code === code ? change(r) : r)))
    setDirty((prev) => new Set(prev).add(code))
  }

  function mergeImported(cells: unknown[][]) {
    const outcome = applySheet(cells, rows)
    setProblems(outcome.problems)
    if (outcome.updated.length > 0) {
      const byCode = new Map(outcome.updated.map((u) => [u.material_code, u]))
      setRows((prev) => prev.map((r) => byCode.get(r.material_code) ?? r))
      setDirty((prev) => {
        const next = new Set(prev)
        outcome.updated.forEach((u) => next.add(u.material_code))
        return next
      })
      setImporting(false)
    }
  }

  async function handleFile(file: File) {
    try {
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      mergeImported(XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' }))
    } catch {
      setProblems([t('Could not read this file. Use .xlsx, .xls or .csv.', 'यह फ़ाइल पढ़ी नहीं जा सकी। .xlsx, .xls या .csv का उपयोग करें।')])
    }
  }

  function downloadTemplate() {
    const data = [
      TEMPLATE_HEADER,
      ...rows.map((r) => [
        r.material_name,
        ...COSTING_ELEMENTS.map((e) => r.composition[e]),
        r.dross_pct,
        r.iron_pct,
        r.melt_loss_pct,
      ]),
    ]
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(data), 'Material Standards')
    XLSX.writeFile(book, 'Material_Standards.xlsx')
  }

  async function save() {
    setSaving(true)
    try {
      await onSave(rows.filter((r) => dirty.has(r.material_code)))
      setDirty(new Set())
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{t('Material standards', 'सामग्री मानक')}</h2>
          <p className="text-sm text-slate-400">
            {t(
              'Composition and dross / iron / melt loss % per material. Every new batch sheet starts from these; the Plant Manager can change them for one batch.',
              'हर सामग्री की संरचना व ड्रॉस / आयरन / मेल्ट लॉस %। हर नई बैच शीट इन्हीं से शुरू होती है; प्लांट मैनेजर एक बैच के लिए बदल सकते हैं।',
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={downloadTemplate} className="min-h-10 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200">
            ⬇ {t('Download as Excel', 'Excel डाउनलोड करें')}
          </button>
          <button type="button" onClick={() => setImporting((v) => !v)} className="min-h-10 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-on-accent">
            📄 {t('Upload from Excel', 'Excel से अपलोड')}
          </button>
        </div>
      </div>

      {missingCount > 0 && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-2 text-sm text-amber-100">
          {t(
            `${missingCount} materials have no standard yet. Tip: download as Excel, fill the blanks, upload it back.`,
            `${missingCount} सामग्री का मानक अभी नहीं है। सुझाव: Excel डाउनलोड करें, खाली भरें, वापस अपलोड करें।`,
          )}
        </p>
      )}

      {importing && (
        <div className="space-y-3 rounded-2xl border border-sky-500/40 bg-slate-900/60 p-4 text-sm text-slate-300">
          <p>
            {t(
              'One row per material (name or code in the first column), then Si … Pb, Dross %, Iron %, Melt loss %. Easiest: download as Excel above, edit it, upload it back.',
              'हर सामग्री की एक पंक्ति (पहले कॉलम में नाम या कोड), फिर Si … Pb, ड्रॉस %, आयरन %, मेल्ट लॉस %। आसान: ऊपर Excel डाउनलोड करें, बदलें, वापस अपलोड करें।',
            )}
          </p>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl bg-sky-500 px-4 font-semibold text-on-accent">
            📄 {t('Choose Excel / CSV file', 'Excel / CSV फ़ाइल चुनें')}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFile(f)
                e.target.value = ''
              }}
            />
          </label>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            rows={3}
            placeholder={t('…or paste cells copied from Excel (with the heading row)', '…या Excel से कॉपी सेल पेस्ट करें (शीर्षक पंक्ति सहित)')}
            className="w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 font-mono"
          />
          <button
            type="button"
            disabled={!pasted.trim()}
            onClick={() => mergeImported(cellsFromPastedText(pasted))}
            className="min-h-10 rounded-lg border border-sky-500/60 px-4 font-semibold text-sky-300 disabled:opacity-50"
          >
            {t('Read pasted cells', 'पेस्ट किए सेल पढ़ें')}
          </button>
        </div>
      )}

      {problems.length > 0 && (
        <ul className="list-disc space-y-1 rounded-xl border border-red-500/40 bg-red-950/30 py-2 pl-8 pr-4 text-sm text-red-200">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-700">
        <table className="min-w-full text-sm text-slate-200">
          <thead className="border-b border-slate-700 bg-slate-800/60">
            <tr>
              <th className="px-2 py-2 text-left text-xs font-semibold uppercase text-slate-400">{t('Material', 'सामग्री')}</th>
              {COSTING_ELEMENTS.map((e) => (
                <th key={e} className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">{ELEMENT_LABEL[e]}</th>
              ))}
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">Al</th>
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">{t('Dross %', 'ड्रॉस %')}</th>
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">{t('Iron %', 'आयरन %')}</th>
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">{t('Melt loss %', 'मेल्ट लॉस %')}</th>
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase text-slate-400">{t('Recovery %', 'रिकवरी %')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {rows.map((r) => {
              const al = 100 - COSTING_ELEMENTS.reduce((s, e) => s + r.composition[e], 0)
              const recovery = 100 - r.dross_pct - r.iron_pct - r.melt_loss_pct
              return (
                <tr key={r.material_code} className={dirty.has(r.material_code) ? 'bg-sky-950/30' : ''}>
                  <td className="whitespace-nowrap px-2 py-1.5 font-semibold text-slate-100">
                    {r.material_name}
                    {(!r.has_composition || !r.has_loss_standard) && !dirty.has(r.material_code) && (
                      <span className="ml-2 text-xs font-normal text-amber-300">{t('not set', 'सेट नहीं')}</span>
                    )}
                  </td>
                  {COSTING_ELEMENTS.map((e: CostingElement) => (
                    <td key={e} className="px-1 py-1 text-right">
                      <CostingNumber
                        tone="blue"
                        width="w-16"
                        ariaLabel={`${ELEMENT_LABEL[e]} % in ${r.material_name}`}
                        value={r.composition[e]}
                        onChange={(v) => patch(r.material_code, (x) => ({ ...x, composition: { ...x.composition, [e]: v ?? 0 } }))}
                      />
                    </td>
                  ))}
                  <td className="px-2 py-1 text-right tabular-nums">{fmt(al)}</td>
                  {LOSS_FIELDS.map((f) => (
                    <td key={f} className="px-1 py-1 text-right">
                      <CostingNumber
                        tone="blue"
                        width="w-16"
                        ariaLabel={`${f} for ${r.material_name}`}
                        value={r[f]}
                        onChange={(v) => patch(r.material_code, (x) => ({ ...x, [f]: v ?? 0 }))}
                      />
                    </td>
                  ))}
                  <td className={`px-2 py-1 text-right tabular-nums ${recovery < 0 ? 'text-red-300' : ''}`}>{fmt(recovery)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        disabled={dirty.size === 0 || saving}
        onClick={() => void save()}
        className="min-h-12 rounded-xl bg-emerald-500 px-6 text-base font-bold text-on-accent disabled:opacity-50"
      >
        {saving ? t('Saving…', 'सेव हो रहा है…') : t(`Save ${dirty.size} changed materials`, `${dirty.size} बदली सामग्री सेव करें`)}
      </button>
    </section>
  )
}
