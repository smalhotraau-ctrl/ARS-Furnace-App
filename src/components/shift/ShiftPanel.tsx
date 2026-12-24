import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { handOver, shiftFor, startShift, useMyShift, type Shift, type ShiftProblem, type ShiftStats } from '../../lib/shiftService'
import type { Heat } from '../../types/heat'

// Production shift handover (migration 66): start the shift, a live bar while it runs, a handover
// with problems and a note, then the supervisor's own score. Handover is a reminder only for now
// (owner: compulsory after the first week). Only Admin sees other supervisors' scores.

const PROBLEMS: { id: ShiftProblem; en: string; hi: string }[] = [
  { id: 'breakdown', en: 'Breakdown', hi: 'खराबी' },
  { id: 'power', en: 'Power cut', hi: 'बिजली गई' },
  { id: 'scale', en: 'Scale not working', hi: 'कांटा खराब' },
  { id: 'material', en: 'Material short', hi: 'माल कम' },
  { id: 'other', en: 'Other', hi: 'अन्य' },
]

const LIME = 'bg-[#d4f20a] text-[#1a2400]'
const fmtKg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 })

function hm(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000))
  return m < 60 ? `${m} m` : `${Math.floor(m / 60)} h ${m % 60} m`
}

export function ScoreRing({ score, size = 112 }: { score: number; size?: number }) {
  const stroke = size < 80 ? 7 : 12
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Shift score ${score} of 100`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-slate-700" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#a3c400" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(c * Math.min(100, Math.max(0, score))) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-bold leading-none text-slate-100" style={{ fontSize: Math.round(size * 0.28) }}>{score}</span>
        {size >= 80 && <span className="text-xs text-slate-400">/ 100</span>}
      </div>
    </div>
  )
}

export function scoreParts(s: ShiftStats, t: (en: string, hi: string) => string) {
  return [
    { label: t('Output', 'उत्पादन'), got: s.output, of: 40, cls: 'bg-[#a3c400]' },
    { label: t('On time', 'समय पर'), got: s.onTime, of: 30, cls: 'bg-sky-400' },
    { label: t('Discipline', 'अनुशासन'), got: s.discipline, of: 30, cls: 'bg-orange-400' },
  ]
}

function badges(s: ShiftStats, t: (en: string, hi: string) => string) {
  const out: { title: string; sub: string }[] = []
  if (s.taps >= 4 && s.burstTaps === 0) out.push({ title: t('No catch-up taps', 'बाद में एक साथ नहीं'), sub: t('Every stage tapped at the real time', 'हर स्टेज सही समय पर दबाया') })
  if (s.stagesTimed >= 4 && s.stagesOnTime / s.stagesTimed >= 0.9) out.push({ title: t('On-time run', 'समय पर काम'), sub: t(`${s.stagesOnTime} of ${s.stagesTimed} stages within target`, `${s.stagesTimed} में से ${s.stagesOnTime} स्टेज समय पर`) })
  if (s.heatsTouched > 0 && s.heatsWithTemp === s.heatsTouched) out.push({ title: t('Temperatures logged', 'तापमान दर्ज'), sub: t('A reading on every heat you worked on', 'हर हीट का तापमान दर्ज') })
  if (s.handoverOnTime) out.push({ title: t('Clean handover', 'समय पर हैंडओवर'), sub: t('Handed over on time', 'समय पर सौंपा') })
  if (s.stagesDone >= 12) out.push({ title: t('Full output', 'पूरा उत्पादन'), sub: t('12 or more stages finished', '12 या ज़्यादा स्टेज पूरे') })
  return out
}

function tip(s: ShiftStats, t: (en: string, hi: string) => string) {
  if (s.burstTaps > 0) return t('Tap Start and Finish at the real moment, not later all together.', 'Start और Finish उसी समय दबाएँ, बाद में एक साथ नहीं।')
  if (s.heatsTouched > s.heatsWithTemp) return t('Log a temperature on every heat you work on.', 'हर हीट का तापमान दर्ज करें।')
  if (s.heatsCast > s.castWeighed) return t('Weigh the casting batches on the small scale.', 'कास्टिंग बैच छोटे कांटे पर तौलें।')
  if (s.stagesTimed > s.stagesOnTime) return t('Finish stages within their target time.', 'स्टेज लक्ष्य समय में पूरे करें।')
  return t('Keep it up next shift.', 'अगली शिफ्ट में भी ऐसे ही।')
}

export function ShiftPanel({ heats = [] }: { heats?: Heat[] }) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const { me, open, reload, waiting } = useMyShift(user)
  const [now, setNow] = useState(() => Date.now())
  const [operators, setOperators] = useState(6)
  const [handing, setHanding] = useState(false)
  const [problems, setProblems] = useState<ShiftProblem[]>([])
  const [note, setNote] = useState('')
  const [scoreFor, setScoreFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  useEffect(() => {
    if (me?.last?.operators != null) setOperators(me.last.operators)
  }, [me?.last?.operators])

  if (!user || user.role !== 'supervisor') return null

  // After handing over: the score, once the server has worked it out.
  if (scoreFor) {
    const s = me?.last?.key === scoreFor ? me.last : null
    return (
      <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 p-4" aria-live="polite">
        {!s?.stats ? (
          <p className="text-slate-200">{waiting > 0 ? t('Shift handed over. Your score appears once it uploads.', 'शिफ्ट सौंप दी। अपलोड होते ही स्कोर दिखेगा।') : t('Working out your score…', 'स्कोर बन रहा है…')}</p>
        ) : (
          <ScoreCard shift={s} streak={me?.streak ?? 0} />
        )}
        <button type="button" onClick={() => setScoreFor(null)} className="min-h-12 w-full rounded-xl border border-slate-500 font-semibold text-slate-100">{t('Done', 'ठीक है')}</button>
      </section>
    )
  }

  if (!open) {
    const { kind } = shiftFor(new Date(now))
    const last = me?.lastHandover
    return (
      <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
        <div>
          <p className="text-sm font-bold text-violet-300">{kind === 'day' ? t('DAY SHIFT · 8 AM – 8 PM', 'दिन की शिफ्ट · सुबह 8 – रात 8') : t('NIGHT SHIFT · 8 PM – 8 AM', 'रात की शिफ्ट · रात 8 – सुबह 8')}</p>
          <h2 className="text-2xl font-bold text-slate-100">{kind === 'day' ? t(`Good morning, ${user.username}`, `सुप्रभात, ${user.username}`) : t(`Good evening, ${user.username}`, `शुभ संध्या, ${user.username}`)}</h2>
        </div>
        {(me?.last?.stats || (me?.streak ?? 0) > 0) && (
          <div className="flex flex-wrap gap-2">
            {me?.last?.stats && <span className="rounded-full bg-lime-900/60 px-3 py-1 text-sm font-bold text-lime-200">{t(`Last shift ${me.last.stats.score}`, `पिछली शिफ्ट ${me.last.stats.score}`)}</span>}
            {(me?.streak ?? 0) > 0 && <span className="rounded-full bg-amber-900/60 px-3 py-1 text-sm font-bold text-amber-200">{t(`${me!.streak} good shifts in a row`, `लगातार ${me!.streak} अच्छी शिफ्ट`)}</span>}
          </div>
        )}
        {last && (
          <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-sm">
            <p className="font-bold text-slate-100">{t(`Handed over by ${last.supervisor}`, `${last.supervisor} ने सौंपा`)}</p>
            {last.problems.length > 0 && <p className="text-amber-200">{last.problems.map((p) => { const x = PROBLEMS.find((q) => q.id === p); return x ? t(x.en, x.hi) : p }).join(', ')}</p>}
            <p className="text-slate-300">{last.note ? `“${last.note}”` : t('No note.', 'कोई नोट नहीं।')}</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="font-semibold text-slate-100">{t('Furnace operators', 'फर्नेस ऑपरेटर')}</span>
          <span className="flex items-center gap-2">
            <button type="button" aria-label={t('One less', 'एक कम')} onClick={() => setOperators((n) => Math.max(0, n - 1))} className="h-11 w-11 rounded-xl border border-slate-500 text-xl text-slate-100">−</button>
            <span className="w-8 text-center text-2xl font-bold text-slate-100">{operators}</span>
            <button type="button" aria-label={t('One more', 'एक ज़्यादा')} onClick={() => setOperators((n) => Math.min(50, n + 1))} className="h-11 w-11 rounded-xl border border-slate-500 text-xl text-slate-100">+</button>
          </span>
        </div>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); startShift(user, operators); window.setTimeout(() => setBusy(false), 800) }}
          className={`min-h-14 w-full rounded-2xl text-lg font-extrabold disabled:opacity-60 ${LIME}`}>
          {t('Start my shift', 'मेरी शिफ्ट शुरू करें')}
        </button>
        <p className="text-center text-sm text-slate-300">{t('Your score starts now. Tap stages at the real time to keep it up.', 'स्कोर अभी से शुरू। स्टेज सही समय पर दबाएँ।')}</p>
      </section>
    )
  }

  const start = new Date(open.startedAt).getTime()
  const end = new Date(open.plannedEnd).getTime()
  const over = now - end
  const pct = Math.min(100, Math.max(0, ((now - start) / Math.max(1, end - start)) * 100))
  const s = open.stats
  const realPct = s && s.taps > 0 ? Math.round((1 - s.burstTaps / s.taps) * 100) : 100
  const openHeats = heats.filter((h) => !['Closed', 'Cancelled', 'Output Entered'].includes(h.status))

  if (handing) {
    return (
      <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
        <h2 className="text-xl font-bold text-slate-100">{t('Hand over your shift', 'अपनी शिफ्ट सौंपें')}</h2>
        {s && (
          <dl className="divide-y divide-slate-700 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm">
            <Row k={t('Stages done', 'पूरे स्टेज')} v={t(`${s.stagesDone}, ${s.stagesOnTime} on time`, `${s.stagesDone}, ${s.stagesOnTime} समय पर`)} />
            <Row k={t('Heats finished', 'पूरी हीट')} v={String(s.heatsFinished)} />
            <Row k={t('Kg charged', 'चार्ज किलो')} v={`${fmtKg(s.kgCharged)} kg`} />
            <Row k={t('Temperatures / Spectro', 'तापमान / स्पेक्ट्रो')} v={`${s.temps} / ${s.spectro}`} />
            <Row k={t('Casting batches weighed', 'कास्टिंग बैच तौले')} v={t(`${s.castWeighed} of ${s.heatsCast} heats`, `${s.heatsCast} में से ${s.castWeighed} हीट`)} />
          </dl>
        )}
        <fieldset>
          <legend className="mb-2 text-sm font-bold text-slate-100">{t('Any problem this shift?', 'इस शिफ्ट में कोई दिक्कत?')}</legend>
          <div className="flex flex-wrap gap-2">
            <Chip on={problems.length === 0} onClick={() => setProblems([])}>{t('None', 'कोई नहीं')}</Chip>
            {PROBLEMS.map((p) => (
              <Chip key={p.id} on={problems.includes(p.id)} onClick={() => setProblems((xs) => (xs.includes(p.id) ? xs.filter((x) => x !== p.id) : [...xs, p.id]))}>{t(p.en, p.hi)}</Chip>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="ho-note" className="mb-1 block text-sm font-bold text-slate-100">{t('Note for the next shift', 'अगली शिफ्ट के लिए नोट')}</label>
          <textarea id="ho-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-slate-500 bg-slate-900 px-3 py-2 text-base text-slate-100" />
        </div>
        <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-sm text-slate-300">
          <p className="font-bold text-slate-100">{t('You are handing over', 'आप सौंप रहे हैं')}</p>
          {openHeats.length === 0 ? t('No heat running.', 'कोई हीट नहीं चल रही।') : openHeats.map((h) => `${h.heat_no} (${h.furnace_code}): ${h.status}`).join(' · ')}
        </div>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); handOver(user, open.key, problems, note); setScoreFor(open.key); setHanding(false); setProblems([]); setNote(''); window.setTimeout(() => { setBusy(false); void reload() }, 1500) }}
          className={`min-h-14 w-full rounded-2xl text-lg font-extrabold disabled:opacity-60 ${LIME}`}>
          {t('Hand over and see my score', 'सौंपें और स्कोर देखें')}
        </button>
        <button type="button" onClick={() => setHanding(false)} className="min-h-11 w-full text-sm font-semibold text-slate-300 underline">{t('Not yet', 'अभी नहीं')}</button>
      </section>
    )
  }

  return (
    <section className="space-y-3 rounded-2xl border border-lime-700/60 bg-lime-950/40 p-4">
      {over > 0 && (
        <div role="alert" className="rounded-xl border border-amber-500/50 bg-amber-950/60 p-3 text-sm text-amber-100">
          <b>{t(`Shift ended ${hm(over)} ago.`, `शिफ्ट ${hm(over)} पहले खत्म हुई।`)}</b> {t('Hand over before you leave.', 'जाने से पहले सौंपें।')}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-bold text-lime-100">{open.kind === 'day' ? t('Day shift', 'दिन की शिफ्ट') : t('Night shift', 'रात की शिफ्ट')} · {t(`${hm(now - start)} in`, `${hm(now - start)} हुए`)}</span>
        {over <= 0 && <span className="text-lime-200">{t(`${hm(end - now)} left`, `${hm(end - now)} बाकी`)}</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-lime-900/60"><div className="h-full rounded-full bg-[#a3c400]" style={{ width: `${pct}%` }} /></div>
      {s ? (
        <div className="grid grid-cols-4 gap-1 text-center">
          <Stat v={String(s.stagesDone)} l={t('stages done', 'स्टेज पूरे')} />
          <Stat v={`${s.stagesOnTime}/${s.stagesTimed}`} l={t('on time', 'समय पर')} />
          <Stat v={`${realPct}%`} l={t('tapped at real time', 'सही समय पर')} />
          <Stat v={String(s.temps)} l={t('temperatures', 'तापमान')} />
        </div>
      ) : (
        <p className="text-sm text-lime-100">{t('Shift started. Your numbers appear once it uploads.', 'शिफ्ट शुरू। अपलोड होते ही आँकड़े दिखेंगे।')}</p>
      )}
      <button type="button" onClick={() => setHanding(true)} className={`min-h-12 w-full rounded-xl font-bold ${over > 0 ? LIME : 'border border-lime-700 text-lime-100'}`}>
        {t('Hand over shift', 'शिफ्ट सौंपें')}
      </button>
    </section>
  )
}

function ScoreCard({ shift, streak }: { shift: Shift; streak: number }) {
  const { t } = useLanguage()
  const s = shift.stats!
  const earned = badges(s, t)
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        <ScoreRing score={s.score} />
        <div>
          <p className="text-sm font-bold text-lime-300">{t('SHIFT HANDED OVER', 'शिफ्ट सौंप दी')}</p>
          <h2 className="text-2xl font-bold text-slate-100">{s.score >= 75 ? t(`Good shift, ${shift.supervisor}`, `बढ़िया शिफ्ट, ${shift.supervisor}`) : t(`Shift done, ${shift.supervisor}`, `शिफ्ट पूरी, ${shift.supervisor}`)}</h2>
          {streak > 0 && <p className="text-sm font-bold text-amber-200">{t(`${streak} good shifts in a row`, `लगातार ${streak} अच्छी शिफ्ट`)}</p>}
        </div>
      </div>
      <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
        {scoreParts(s, t).map((p) => (
          <div key={p.label}>
            <div className="flex justify-between text-sm"><span className="text-slate-200">{p.label}</span><b className="text-slate-100">{p.got} / {p.of}</b></div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-700"><div className={`h-full rounded-full ${p.cls}`} style={{ width: `${Math.round((p.got / p.of) * 100)}%` }} /></div>
          </div>
        ))}
      </div>
      {earned.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-bold text-slate-100">{t('Badges this shift', 'इस शिफ्ट के बैज')}</p>
          {earned.map((b) => (
            <div key={b.title} className="flex items-center gap-3 rounded-xl bg-lime-950/60 p-3 text-sm">
              <span aria-hidden className="text-lg text-lime-300">★</span>
              <span><b className="text-slate-100">{b.title}</b><br /><span className="text-slate-300">{b.sub}</span></span>
            </div>
          ))}
        </div>
      )}
      <p className="rounded-xl border border-dashed border-slate-600 p-3 text-sm text-slate-200"><b>{t('Next shift:', 'अगली शिफ्ट:')}</b> {tip(s, t)}</p>
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3 py-2"><dt className="text-slate-300">{k}</dt><dd className="font-bold text-slate-100">{v}</dd></div>
}

function Stat({ v, l }: { v: string; l: string }) {
  return <div><p className="text-xl font-bold text-slate-100">{v}</p><p className="text-xs leading-tight text-slate-300">{l}</p></div>
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? `border-[#d4f20a] ${LIME}` : 'border-slate-500 text-slate-100'}`}>
      {children}
    </button>
  )
}
