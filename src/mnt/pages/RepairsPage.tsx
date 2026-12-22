import { useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { hoursOpen, isLong, isOpen, toConfirm } from '../lib/mntLogic'
import type { MntData, Ticket } from '../lib/mntTypes'
import type { PassData } from '../lib/passTypes'
import { Alert, Button, Heading, TicketCard, useNames } from '../components/mntUi'
import { TicketDetail } from '../components/TicketDetail'
import { ReportForm } from './ReportForm'

// Every breakdown: open ones first (they are what the tab's number counts), then those waiting for
// the Plant Head, then the last 30 days.
export function RepairsPage({ data, passes, now, openKey, onOpen, onOpenPass, onSendOut }: { data: MntData; passes: PassData | null; onOpenPass: (key: string) => void; onSendOut?: (ticketKey: string) => void; now: Date; openKey: string | null; onOpen: (key: string | null) => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [showClosed, setShowClosed] = useState(false)
  const names = useNames(data)
  const [reporting, setReporting] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  // The second tap of a double tap on Send lands on this list: it must not open anything.
  const sentAt = useRef(0)
  const settled = () => Date.now() - sentAt.current > 600
  const chosen = data.tickets.find((k) => k.key === openKey)
  if (chosen) return <TicketDetail key={chosen.key} ticket={chosen} data={data} passes={passes} onOpenPass={onOpenPass} onSendOut={onSendOut} now={now} onBack={() => onOpen(null)} />

  if (reporting) {
    return (
      <div className="mx-auto max-w-2xl">
        <ReportForm
          data={data}
          accent="mnt"
          onOpenTicket={(key) => { setReporting(false); onOpen(key) }}
          onDone={(machine) => { setReporting(false); setSent(machine); sentAt.current = Date.now(); window.scrollTo({ top: 0 }) }}
        />
      </div>
    )
  }

  const office = user?.role === 'plant_head' || user?.role === 'admin_owner'
  const open = data.tickets.filter(isOpen)
  const mine = toConfirm(data, user)
  const fixed = data.tickets.filter((k) => k.status === 'fixed' && !mine.includes(k))
  const closed = data.tickets.filter((k) => k.status === 'verified' || k.status === 'cancelled')
  const groups = [
    { title: t('Fixed: please confirm it is working', 'ठीक हुआ: पुष्टि करें कि काम कर रहा है'), list: mine },
    { title: t('New', 'नया'), list: open.filter((k) => k.status === 'reported') },
    { title: t('Repair started', 'काम चालू'), list: open.filter((k) => k.status === 'started') },
    { title: office ? t('Fixed, please verify', 'ठीक हुआ, कृपया जाँचें') : t('Fixed, waiting for Plant Manager', 'ठीक हुआ, प्लांट मैनेजर की जाँच बाकी'), list: fixed.filter((k) => !k.facility) },
    { title: t('Fixed, waiting for the person who reported', 'ठीक हुआ, बताने वाले की पुष्टि बाकी'), list: fixed.filter((k) => k.facility) },
  ]
  const card = (k: Ticket) => (
    <TicketCard
      key={k.key}
      ticket={k}
      data={data}
      onOpen={() => settled() && onOpen(k.key)}
      extra={isLong(k, now) ? <span className="block text-sm font-semibold text-red-300">{t(`Open for ${hoursOpen(k, now)} hours, Admin can see it`, `${hoursOpen(k, now)} घंटे से खुला, एडमिन देख सकते हैं`)}</span> : undefined}
    />
  )
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-slate-100">
        {open.length === 0 ? t('Nothing to repair', 'कोई मरम्मत बाकी नहीं') : open.length === 1 ? t('1 breakdown open', '1 खराबी खुली') : t(`${open.length} breakdowns open`, `${open.length} खराबियाँ खुली`)}
      </h1>
      <Button kind="plain" onClick={() => { if (!settled()) return; setSent(null); setReporting(true); window.scrollTo({ top: 0 }) }}>{t('Report a breakdown', 'खराबी बताएँ')}</Button>
      </div>
      {sent && <Alert tone="green"><b>{names.machine(sent)}</b>: {t('breakdown saved', 'खराबी सेव हो गई')}</Alert>}
      {groups.filter((g) => g.list.length > 0).map((g) => (
        <section key={g.title} className="space-y-2">
          <Heading>{g.title} ({g.list.length})</Heading>
          <div className="grid gap-3 lg:grid-cols-2">{g.list.map(card)}</div>
        </section>
      ))}
      {closed.length > 0 && (
        <section className="space-y-2">
          <button type="button" onClick={() => setShowClosed(!showClosed)} aria-expanded={showClosed} className="min-h-11 font-semibold text-slate-200 underline">
            {showClosed ? t('Hide closed tickets', 'बंद टिकट छिपाएँ') : t(`Show closed, last 30 days (${closed.length})`, `बंद टिकट देखें, 30 दिन (${closed.length})`)}
          </button>
          {showClosed && <div className="grid gap-3 lg:grid-cols-2">{closed.map(card)}</div>}
        </section>
      )}
    </div>
  )
}
