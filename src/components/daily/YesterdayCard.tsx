import { useEffect, useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { useNavigation } from '../../context/NavigationContext'
import { addDays, dailyTotals, fetchDailyReport, todayIst, type DailyReport } from '../../lib/dailyReportService'

// Admin dashboard: yesterday's daily report in one line, opening the full report.
export function YesterdayCard() {
  const { t } = useLanguage()
  const { goTo } = useNavigation()
  const [r, setR] = useState<DailyReport | null>(null)
  useEffect(() => {
    let live = true
    fetchDailyReport(addDays(todayIst(), -1)).then((x) => live && setR(x)).catch(() => undefined)
    return () => { live = false }
  }, [])
  if (!r) return null
  const tot = dailyTotals(r)
  const items: [string, string, string?][] = [
    [t('Heats completed', 'पूरी हुई हीट'), String(r.heats.length)],
    [t('Ingot output', 'इनगट आउटपुट'), `${Math.round(tot.ingot).toLocaleString('en-IN')} kg`],
    [t('Yield', 'यील्ड'), tot.yieldPct != null ? `${tot.yieldPct.toFixed(1)}%` : '—'],
    [
      t('Margin', 'मार्जिन'),
      tot.margin != null ? `${tot.margin < 0 ? '−' : ''}₹${Math.abs(Math.round(tot.margin)).toLocaleString('en-IN')}` : '—',
      tot.margin != null && tot.margin < 0 ? 'text-red-300' : 'text-emerald-300',
    ],
    [t('Breakdowns', 'खराबी'), String(r.breakdowns.length)],
  ]
  return (
    <button
      type="button"
      onClick={() => goTo('daily')}
      className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-teal-600/60 bg-teal-950/40 p-4 text-left hover:bg-teal-900/40"
    >
      <span className="font-bold text-teal-200">📅 {t('Yesterday', 'कल')}</span>
      {items.map(([label, value, tone]) => (
        <span key={label} className="text-sm text-slate-300">
          {label} <b className={`text-base ${tone ?? 'text-slate-100'}`}>{value}</b>
        </span>
      ))}
      <span className="ml-auto text-sm font-semibold text-teal-200">{t('Open daily report →', 'दैनिक रिपोर्ट खोलें →')}</span>
    </button>
  )
}
