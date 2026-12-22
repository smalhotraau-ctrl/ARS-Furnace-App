import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { isFacility, isOpen } from '../lib/mntLogic'
import { reportBreakdown } from '../lib/mntService'
import type { MntData } from '../lib/mntTypes'
import { Alert, Button, Choice, TicketCard, inputClass, type Accent } from '../components/mntUi'

/** For something that is in no list: offered in both groups. */
const ANYTHING = 'OFF-ANY'

// Report a breakdown: a plant machine, or anything in the office and building.
export function ReportForm({ data, accent, onDone, onOpenTicket }: { data: MntData; accent: Accent; onDone: (machine: string | null) => void; onOpenTicket: (key: string) => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  // The commercial office starts on its own list; the floor starts on the machines.
  const [office, setOffice] = useState(user?.role === 'rm_office')
  const [place, setPlace] = useState('')
  const [machine, setMachine] = useState<string | null>(null)
  const [stopped, setStopped] = useState<boolean | null>(null)
  const [problem, setProblem] = useState('')
  const [big, setBig] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const facility = isFacility(data, machine)
  const list = data.machines.filter((m) => m.active && (isFacility(data, m.code) === office || m.code === ANYTHING))
  const already = data.tickets.filter((k) => k.machine === machine && isOpen(k))

  const missing =
    !machine ? t('Choose what is not working', 'क्या खराब है, चुनें')
    : facility && !place.trim() ? t('Write where it is', 'कहाँ है, लिखें')
    : stopped == null ? t('Say if it is working', 'चल रहा है या नहीं, बताएँ')
    : !problem.trim() ? t('Write what is wrong', 'क्या खराबी है, लिखें')
    : null

  function pick(next: boolean) {
    if (next === office) return
    setOffice(next)
    setMachine(null)
    setStopped(null)
  }

  function send() {
    if (!user || !machine || stopped == null || saving || missing) return
    setSaving(true)
    try {
      reportBreakdown(user, { machine, place: facility ? place : '', stopped, problem, big })
      onDone(machine)
    } catch (err) {
      setSaving(false)
      setError(readableError(err, t))
    }
  }

  return (
    <div className="space-y-5">
      <button type="button" onClick={() => onDone(null)} className="min-h-11 font-semibold text-slate-200">‹ {t('Back', 'वापस')}</button>
      <h1 className="text-2xl font-bold text-slate-100">{t('What is not working?', 'क्या खराब है?')}</h1>
      <div className="grid grid-cols-2 gap-2">
        {[{ on: !office, value: false, label: t('Plant machine', 'प्लांट की मशीन') }, { on: office, value: true, label: t('Office and building', 'ऑफ़िस और बिल्डिंग') }].map((g) => (
          <button key={g.label} type="button" aria-pressed={g.on} onClick={() => pick(g.value)} className={`min-h-12 rounded-xl border-2 px-2 font-semibold ${g.on ? 'border-slate-100 text-slate-100' : 'border-slate-700 text-slate-400'}`}>{g.label}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {list.map((m) => (
          <button
            key={m.code}
            type="button"
            aria-pressed={machine === m.code}
            onClick={() => setMachine(m.code)}
            className={`min-h-14 rounded-xl border px-2 text-sm font-semibold ${machine === m.code ? 'border-emerald-500 bg-emerald-500 text-on-accent' : 'border-slate-600 bg-slate-800/60 text-slate-100'}`}
          >
            {t(m.name, m.nameHi)}
          </button>
        ))}
      </div>
      {facility && (
        <label className="block space-y-1">
          <span className="font-semibold text-slate-200">{t('Where is it?', 'कहाँ है?')}</span>
          <input value={place} onChange={(e) => setPlace(e.target.value)} placeholder={t('Example: accounts room', 'जैसे: अकाउंट्स का कमरा')} className={inputClass} />
        </label>
      )}
      {already.length > 0 && (
        <div className="space-y-2">
          <Alert tone="amber"><b>{facility ? t('Already reported for this item:', 'इस सामान की पहले से खुली खराबी:') : t('This machine already has an open breakdown.', 'इस मशीन में पहले से खराबी खुली है।')}</b> {facility ? t('Report only if yours is a different one.', 'तभी बताएँ जब आपकी वाली अलग हो।') : t('Report only if this is a different problem.', 'तभी बताएँ जब खराबी अलग हो।')}</Alert>
          {already.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => onOpenTicket(k.key)} />)}
        </div>
      )}
      <div className="space-y-2">
        <p className="font-semibold text-slate-200">{facility ? t('Is it working?', 'क्या काम कर रहा है?') : t('Is it running?', 'क्या चल रही है?')}</p>
        <div className="flex gap-2">
          <Choice on={stopped === true} tone="bad" onClick={() => setStopped(true)}>{facility ? t('Not working', 'काम नहीं कर रहा') : t('Stopped', 'बंद है')}</Choice>
          <Choice on={stopped === false} tone="warn" onClick={() => setStopped(false)}>{facility ? t('Working with a problem', 'खराबी के साथ चल रहा है') : t('Running with a problem', 'खराबी के साथ चालू')}</Choice>
        </div>
      </div>
      <label className="block space-y-1">
        <span className="font-semibold text-slate-200">{t('What is wrong?', 'क्या खराबी है?')}</span>
        <textarea rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder={t('One line is enough', 'एक लाइन काफ़ी है')} className={inputClass} />
      </label>
      <label className="flex min-h-12 items-center gap-3">
        <input type="checkbox" checked={big} onChange={(e) => setBig(e.target.checked)} className="h-6 w-6" />
        <span className="text-slate-200">{t('Big breakdown, will take over a day (Admin will see it)', 'बड़ी खराबी, एक दिन से ज़्यादा लगेगा (एडमिन को दिखेगी)')}</span>
      </label>
      {error && <Alert tone="red">{error}</Alert>}
      {missing && <p className="text-sm text-slate-300">{missing}</p>}
      <Button accent={accent} disabled={missing != null || saving} onClick={send} className="w-full">{t('Send to Maintenance', 'मेंटेनेंस को भेजें')}</Button>
    </div>
  )
}
