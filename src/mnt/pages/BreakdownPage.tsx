import { useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { doNotUse, isOpen } from '../lib/mntLogic'
import { reportBreakdown } from '../lib/mntService'
import { useMnt } from '../lib/useMnt'
import type { MntData } from '../lib/mntTypes'
import { Alert, Button, Choice, Heading, TicketCard, UploadStatus, inputClass, useNames } from '../components/mntUi'
import { TicketDetail } from '../components/TicketDetail'

// Supervisor's "Breakdown" tab inside the Furnace app: report, see what not to use, follow repairs.
export function BreakdownPage() {
  const { t } = useLanguage()
  const { data, queue, error, now, reload } = useMnt()
  const names = useNames(data)
  const [reporting, setReporting] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  // The second tap of a double tap on Send lands on this list: it must not open anything.
  const sentAt = useRef(0)
  const settled = () => Date.now() - sentAt.current > 600

  const frame = (content: ReactNode) => (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <UploadStatus queue={queue} error={error} onRetry={() => void reload()} />
      {content}
    </main>
  )
  if (!data) return frame(!error && <p className="text-slate-300">{navigator.onLine ? t('Loading…', 'लोड हो रहा है…') : t('Connect to the internet once to load the machine list.', 'मशीन सूची के लिए एक बार इंटरनेट जोड़ें।')}</p>)

  const chosen = data.tickets.find((k) => k.key === openKey)
  if (chosen) return frame(<TicketDetail key={chosen.key} ticket={chosen} data={data} now={now} accent="furnace" onBack={() => setOpenKey(null)} />)
  if (reporting) {
    return frame(
      <ReportForm
        data={data}
        onOpenTicket={(key) => {
          setReporting(false)
          setOpenKey(key)
        }}
        onDone={(machine) => {
          setReporting(false)
          setSent(machine)
          sentAt.current = Date.now()
          window.scrollTo({ top: 0 })
        }}
      />,
    )
  }

  const open = data.tickets.filter(isOpen)
  const fixed = data.tickets.filter((k) => k.status === 'fixed' || k.status === 'verified').slice(0, 10)
  const banned = [...new Set(data.tickets.filter(doNotUse).map((k) => k.machine))]
  return frame(
    <>
      <h1 className="text-2xl font-bold text-slate-100">{t('Breakdown', 'खराबी')}</h1>
      {sent && <Alert tone="green"><b>{names.machine(sent)}</b>: {t('sent to Maintenance', 'मेंटेनेंस को भेज दिया')}</Alert>}
      <Button accent="furnace" onClick={() => { if (!settled()) return; setSent(null); setReporting(true); window.scrollTo({ top: 0 }) }} className="w-full">{t('Report a breakdown', 'खराबी बताएँ')}</Button>
      {banned.length > 0 && (
        <Alert tone="red">
          <p className="text-base font-bold">{t('Do not use', 'इस्तेमाल न करें')}: {banned.map(names.machine).join(', ')}</p>
        </Alert>
      )}
      <section className="space-y-2">
        <Heading>{t(`Open now (${open.length})`, `अभी खुले (${open.length})`)}</Heading>
        {open.length === 0 && <p className="text-slate-400">{t('No machine has an open breakdown.', 'किसी मशीन में खराबी नहीं।')}</p>}
        {open.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => settled() && setOpenKey(k.key)} />)}
      </section>
      {fixed.length > 0 && (
        <section className="space-y-2">
          <Heading>{t('Fixed lately', 'हाल में ठीक हुए')}</Heading>
          {fixed.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => settled() && setOpenKey(k.key)} />)}
        </section>
      )}
    </>,
  )
}

function ReportForm({ data, onDone, onOpenTicket }: { data: MntData; onDone: (machine: string | null) => void; onOpenTicket: (key: string) => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [machine, setMachine] = useState<string | null>(null)
  const [stopped, setStopped] = useState<boolean | null>(null)
  const [problem, setProblem] = useState('')
  const [big, setBig] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const already = data.tickets.filter((k) => k.machine === machine && isOpen(k))

  function send() {
    if (!user || !machine || stopped == null || saving) return
    setSaving(true)
    try {
      reportBreakdown(user, { machine, stopped, problem, big })
      onDone(machine)
    } catch (err) {
      setSaving(false)
      setError(readableError(err, t))
    }
  }

  return (
    <div className="space-y-5">
      <button type="button" onClick={() => onDone(null)} className="min-h-11 font-semibold text-slate-200">‹ {t('Back', 'वापस')}</button>
      <h1 className="text-2xl font-bold text-slate-100">{t('Which machine?', 'कौन सी मशीन?')}</h1>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {data.machines.filter((m) => m.active).map((m) => (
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
      {already.length > 0 && (
        <div className="space-y-2">
          <Alert tone="amber"><b>{t('This machine already has an open breakdown.', 'इस मशीन में पहले से खराबी खुली है।')}</b> {t('Report only if this is a different problem.', 'तभी बताएँ जब खराबी अलग हो।')}</Alert>
          {already.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => onOpenTicket(k.key)} />)}
        </div>
      )}
      <div className="space-y-2">
        <p className="font-semibold text-slate-200">{t('Is it running?', 'क्या चल रही है?')}</p>
        <div className="flex gap-2">
          <Choice on={stopped === true} tone="bad" onClick={() => setStopped(true)}>{t('Stopped', 'बंद है')}</Choice>
          <Choice on={stopped === false} tone="warn" onClick={() => setStopped(false)}>{t('Running with a problem', 'खराबी के साथ चालू')}</Choice>
        </div>
      </div>
      <label className="block space-y-1">
        <span className="font-semibold text-slate-200">{t('What is wrong?', 'क्या खराबी है?')}</span>
        <textarea rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder={t('One line is enough', 'एक लाइन काफ़ी है')} className={inputClass} />
      </label>
      <label className="flex min-h-12 items-center gap-3">
        <input type="checkbox" checked={big} onChange={(e) => setBig(e.target.checked)} className="h-6 w-6" />
        <span className="text-slate-200">{t('Big breakdown, will take over a day (Owner will see it)', 'बड़ी खराबी, एक दिन से ज़्यादा लगेगा (मालिक को दिखेगी)')}</span>
      </label>
      {error && <Alert tone="red">{error}</Alert>}
      <Button accent="furnace" disabled={!machine || stopped == null || !problem.trim() || saving} onClick={send} className="w-full">{t('Send to Maintenance', 'मेंटेनेंस को भेजें')}</Button>
    </div>
  )
}
