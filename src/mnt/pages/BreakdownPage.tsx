import { useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { doNotUse, isOpen, toConfirm } from '../lib/mntLogic'
import { useMnt } from '../lib/useMnt'
import { Alert, Button, Heading, TicketCard, UploadStatus, useNames, type Accent } from '../components/mntUi'
import { TicketDetail } from '../components/TicketDetail'
import { ReportForm } from './ReportForm'

// The "Breakdown" tab inside the Furnace and Raw Material apps, for every login that does not open
// the Maintenance app: report anything broken in the company, see what not to use, follow repairs.
export function BreakdownPage({ accent = 'furnace' }: { accent?: Accent }) {
  const { user } = useAuth()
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
  if (chosen) return frame(<TicketDetail key={chosen.key} ticket={chosen} data={data} now={now} accent={accent} onBack={() => setOpenKey(null)} />)
  if (reporting) {
    return frame(
      <ReportForm
        data={data}
        accent={accent}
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
  const mine = toConfirm(data, user)
  const fixed = data.tickets.filter((k) => !mine.includes(k)).filter((k) => k.status === 'fixed' || k.status === 'verified').slice(0, 10)
  const banned = [...new Set(data.tickets.filter(doNotUse).map((k) => k.machine))]
  return frame(
    <>
      <h1 className="text-2xl font-bold text-slate-100">{t('Breakdown', 'खराबी')}</h1>
      {sent && <Alert tone="green"><b>{names.machine(sent)}</b>: {t('sent to Maintenance', 'मेंटेनेंस को भेज दिया')}</Alert>}
      {mine.length > 0 && (
        <section className="space-y-2">
          <Heading>{t(`Fixed: please confirm it is working (${mine.length})`, `ठीक हुआ: पुष्टि करें कि काम कर रहा है (${mine.length})`)}</Heading>
          {mine.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => settled() && setOpenKey(k.key)} />)}
        </section>
      )}
      <Button accent={accent} onClick={() => { if (!settled()) return; setSent(null); setReporting(true); window.scrollTo({ top: 0 }) }} className="w-full">{t('Report a breakdown', 'खराबी बताएँ')}</Button>
      {banned.length > 0 && (
        <Alert tone="red">
          <p className="text-base font-bold">{t('Do not use', 'इस्तेमाल न करें')}: {banned.map(names.machine).join(', ')}</p>
        </Alert>
      )}
      <section className="space-y-2">
        <Heading>{t(`Open now (${open.length})`, `अभी खुले (${open.length})`)}</Heading>
        {open.length === 0 && <p className="text-slate-400">{t('No open breakdown.', 'कोई खराबी खुली नहीं।')}</p>}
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
