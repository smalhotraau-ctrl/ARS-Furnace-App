import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { canConfirm, dayIst, doNotUse, downMinutes, hoursOpen, isLong } from '../lib/mntLogic'
import { ticketStep } from '../lib/mntService'
import type { StepKind } from '../lib/mntStore'
import type { MntData, Ticket } from '../lib/mntTypes'
import { liveFor, ticketRef } from '../lib/passLogic'
import type { PassData } from '../lib/passTypes'
import { PassCard, WarrantyNotice } from './passUi'
import { Alert, Button, Card, StatusChip, formatWhen, inputClass, useNames, useReporter, type Accent } from './mntUi'

// One breakdown, for every role. The buttons follow the role: Maintenance starts and finishes,
// Plant Head / Owner verify, send back or cancel. Office items are confirmed by whoever reported them.
export function TicketDetail({ ticket, data, passes = null, now, accent = 'mnt', onBack, onOpenPass, onSendOut }: { ticket: Ticket; data: MntData; passes?: PassData | null; onOpenPass?: (key: string) => void; onSendOut?: (ticketKey: string) => void; now: Date; accent?: Accent; onBack: () => void }) {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const names = useNames(data)
  const reporter = useReporter()
  const [note, setNote] = useState('')
  const [parts, setParts] = useState('')
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!user) return null

  const isMaintenance = user.role === 'maintenance'
  const isOffice = user.role === 'plant_head' || user.role === 'admin_owner'
  const confirms = canConfirm(ticket, user)
  const open = ticket.status === 'reported' || ticket.status === 'started'
  const down = downMinutes(ticket)
  const sentOut = passes?.passes.filter((p) => p.ticketKey === ticket.key) ?? []

  function step(kind: StepKind, text = '', usedParts = '') {
    if (!user) return
    try {
      ticketStep(user, ticket.key, kind, text, usedParts)
      setNote('')
      setParts('')
      setReason('')
      setCancelling(false)
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }

  const stepLabel: Record<StepKind, string> = {
    started: t('Repair started', 'काम शुरू'),
    fixed: t('Fixed', 'ठीक हुआ'),
    verified: t('Verified', 'जाँचा गया'),
    sent_back: t('Sent back', 'वापस भेजा'),
    cancelled: t('Cancelled', 'रद्द किया'),
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-11 font-semibold text-slate-200">‹ {t('Back', 'वापस')}</button>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">{names.machine(ticket.machine)}</h1>
          <p className="text-sm text-slate-400">
            {ticket.no != null ? `${t('Ticket', 'टिकट')} ${ticketRef(ticket)}` : t('Not uploaded yet', 'अभी अपलोड नहीं हुआ')}{ticket.facility ? '' : ` · ${ticket.machine}`}
          </p>
          {ticket.place && <p className="break-words font-semibold text-slate-200">{ticket.place}</p>}
        </div>
        <StatusChip ticket={ticket} />
      </div>

      {doNotUse(ticket) && <Alert tone="red"><p className="text-base font-bold">{t('Do not use this machine', 'यह मशीन इस्तेमाल न करें')}</p></Alert>}
      {isOffice && isLong(ticket, now) && (
        <Alert tone="amber">
          {ticket.big ? t('Marked as a big breakdown. ', 'बड़ी खराबी बताई गई। ') : ''}
          {t(`Open for ${hoursOpen(ticket, now)} hours.`, `${hoursOpen(ticket, now)} घंटे से खुला है।`)}
        </Alert>
      )}

      {open && <WarrantyNotice list={liveFor(passes, ticket.machine, dayIst(now))} />}

      <Card className="space-y-1">
        {ticket.pointEn && <p className="text-sm text-slate-300">{t(ticket.pointEn, ticket.pointHi ?? ticket.pointEn)}</p>}
        <p className="break-words text-lg font-semibold text-slate-100">{ticket.problem}</p>
        <p className="text-sm text-slate-400">
          {ticket.fromCheck ? t('Found in the daily check', 'रोज़ की जाँच में मिला') : ticket.facility ? (ticket.stopped ? t('Not working', 'काम नहीं कर रहा') : t('Working with a problem', 'खराबी के साथ चल रहा है')) : ticket.stopped ? t('Machine stopped', 'मशीन बंद') : t('Running with a problem', 'खराबी के साथ चालू')}
        </p>
      </Card>

      <ol className="space-y-3">
        {[{ key: 'r', label: t('Reported', 'बताया गया'), by: reporter(ticket), at: ticket.at, note: null as string | null, parts: null as string | null, pending: ticket.pending },
          ...ticket.events.map((e) => ({ key: e.key, label: stepLabel[e.kind], by: e.by, at: e.at, note: e.note, parts: e.parts, pending: e.pending }))].map((s) => (
          <li key={s.key} className="flex gap-3">
            <span aria-hidden className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-emerald-500" />
            <span className="min-w-0">
              <span className="block font-semibold text-slate-100">{s.label}</span>
              <span className="block text-sm text-slate-400">
                {s.by} · {formatWhen(s.at, language)}
                {s.pending ? ` · ${t('not uploaded yet', 'अभी अपलोड नहीं')}` : ''}
              </span>
              {s.note && <span className="block break-words text-slate-200">{s.note}</span>}
              {s.parts && <span className="block break-words text-sm text-slate-300">{t('Parts used', 'लगे पार्ट्स')}: {s.parts}</span>}
            </span>
          </li>
        ))}
      </ol>
      {down != null && (
        <p className="text-slate-200">{t('From report to fixed', 'बताने से ठीक होने तक')}: <b>{names.duration(down)}</b></p>
      )}

      {passes && onOpenPass && sentOut.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-200">{t('Gate passes for this repair', 'इस मरम्मत के गेट पास')} ({sentOut.length})</h2>
          {sentOut.map((p) => <PassCard key={p.key} pass={p} data={passes} today={dayIst(now)} onOpen={() => onOpenPass(p.key)} />)}
        </section>
      )}
      {error && <Alert tone="red">{error}</Alert>}
      {isMaintenance && open && onSendOut && !ticket.pending && (
        <Button kind="plain" onClick={() => onSendOut(ticket.key)} className="w-full">{t('Send an item out for repair (gate pass)', 'सामान मरम्मत के लिए बाहर भेजें (गेट पास)')}</Button>
      )}

      {isMaintenance && ticket.status === 'reported' && (
        <Button accent={accent} onClick={() => step('started')} className="w-full">{t('Start repair', 'काम शुरू करें')}</Button>
      )}
      {isMaintenance && ticket.status === 'started' && (
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-200">{t('What did you do?', 'क्या काम किया?')}</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className={inputClass} placeholder={t('Example: changed blower bearing', 'जैसे: ब्लोअर बेयरिंग बदली')} />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-200">{t('Parts used, if any', 'लगे पार्ट्स, अगर कोई')}</span>
            <input value={parts} onChange={(e) => setParts(e.target.value)} className={inputClass} />
          </label>
          <Button accent={accent} disabled={!note.trim()} onClick={() => step('fixed', note, parts)} className="w-full">{ticket.facility ? t('It is fixed', 'ठीक हो गया') : t('Machine is fixed', 'मशीन ठीक है')}</Button>
        </div>
      )}
      {!confirms && ticket.status === 'fixed' && <Alert tone="green">{ticket.facility ? t(`Waiting for ${ticket.by} to confirm it is working.`, `${ticket.by} की पुष्टि बाकी कि यह काम कर रहा है।`) : t('Waiting for the Plant Manager to verify.', 'प्लांट मैनेजर की जाँच बाकी।')}</Alert>}

      {confirms && ticket.status === 'fixed' && !cancelling && (
        <div className="space-y-3">
          {ticket.facility && <p className="text-lg font-semibold text-slate-100">{t('Maintenance says it is fixed. Is it working?', 'मेंटेनेंस ने ठीक बताया है। क्या काम कर रहा है?')}</p>}
          <Button accent={accent} onClick={() => step('verified')} className="w-full">{ticket.facility ? t('Yes, it is working', 'हाँ, काम कर रहा है') : t('Verified, machine is running', 'जाँच लिया, मशीन चल रही है')}</Button>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-200">{t('Not fixed? Say why', 'ठीक नहीं हुआ? कारण लिखें')}</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
          </label>
          <Button kind="plain" disabled={!reason.trim()} onClick={() => step('sent_back', reason)} className="w-full">{t('Send back to Maintenance', 'मेंटेनेंस को वापस भेजें')}</Button>
        </div>
      )}
      {isOffice && (open || ticket.status === 'fixed') && (
        cancelling ? (
          <div className="space-y-3 rounded-2xl border border-slate-600 p-4">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-200">{t('Why was this ticket a mistake?', 'यह टिकट गलती क्यों थी?')}</span>
              <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
            </label>
            <div className="flex gap-2">
              <Button kind="plain" onClick={() => setCancelling(false)} className="flex-1">{t('Keep ticket', 'टिकट रखें')}</Button>
              <Button kind="plain" disabled={!reason.trim()} onClick={() => step('cancelled', reason)} className="flex-1">{t('Cancel ticket', 'टिकट रद्द करें')}</Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setCancelling(true)} className="min-h-11 text-sm font-semibold text-slate-300 underline">
            {t('Opened by mistake? Cancel this ticket', 'गलती से खुला? टिकट रद्द करें')}
          </button>
        )
      )}
    </div>
  )
}
