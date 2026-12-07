import { useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import type { GradeSpecCreatePayload } from '../../types/masterAdmin'
import {
  GRADE_TEMPLATE_EXAMPLE,
  GRADE_TEMPLATE_HEADER,
  cellsFromPastedText,
  parseGradeSheet,
  toCreatePayloads,
  type GradeImportRow,
} from '../../lib/gradeSpecImport'
import { BilingualText } from '../ui/BilingualText'
import { DeskTd, DesktopTable } from '../ui/DesktopTable'
import { useLanguage } from '../../context/LanguageContext'

interface GradeImportPanelProps {
  existingActiveGrades: Set<string>
  autoApproved: boolean
  onImport: (payloads: GradeSpecCreatePayload[]) => Promise<void>
  onClose: () => void
}

function downloadTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([GRADE_TEMPLATE_HEADER, GRADE_TEMPLATE_EXAMPLE])
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Grades')
  XLSX.writeFile(book, 'Grade_Specs_Template.xlsx')
}

export function GradeImportPanel({ existingActiveGrades, autoApproved, onImport, onClose }: GradeImportPanelProps) {
  const { t } = useLanguage()
  const [rows, setRows] = useState<GradeImportRow[] | null>(null)
  const [pasted, setPasted] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const counts = useMemo(() => {
    const list = rows ?? []
    return {
      new: list.filter((r) => r.status === 'new').length,
      exists: list.filter((r) => r.status === 'exists').length,
      error: list.filter((r) => r.status === 'error').length,
    }
  }, [rows])

  function readCells(cells: unknown[][]) {
    const parsed = parseGradeSheet(cells, existingActiveGrades)
    setFileError(
      parsed.length === 0
        ? t(
            'No grades found. The first row must be headings (Grade, Si, Fe, …) and each next row one grade.',
            'कोई ग्रेड नहीं मिला। पहली पंक्ति शीर्षक (Grade, Si, Fe, …) और हर अगली पंक्ति एक ग्रेड होनी चाहिए।',
          )
        : null,
    )
    setRows(parsed.length > 0 ? parsed : null)
  }

  async function handleFile(file: File) {
    try {
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      const sheet = book.Sheets[book.SheetNames[0]]
      readCells(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' }))
    } catch {
      setRows(null)
      setFileError(t('Could not read this file. Use .xlsx, .xls or .csv.', 'यह फ़ाइल पढ़ी नहीं जा सकी। .xlsx, .xls या .csv का उपयोग करें।'))
    }
  }

  async function save() {
    if (!rows || counts.new === 0) return
    setSaving(true)
    try {
      await onImport(toCreatePayloads(rows))
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const statusLabel = (r: GradeImportRow) =>
    r.status === 'new'
      ? { text: `✓ ${t('Ready', 'तैयार')}`, cls: 'text-emerald-300' }
      : r.status === 'exists'
        ? { text: `– ${t('Already exists', 'पहले से मौजूद')}`, cls: 'text-slate-400' }
        : { text: `✗ ${t('Fix needed', 'सुधार चाहिए')}`, cls: 'text-red-300' }

  return (
    <div className="space-y-4 rounded-2xl border border-sky-500/40 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between gap-3">
        <BilingualText as="h3" en="Upload grades from Excel" hi="Excel से ग्रेड अपलोड करें" className="text-lg font-bold text-slate-100" />
        <button type="button" onClick={onClose} className="min-h-10 rounded-lg border border-slate-600 px-3 text-sm text-slate-300">
          {t('Close', 'बंद करें')}
        </button>
      </div>

      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
        <li>
          {t('One row per grade, one column per element. Write ranges as', 'हर ग्रेड की एक पंक्ति, हर तत्व का एक कॉलम। रेंज ऐसे लिखें:')}{' '}
          <b>7.5-9.5</b>, {t('a maximum as', 'अधिकतम ऐसे:')} <b>1.3</b>, {t('a minimum as', 'न्यूनतम ऐसे:')} <b>≥0.15</b>.{' '}
          {t('Leave blank if not specified.', 'निर्दिष्ट न हो तो खाली छोड़ें।')}
        </li>
        <li>{t('Choose the file, or copy the cells in Excel and paste below.', 'फ़ाइल चुनें, या Excel में सेल कॉपी करके नीचे पेस्ट करें।')}</li>
        <li>{t('Check the preview, then save. Nothing is saved before that.', 'पूर्वावलोकन जांचें, फिर सेव करें। उससे पहले कुछ सेव नहीं होता।')}</li>
      </ol>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={downloadTemplate}
          className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200"
        >
          ⬇ {t('Download template', 'टेम्पलेट डाउनलोड करें')}
        </button>
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl bg-sky-500 px-4 text-sm font-semibold text-on-accent">
          📄 {t('Choose Excel / CSV file', 'Excel / CSV फ़ाइल चुनें')}
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleFile(file)
              e.target.value = ''
            }}
          />
        </label>
      </div>

      <div className="space-y-2">
        <textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={4}
          placeholder={t('…or paste cells copied from Excel here (include the heading row)', '…या Excel से कॉपी किए सेल यहाँ पेस्ट करें (शीर्षक पंक्ति सहित)')}
          className="w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 font-mono text-sm"
        />
        <button
          type="button"
          disabled={!pasted.trim()}
          onClick={() => readCells(cellsFromPastedText(pasted))}
          className="min-h-10 rounded-lg border border-sky-500/60 px-4 text-sm font-semibold text-sky-300 disabled:opacity-50"
        >
          {t('Read pasted cells', 'पेस्ट किए सेल पढ़ें')}
        </button>
      </div>

      {fileError && (
        <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-2 text-sm text-red-200">{fileError}</p>
      )}

      {rows && (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-slate-200">
            <span className="text-emerald-300">{counts.new} {t('ready', 'तैयार')}</span>
            {' · '}
            <span className="text-slate-400">{counts.exists} {t('already exist', 'पहले से मौजूद')}</span>
            {' · '}
            <span className="text-red-300">{counts.error} {t('need fixing', 'सुधार चाहिए')}</span>
          </p>
          {counts.error > 0 && (
            <p className="text-sm text-slate-400">
              {t(
                'Rows marked "Fix needed" are skipped. Correct them in Excel and upload again later.',
                '"सुधार चाहिए" वाली पंक्तियाँ छोड़ दी जाएंगी। Excel में ठीक करके बाद में फिर अपलोड करें।',
              )}
            </p>
          )}
          <DesktopTable columns={[t('Row', 'पंक्ति'), t('Grade', 'ग्रेड'), t('Elements', 'तत्व'), t('Status', 'स्थिति')]}>
            {rows.map((r) => {
              const s = statusLabel(r)
              return (
                <tr key={r.line}>
                  <DeskTd className="text-slate-400">{r.line}</DeskTd>
                  <DeskTd className="font-semibold text-slate-100">{r.grade_code || '—'}</DeskTd>
                  <DeskTd className="max-w-lg whitespace-normal text-slate-300">
                    {r.elements.map((e) => `${e.element} ${e.min_pct}–${e.max_pct}`).join(', ') || '—'}
                  </DeskTd>
                  <DeskTd className={`max-w-sm whitespace-normal font-semibold ${s.cls}`}>
                    {s.text}
                    {r.problems.length > 0 && <span className="block text-xs font-normal">{r.problems.join(' · ')}</span>}
                  </DeskTd>
                </tr>
              )
            })}
          </DesktopTable>
          <div className="space-y-2 lg:hidden">
            {rows.map((r) => {
              const s = statusLabel(r)
              return (
                <div key={r.line} className="rounded-xl border border-slate-700 bg-slate-800/60 p-3 text-sm">
                  <p className="font-semibold text-slate-100">
                    {r.grade_code || '—'} <span className={s.cls}>{s.text}</span>
                  </p>
                  <p className="text-slate-300">{r.elements.map((e) => `${e.element} ${e.min_pct}–${e.max_pct}`).join(', ')}</p>
                  {r.problems.length > 0 && <p className="text-xs text-slate-400">{r.problems.join(' · ')}</p>}
                </div>
              )
            })}
          </div>
          <button
            type="button"
            disabled={counts.new === 0 || saving}
            onClick={() => void save()}
            className="min-h-12 w-full rounded-xl bg-emerald-500 text-base font-bold text-on-accent disabled:opacity-50 lg:w-auto lg:px-8"
          >
            {saving
              ? t('Saving…', 'सेव हो रहा है…')
              : autoApproved
                ? t(`Add ${counts.new} grades`, `${counts.new} ग्रेड जोड़ें`)
                : t(`Send ${counts.new} grades for Owner approval`, `${counts.new} ग्रेड मालिक की स्वीकृति हेतु भेजें`)}
          </button>
        </div>
      )}
    </div>
  )
}
