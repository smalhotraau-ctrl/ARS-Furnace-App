import { readableError } from '../lib/errorMessage'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { BilingualText } from '../components/ui/BilingualText'
import { floorWorkerPageClass } from '../lib/pageLayout'
import { fetchReportDataset } from '../lib/reportService'
import {
  REPORT_TYPE_LABELS,
  canRoleAccessRecordType,
  defaultDateRange,
  reportTypesForRole,
  type ReportDataset,
  type ReportRecordType,
} from '../types/reports'

export function ReportsPage() {
  const { t } = useLanguage()
  const { user } = useAuth()
  const role = user!.role

  const allowedTypes = useMemo(() => reportTypesForRole(role), [role])
  const initialRange = useMemo(() => defaultDateRange(), [])

  const [recordType, setRecordType] = useState<ReportRecordType>(allowedTypes[0])
  const [dateFrom, setDateFrom] = useState(initialRange.from)
  const [dateTo, setDateTo] = useState(initialRange.to)
  const [dataset, setDataset] = useState<ReportDataset | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exportBusy, setExportBusy] = useState<'pdf' | 'excel' | null>(null)

  const loadReport = useCallback(async () => {
    if (!user || !canRoleAccessRecordType(role, recordType)) return
    setLoading(true)
    setError(null)
    try {
      const data = await fetchReportDataset(recordType, role, user.id, dateFrom, dateTo)
      setDataset(data)
    } catch (e) {
      setError(readableError(e, t))
      setDataset(null)
    } finally {
      setLoading(false)
    }
  }, [user, role, recordType, dateFrom, dateTo])

  useEffect(() => {
    if (!allowedTypes.includes(recordType)) {
      setRecordType(allowedTypes[0])
    }
  }, [allowedTypes, recordType])

  useEffect(() => {
    void loadReport()
  }, [loadReport])

  async function handleExport(format: 'pdf' | 'excel') {
    if (!dataset || dataset.rows.length === 0) return
    setExportBusy(format)
    try {
      if (format === 'pdf') {
        const { exportReportPdf } = await import('../lib/reportExport')
        exportReportPdf(dataset)
      } else {
        const { exportReportExcel } = await import('../lib/reportExport')
        exportReportExcel(dataset)
      }
    } finally {
      setExportBusy(null)
    }
  }

  return (
    <main className={floorWorkerPageClass(role)}>
      <header className="space-y-1">
        <BilingualText as="h1" en="Reports" hi="रिपोर्ट" className="text-2xl font-bold text-slate-100" />
        <BilingualText
          as="p"
          en="Export filtered records to PDF or Excel."
          hi="फ़िल्टर किए गए रिकॉर्ड PDF या Excel में निर्यात करें।"
          className="text-sm text-slate-400"
        />
      </header>

      <section className="space-y-4 rounded-2xl border border-slate-700 bg-slate-800/60 p-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-2 sm:col-span-2 lg:col-span-1">
            <BilingualText as="span" en="Record type" hi="रिकॉर्ड प्रकार" className="font-semibold" />
            <select
              value={recordType}
              onChange={(e) => setRecordType(e.target.value as ReportRecordType)}
              className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-3 text-base"
            >
              {allowedTypes.map((type) => (
                <option key={type} value={type}>
                  {t(REPORT_TYPE_LABELS[type].en, REPORT_TYPE_LABELS[type].hi)}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-2">
            <BilingualText as="span" en="From" hi="से" className="font-semibold" />
            <input
              type="date"
              value={dateFrom}
              max={dateTo}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-3 text-base"
            />
          </label>

          <label className="block space-y-2">
            <BilingualText as="span" en="To" hi="तक" className="font-semibold" />
            <input
              type="date"
              value={dateTo}
              min={dateFrom}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-3 text-base"
            />
          </label>

          <div className="flex items-end">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadReport()}
              className="min-h-12 w-full rounded-xl border border-slate-500 bg-slate-700 px-4 font-semibold text-slate-100 hover:bg-slate-600 disabled:opacity-50"
            >
              {loading ? t('Loading…', 'लोड…') : t('Refresh', 'रीफ़्रेश')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={!dataset || dataset.rows.length === 0 || exportBusy != null}
            onClick={() => void handleExport('pdf')}
            className="min-h-11 rounded-xl bg-emerald-600 px-5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {exportBusy === 'pdf' ? t('Exporting…', 'निर्यात…') : t('Download PDF', 'PDF डाउनलोड')}
          </button>
          <button
            type="button"
            disabled={!dataset || dataset.rows.length === 0 || exportBusy != null}
            onClick={() => void handleExport('excel')}
            className="min-h-11 rounded-xl border border-emerald-500/60 bg-emerald-950/40 px-5 font-semibold text-emerald-200 hover:bg-emerald-950/60 disabled:opacity-50"
          >
            {exportBusy === 'excel' ? t('Exporting…', 'निर्यात…') : t('Download Excel', 'Excel डाउनलोड')}
          </button>
        </div>
      </section>

      {error && (
        <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-red-200">{error}</p>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-700 bg-slate-800/40">
        <div className="border-b border-slate-700 px-4 py-3 text-sm text-slate-400">
          {loading
            ? t('Loading…', 'लोड…')
            : dataset
              ? `${dataset.rows.length} ${t('row(s)', 'पंक्ति')}`
              : t('No data', 'कोई डेटा नहीं')}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-900/60 text-xs uppercase tracking-wide text-slate-400">
              <tr>
                {dataset?.columns.map((col) => (
                  <th key={col.key} className="whitespace-nowrap px-4 py-3 font-semibold">
                    {col.label}
                  </th>
                )) ?? (
                  <th className="px-4 py-3">{t('Results', 'परिणाम')}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {!loading && dataset && dataset.rows.length === 0 && (
                <tr>
                  <td
                    colSpan={Math.max(dataset.columns.length, 1)}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    {t('No records in this date range.', 'इस तिथि सीमा में कोई रिकॉर्ड नहीं।')}
                  </td>
                </tr>
              )}
              {dataset?.rows.map((row, ri) => (
                <tr key={ri} className="border-t border-slate-700/80 even:bg-slate-800/30">
                  {dataset.columns.map((col) => (
                    <td key={col.key} className="whitespace-nowrap px-4 py-2.5 text-slate-200">
                      {row[col.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
