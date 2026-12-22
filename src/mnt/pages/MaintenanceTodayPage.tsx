import { useRef, useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { addDays, dailyMachines, dayIst, missedOn, runFor } from '../lib/mntLogic'
import type { Machine, MntData } from '../lib/mntTypes'
import { Alert, Heading, formatDay, runTone } from '../components/mntUi'
import { CheckForm } from './CheckForm'

// The Maintenance person's home: machines still to check, yesterday's missed ones, then today's done.
export function MaintenanceTodayPage({ data }: { data: MntData }) {
  const { t, language } = useLanguage()
  const [open, setOpen] = useState<{ machine: Machine; day: string; late: boolean } | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // The second tap of a double tap on Save lands on this list: it must not open another machine.
  const closedAt = useRef(0)

  const today = dayIst()
  const yesterday = addDays(today, -1)
  const machines = dailyMachines(data)
  const left = machines.filter((m) => !runFor(data, m.code, today))
  const done = machines.filter((m) => runFor(data, m.code, today))
  const missed = missedOn(data, yesterday)
  const count = (tone: string) => done.filter((m) => runTone(runFor(data, m.code, today)) === tone).length
  const pointsOf = (m: Machine) => data.points.filter((p) => p.type === m.type).length

  if (open) {
    return (
      <CheckForm
        key={`${open.machine.code}:${open.day}`}
        {...open}
        data={data}
        onDone={(ok) => {
          setSaved(ok ? t(open.machine.name, open.machine.nameHi) : null)
          closedAt.current = Date.now()
          setOpen(null)
          window.scrollTo({ top: 0 })
        }}
      />
    )
  }

  const start = (machine: Machine, day: string, late: boolean) => {
    if (Date.now() - closedAt.current < 600) return
    setSaved(null)
    setOpen({ machine, day, late })
    window.scrollTo({ top: 0 })
  }
  const bar = [
    { n: count('ok'), cls: 'bg-emerald-500', text: 'text-emerald-300', en: 'fine', hi: 'ठीक' },
    { n: count('bad'), cls: 'bg-red-500', text: 'text-red-300', en: 'problem', hi: 'खराबी' },
    { n: count('idle'), cls: 'bg-slate-500', text: 'text-slate-300', en: 'not running', hi: 'बंद' },
    { n: left.length, cls: 'bg-slate-700', text: 'text-slate-400', en: 'left', hi: 'बाकी' },
  ]

  return (
    <div className="space-y-5">
      {saved && <Alert tone="green"><b>{saved}</b>: {t('check saved', 'जाँच सेव हो गई')}</Alert>}
      <div className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-100">
            {left.length === 0 ? t('All machines checked today', 'आज सभी मशीनें जाँच ली गईं') : left.length === 1 ? t('1 machine left to check', '1 मशीन जाँचनी बाकी') : t(`${left.length} machines left to check`, `${left.length} मशीनें जाँचनी बाकी`)}
          </h1>
          <p className="shrink-0 text-right text-sm text-slate-400">{formatDay(today, language)}{left.length > 0 && <><br />{t('before 9 PM', 'रात 9 बजे तक')}</>}</p>
        </div>
        <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-full">
          {bar.filter((b) => b.n > 0).map((b) => <div key={b.en} className={b.cls} style={{ flex: b.n }} />)}
        </div>
        <p className="flex flex-wrap gap-x-4 text-sm">{bar.map((b) => <span key={b.en} className={b.text}>{b.n} {t(b.en, b.hi)}</span>)}</p>
      </div>

      {missed.length > 0 && (
        <section className="space-y-2">
          <Heading>{t(`Missed yesterday (${missed.length})`, `कल छूटीं (${missed.length})`)}</Heading>
          <p className="text-sm text-slate-400">{t('You can fill these today only.', 'इन्हें सिर्फ़ आज भर सकते हैं।')}</p>
          {missed.map((m) => (
            <button key={m.code} type="button" onClick={() => start(m, yesterday, true)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-950/40 px-4 text-left">
              <span className="font-semibold text-slate-100">{t(m.name, m.nameHi)}</span>
              <span className="shrink-0 font-semibold text-amber-200">{t('Fill late', 'अब भरें')}</span>
            </button>
          ))}
        </section>
      )}

      {left.length > 0 && (
        <section className="space-y-2">
          <Heading>{t('To check now', 'अभी जाँचें')}</Heading>
          {left.map((m, i) => (
            <button
              key={m.code}
              type="button"
              onClick={() => start(m, today, false)}
              className={`flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left ${i === 0 ? 'bg-purple-300 text-slate-950' : 'border border-slate-700 bg-slate-800/60 text-slate-100'}`}
            >
              <span>
                <span className="block text-lg font-bold">{t(m.name, m.nameHi)}</span>
                <span className={`block text-sm ${i === 0 ? '' : 'text-slate-400'}`}>{m.code} · {t(`${pointsOf(m)} points`, `${pointsOf(m)} बिंदु`)}</span>
              </span>
              <span className={`shrink-0 font-bold ${i === 0 ? '' : 'text-purple-300'}`}>{t('Start', 'शुरू')}</span>
            </button>
          ))}
        </section>
      )}

      {done.length > 0 && (
        <section className="space-y-1">
          <Heading>{t(`Checked today (${done.length})`, `आज जाँची गईं (${done.length})`)}</Heading>
          <ul className="divide-y divide-slate-700">
            {done.map((m) => {
              const tone = runTone(runFor(data, m.code, today))
              return (
                <li key={m.code} className="flex min-h-11 items-center justify-between gap-3">
                  <span className="text-slate-100">{t(m.name, m.nameHi)}</span>
                  <span className={tone === 'bad' ? 'text-red-300' : tone === 'idle' ? 'text-slate-300' : 'text-emerald-300'}>
                    {tone === 'bad' ? t('Problem', 'खराबी') : tone === 'idle' ? t('Not running', 'बंद') : t('Fine', 'ठीक')}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
