import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { fetchShiftBoard, type Shift, type StageRow } from '../lib/shiftService'
import { ScoreRing } from '../components/shift/ShiftPanel'

// Admin only (owner decision, 24 Dec 2026): who ran what on each furnace, every shift's score and
// handover, and the supervisors side by side for the last 7 days. Supervisors see only their own.

const COLOURS = ['#7dd3fc', '#d4f20a', '#fdba74', '#c4b5fd', '#f9a8d4', '#86efac']
const PROBLEM: Record<string, [string, string]> = {
  breakdown: ['Breakdown', 'खराबी'], power: ['Power cut', 'बिजली गई'], scale: ['Scale not working', 'कांटा खराब'],
  material: ['Material short', 'माल कम'], other: ['Other', 'अन्य'],
}
const IST = 5.5 * 3600_000

/** The current 24-hour day of shifts: from the last 8 am (India time). */
function shiftDay(now: number) {
  const ist = new Date(now + IST)
  const eightAm = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 8) - IST
  const from = now >= eightAm ? eightAm : eightAm - 24 * 3600_000
  return { from, to: from + 24 * 3600_000 }
}

export function ShiftsPage() {
  const { t, language } = useLanguage()
  const { user } = useAuth()
  const [week, setWeek] = useState<Shift[] | null>(null)
  const [stages, setStages] = useState<StageRow[]>([])
  const [error, setError] = useState<unknown>(null)
  const now = Date.now()
  const day = useMemo(() => shiftDay(now), [Math.floor(now / 600_000)]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    try {
      const [w, d] = await Promise.all([
        fetchShiftBoard(new Date(Date.now() - 7 * 24 * 3600_000), new Date()),
        fetchShiftBoard(new Date(day.from), new Date(day.to)),
      ])
      setWeek(w.shifts)
      setStages(d.stages)
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [day.from, day.to])
  useEffect(() => { void load() }, [load])

  const people = useMemo(() => {
    const names = new Set<string>()
    week?.forEach((s) => names.add(s.supervisor))
    stages.forEach((s) => s.by && names.add(s.by))
    return [...names].sort()
  }, [week, stages])
  const colour = (name: string | null) => (name ? COLOURS[people.indexOf(name) % COLOURS.length] : '#64748b')

  if (user?.role !== 'admin_owner') return null
  const when = (iso: string) => new Date(iso).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

  // Timeline: one lane per furnace, each stage drawn in the colour of whoever started it.
  const span = day.to - day.from
  const furnaces = [...new Set(stages.map((s) => s.furnace))].sort()
  const hours = Array.from({ length: 12 }, (_, i) => new Date(day.from + i * 2 * 3600_000))

  const rows = people.map((name) => {
    const mine = (week ?? []).filter((s) => s.supervisor === name && s.handedOverAt && s.stats)
    const sum = (f: (s: Shift) => number) => mine.reduce((n, s) => n + f(s), 0)
    const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')
    return {
      name,
      shifts: mine.length,
      avg: mine.length ? Math.round(sum((s) => s.stats!.score) / mine.length) : null,
      heats: sum((s) => s.stats!.heatsFinished),
      kg: sum((s) => s.stats!.kgCharged),
      onTime: pct(sum((s) => s.stats!.stagesOnTime), sum((s) => s.stats!.stagesTimed)),
      realTime: pct(sum((s) => s.stats!.taps - s.stats!.burstTaps), sum((s) => s.stats!.taps)),
      temps: sum((s) => s.stats!.heatsTouched) > 0 ? (sum((s) => s.stats!.temps) / sum((s) => s.stats!.heatsTouched)).toFixed(1) : '—',
      cast: `${sum((s) => s.stats!.castWeighed)} / ${sum((s) => s.stats!.heatsCast)}`,
      handover: `${mine.filter((s) => s.stats!.handoverOnTime).length} / ${mine.length}`,
    }
  })

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-slate-100">{t('Shifts', 'शिफ्ट')}</h1>
          <p className="text-slate-300">{t('Who ran what, how each shift went, and how supervisors compare. Only you see this.', 'किसने क्या चलाया, हर शिफ्ट कैसी रही, और सुपरवाइज़र की तुलना। यह सिर्फ़ आपको दिखता है।')}</p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm text-slate-200">
          {people.map((p) => <span key={p} className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: colour(p) }} />{p}</span>)}
        </div>
      </div>
      {!!error && <p role="alert" className="rounded-xl border border-red-500/60 bg-red-950/60 p-3 text-sm text-red-100">{readableError(error, t)}</p>}

      <section className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
        <h2 className="font-bold text-slate-100">{t('Furnaces today', 'आज की फर्नेस')} · {when(new Date(day.from).toISOString())} → {when(new Date(day.to).toISOString())}</h2>
        <div className="overflow-x-auto">
          <div className="min-w-[900px] space-y-2">
            <div className="relative ml-24 h-4">
              {hours.map((h, i) => (
                <span key={i} className="absolute text-xs text-slate-400" style={{ left: `${(i / 12) * 100}%` }}>
                  {h.toLocaleTimeString(language === 'hi' ? 'hi-IN' : 'en-IN', { hour: 'numeric', timeZone: 'Asia/Kolkata' })}
                </span>
              ))}
            </div>
            {furnaces.length === 0 && <p className="text-sm text-slate-300">{t('No furnace activity yet today.', 'आज अभी कोई फर्नेस काम नहीं।')}</p>}
            {furnaces.map((f) => (
              <div key={f} className="flex items-center gap-2">
                <span className="w-22 shrink-0 text-sm font-bold text-slate-100" style={{ width: '5.5rem' }}>{f}</span>
                <div className="relative h-10 flex-1 rounded-lg bg-slate-900/70">
                  {stages.filter((s) => s.furnace === f).map((s, i) => {
                    const a = Math.max(day.from, new Date(s.start).getTime())
                    const b = Math.min(day.to, s.finish ? new Date(s.finish).getTime() : Date.now())
                    if (b <= a) return null
                    const left = ((a - day.from) / span) * 100
                    const width = Math.max(0.3, ((b - a) / span) * 100)
                    return (
                      <div key={i} title={`${s.heatNo} · ${s.stage} · ${s.by ?? ''}${s.finishedBy && s.finishedBy !== s.by ? ` → ${s.finishedBy}` : ''}`}
                        className="absolute top-1 h-8 overflow-hidden whitespace-nowrap rounded px-1 text-[11px] font-bold leading-8 text-slate-950"
                        style={{ left: `${left}%`, width: `${width}%`, background: colour(s.by) }}>
                        {width > 5 ? `${s.heatNo} · ${s.stage}` : ''}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold text-slate-100">{t('Last shifts', 'पिछली शिफ्ट')}</h2>
        {week && week.length === 0 && <p className="text-sm text-slate-300">{t('No shifts yet. They appear once supervisors tap Start my shift.', 'अभी कोई शिफ्ट नहीं। सुपरवाइज़र के "शिफ्ट शुरू" दबाते ही दिखेंगी।')}</p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(week ?? []).slice(0, 8).map((s) => (
            <div key={s.key} className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-bold text-slate-100"><span className="h-2.5 w-2.5 rounded-full" style={{ background: colour(s.supervisor) }} />{s.supervisor}</span>
                {s.stats && <ScoreRing score={s.stats.score} size={56} />}
              </div>
              <p className="text-slate-300">{s.kind === 'day' ? t('Day', 'दिन') : t('Night', 'रात')} · {when(s.startedAt)}{s.handedOverAt ? '' : ` · ${t('running', 'चल रही')}`}</p>
              {s.stats && <p className="text-slate-200">{t(`${s.stats.heatsFinished} heats finished · ${s.stats.stagesOnTime} of ${s.stats.stagesTimed} stages on time`, `${s.stats.heatsFinished} हीट पूरी · ${s.stats.stagesTimed} में से ${s.stats.stagesOnTime} स्टेज समय पर`)}</p>}
              {s.problems.length > 0 && <p className="text-amber-200">{t('Problem:', 'दिक्कत:')} {s.problems.map((p) => (PROBLEM[p] ? t(...PROBLEM[p]) : p)).join(', ')}</p>}
              {s.handedOverAt && <p className="text-slate-300">{s.note ? `“${s.note}”` : t('No handover note', 'हैंडओवर नोट नहीं')}</p>}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold text-slate-100">{t('Last 7 days, side by side', 'पिछले 7 दिन, साथ-साथ')}</h2>
        <div className="overflow-x-auto rounded-2xl border border-slate-700">
          <table className="w-full min-w-[900px] text-left text-sm text-slate-200">
            <thead className="bg-slate-900/80 text-xs uppercase text-slate-300">
              <tr>
                {[['Supervisor', 'सुपरवाइज़र'], ['Shifts', 'शिफ्ट'], ['Avg score', 'औसत स्कोर'], ['Heats finished', 'पूरी हीट'], ['Kg charged', 'चार्ज किलो'], ['Stages on time', 'समय पर स्टेज'], ['Tapped at real time', 'सही समय पर'], ['Temps per heat', 'तापमान/हीट'], ['Casting weighed', 'कास्टिंग तौली'], ['Handover on time', 'समय पर हैंडओवर']].map(([en, hi]) => (
                  <th key={en} scope="col" className="px-3 py-3">{t(en, hi)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="border-t border-slate-700">
                  <th scope="row" className="px-3 py-3 font-bold text-slate-100"><span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: colour(r.name) }} />{r.name}</span></th>
                  <td className="px-3 py-3">{r.shifts}</td>
                  <td className="px-3 py-3 font-bold text-slate-100">{r.avg ?? '—'}</td>
                  <td className="px-3 py-3">{r.heats}</td>
                  <td className="px-3 py-3">{r.kg.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                  <td className="px-3 py-3">{r.onTime}</td>
                  <td className="px-3 py-3">{r.realTime}</td>
                  <td className="px-3 py-3">{r.temps}</td>
                  <td className="px-3 py-3">{r.cast}</td>
                  <td className="px-3 py-3">{r.handover}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={10} className="px-3 py-4 text-slate-300">{t('Nothing to compare yet.', 'अभी तुलना के लिए कुछ नहीं।')}</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-400">{t('Only handed-over shifts are counted. A stage counts for whoever finished it.', 'सिर्फ़ सौंपी गई शिफ्ट गिनी जाती हैं। स्टेज उसका जिसने उसे पूरा किया।')}</p>
      </section>
    </div>
  )
}
