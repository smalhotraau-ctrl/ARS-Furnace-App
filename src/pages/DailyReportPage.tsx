import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { addDays, fetchDailyReport, todayIst, type DailyReport } from '../lib/dailyReportService'
import { DailyReportSheet } from '../components/daily/DailyReportSheet'

// Admin only (owner decision, 25 Dec 2026): what was done in each 24 hours, 12 am to 12 am.
// Opens on yesterday, the last complete day; arrows step a day at a time; today is live.

function PrintView({ report, onClose }: { report: DailyReport; onClose: () => void }) {
  const { t } = useLanguage()
  useEffect(() => {
    document.body.classList.add('rm-printing')
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('rm-printing')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return createPortal(
    <div className="rm-print-root fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 px-3 py-6" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-[1000px]">
        <div className="rm-print-actions mb-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-slate-400 bg-white px-5 font-semibold text-slate-800">{t('Close', 'बंद करें')}</button>
          <button type="button" onClick={() => window.print()} className="min-h-11 rounded-xl bg-[#0f766e] px-5 font-semibold text-white">{t('Print or save as PDF', 'प्रिंट करें या PDF बनाएँ')}</button>
        </div>
        <div role="dialog" aria-label={t('Daily report', 'दैनिक रिपोर्ट')} className="rm-paper overflow-hidden rounded-md shadow-2xl">
          <DailyReportSheet report={report} />
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function DailyReportPage() {
  const { t } = useLanguage()
  const { user } = useAuth()
  const today = todayIst()
  const [day, setDay] = useState(() => addDays(todayIst(), -1))
  const [report, setReport] = useState<DailyReport | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [printing, setPrinting] = useState(false)

  const load = useCallback(async (d: string) => {
    setLoading(true)
    try {
      setReport(await fetchDailyReport(d))
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load(day) }, [day, load])

  if (user?.role !== 'admin_owner') return null
  const btn = 'min-h-11 rounded-xl border border-slate-600 bg-slate-800 px-4 text-sm font-semibold text-slate-100 disabled:opacity-40'

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-slate-100">{t('Daily report', 'दैनिक रिपोर्ट')}</h1>
          <p className="text-slate-300">{t('Everything done in a day, 12 am to 12 am. A past day is saved and never changes. Only you see this.', 'एक दिन (रात 12 से रात 12) में हुआ सारा काम। बीता दिन सहेजा जाता है और फिर नहीं बदलता। यह सिर्फ़ आपको दिखता है।')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} disabled={loading} onClick={() => setDay(addDays(day, -1))}>← {t('Previous day', 'पिछला दिन')}</button>
          <input
            type="date"
            aria-label={t('Pick a day', 'दिन चुनें')}
            value={day}
            max={today}
            onChange={(e) => e.target.value && setDay(e.target.value)}
            className="min-h-11 rounded-xl border border-slate-600 bg-slate-800 px-3 text-sm text-slate-100"
          />
          <button type="button" className={btn} disabled={loading || day >= today} onClick={() => setDay(addDays(day, 1))}>{t('Next day', 'अगला दिन')} →</button>
          <button type="button" className="min-h-11 rounded-xl bg-[#0f766e] px-4 text-sm font-semibold text-white disabled:opacity-40" disabled={!report || loading} onClick={() => setPrinting(true)}>
            {t('Download PDF', 'PDF डाउनलोड')}
          </button>
        </div>
      </div>
      {!!error && <p role="alert" className="rounded-xl border border-red-500/60 bg-red-950/60 p-3 text-sm text-red-100">{readableError(error, t)}</p>}
      {loading && !report && <p className="text-slate-300">{t('Loading…', 'लोड हो रहा है…')}</p>}
      {report && (
        <div className={`overflow-hidden rounded-2xl ${loading ? 'opacity-60' : ''}`}>
          <DailyReportSheet report={report} />
        </div>
      )}
      {printing && report && <PrintView report={report} onClose={() => setPrinting(false)} />}
    </div>
  )
}
