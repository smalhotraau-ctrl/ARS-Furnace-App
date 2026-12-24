import { useState, type ReactNode } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { describeRequest } from '../lib/describeRequest'
import { CHECK_DEADLINE_HOUR, addDays, dailyMachines, dayIst, hourIst, hoursOpen, isLong, isOpen, missedOn, runFor, toConfirm } from '../lib/mntLogic'
import { decideChange, setClosedDay } from '../lib/mntService'
import type { MntData, Ticket } from '../lib/mntTypes'
import { daysLate, passNo, passTitle } from '../lib/passLogic'
import type { PassData } from '../lib/passTypes'
import { unanswered } from '../../stock/stockLogic'
import type { StockData } from '../../stock/stockTypes'
import { Alert, Button, Card, Chip, Heading, TicketCard, formatDay, runTone, useNames } from '../components/mntUi'

function Item({ title, detail, tone, children }: { title: string; detail?: string; tone: 'red' | 'amber' | 'green' | 'plain'; children?: ReactNode }) {
  const colour = { red: 'text-red-300', amber: 'text-amber-300', green: 'text-emerald-300', plain: 'text-slate-300' }[tone]
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-lg font-bold text-slate-100">{title}</p>
        {detail && <p className={`break-words ${colour}`}>{detail}</p>}
      </div>
      {children && <div className="flex gap-2">{children}</div>}
    </Card>
  )
}

// Plant Head / Owner home. Plant Head: what the floor finished or missed. Owner: only what is stuck
// or needs his approval. Both see the whole plant below.
export function OfficeTodayPage({ data, stock, onOpenStock, passes, now, reload, onOpenTicket, onOpenMachine, onOpenPass }: {
  data: MntData
  stock: StockData | null
  onOpenStock: () => void
  passes: PassData | null
  onOpenPass: (key: string) => void
  now: Date
  reload: () => Promise<void>
  onOpenTicket: (key: string) => void
  onOpenMachine: (code: string) => void
}) {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const names = useNames(data)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isOwner = user?.role === 'admin_owner'

  const today = dayIst(now)
  const yesterday = addDays(today, -1)
  const closedToday = data.closedDays.includes(today)
  const machines = dailyMachines(data)
  const doneToday = machines.filter((m) => runFor(data, m.code, today))
  const toVerify = data.tickets.filter((k) => k.status === 'fixed' && !k.facility)
  const myOffice = toConfirm(data, user)
  // The Owner can confirm these if the person who reported is away.
  const waiting = isOwner ? data.tickets.filter((k) => k.status === 'fixed' && k.facility && !myOffice.includes(k)) : []
  const open = data.tickets.filter(isOpen)
  const long = open.filter((k) => isLong(k, now))
  const pending = data.requests.filter((r) => r.status === 'pending')
  const added = data.requests.filter((r) => r.byMaintenance)
  const missedYesterday = missedOn(data, yesterday)
  const missedToday = hourIst(now) >= CHECK_DEADLINE_HOUR ? missedOn(data, today) : []
  const older = [2, 3, 4, 5, 6, 7].map((n) => addDays(today, -n)).map((day) => ({ day, list: missedOn(data, day) })).filter((x) => x.list.length > 0)
  const list = (ms: { code: string }[]) => ms.map((m) => names.machine(m.code)).join(', ')

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const verifyItem = (k: Ticket) => (
    <Item key={k.key} tone="green" title={`${names.machine(k.machine)}: ${t('fixed, please verify', 'ठीक हुई, कृपया जाँचें')}`} detail={[...k.events].reverse().find((e) => e.kind === 'fixed')?.note ?? k.problem}>
      <Button kind="plain" onClick={() => onOpenTicket(k.key)}>{t('Verify', 'जाँचें')}</Button>
    </Item>
  )
  const verifyItems = toVerify.map(verifyItem)
  const officeItems = myOffice.map(verifyItem)
  const missedItems = [
    ...(missedToday.length > 0 ? [<Item key="mt" tone="amber" title={t(`${missedToday.length} machines not checked today`, `आज ${missedToday.length} मशीनें नहीं जाँची गईं`)} detail={list(missedToday)} />] : []),
    ...(missedYesterday.length > 0
      ? [
          <Item key="my" tone="amber" title={t(`${missedYesterday.length} machines not checked yesterday`, `कल ${missedYesterday.length} मशीनें नहीं जाँची गईं`)} detail={`${list(missedYesterday)}. ${t('Maintenance can fill them today, marked late.', 'मेंटेनेंस आज भर सकता है, देर से मानी जाएगी।')}`}>
            <Button kind="plain" disabled={busy} onClick={() => void run(() => setClosedDay(yesterday, true))}>{t('Plant was closed', 'प्लांट बंद था')}</Button>
          </Item>,
        ]
      : []),
  ]
  const longItems = long.map((k) => (
    <Item key={k.key} tone="red" title={`${names.machine(k.machine)}: ${t(`open for ${hoursOpen(k, now)} hours`, `${hoursOpen(k, now)} घंटे से खुला`)}`} detail={k.problem + (k.big ? ` · ${t('marked as big', 'बड़ी खराबी')}` : '')}>
      <Button kind="plain" onClick={() => onOpenTicket(k.key)}>{t('See', 'देखें')}</Button>
    </Item>
  ))
  const changeItems = pending.map((r) => {
    const d = describeRequest(r, data, t)
    return (
      <Item key={r.id} tone="plain" title={d.title} detail={`${d.detail} · ${r.by}`}>
        {isOwner ? (
          <>
            <Button kind="plain" disabled={busy} onClick={() => void run(() => decideChange(r.id, false))}>{t('Reject', 'अस्वीकार')}</Button>
            <Button disabled={busy} onClick={() => void run(() => decideChange(r.id, true))} className="!min-h-12 !text-base">{t('Approve', 'स्वीकृत')}</Button>
          </>
        ) : (
          <Chip tone="amber">{t('Waiting for Admin', 'एडमिन की स्वीकृति बाकी')}</Chip>
        )}
      </Item>
    )
  })

  // Plant Head or Owner: either one can approve, so both see these.
  const passItems = (passes?.passes ?? []).filter((p) => p.status === 'waiting' || p.status === 'stopped' || daysLate(p, today) > 0).map((p) => {
    const late = daysLate(p, today)
    const no = passNo(p) ?? ''
    const stopped = [...p.events].reverse().find((e) => e.kind === 'stopped')?.note
    return (
      <Item key={p.key} tone={p.status === 'waiting' ? 'plain' : 'red'}
        title={`${passTitle(p)}: ${p.status === 'waiting' ? t('gate pass to approve', 'गेट पास मंज़ूर करें') : p.status === 'stopped' ? t('stopped at the gate', 'गेट पर रोका गया') : late === 1 ? t('1 day late from repair', 'मरम्मत से 1 दिन देर') : t(`${late} days late from repair`, `मरम्मत से ${late} दिन देर`)}`}
        detail={`${no} · ${p.vendor}${p.status === 'stopped' && stopped ? ` · ${stopped}` : ''}`}>
        <Button kind="plain" onClick={() => onOpenPass(p.key)}>{t('Open', 'खोलें')}</Button>
      </Item>
    )
  })

  const missing = stock ? unanswered(stock) : []
  const stockItems = missing.length > 0 ? [
    <Item key="stock" tone="red" title={missing.length === 1 ? t('Stock: 1 item counted short', 'स्टॉक: 1 आइटम कम निकला') : t(`Stock: ${missing.length} items counted short`, `स्टॉक: ${missing.length} आइटम कम निकले`)} detail={missing.map((e) => e.name).join(', ')}>
      <Button kind="plain" onClick={onOpenStock}>{t('Open', 'खोलें')}</Button>
    </Item>,
  ] : []

  const mine = isOwner ? [...passItems, ...stockItems, ...officeItems, ...longItems, ...changeItems] : [...passItems, ...stockItems, ...verifyItems, ...officeItems, ...missedItems, ...longItems]
  const others = isOwner ? [...verifyItems, ...missedItems] : changeItems

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">
            {mine.length === 0 ? t('Nothing needs you now', 'अभी आपके लिए कुछ नहीं') : mine.length === 1 ? t('1 thing needs you', '1 काम आपके लिए') : t(`${mine.length} things need you`, `${mine.length} काम आपके लिए`)}
          </h1>
          <p className="text-slate-400">{formatDay(today, language)}</p>
        </div>
        <Button kind="plain" disabled={busy} onClick={() => void run(() => setClosedDay(today, !closedToday))}>
          {closedToday ? t('Plant is marked closed today. Undo', 'आज प्लांट बंद है। वापस लें') : t('Plant closed today', 'आज प्लांट बंद है')}
        </Button>
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      {mine.length > 0 && <div className="grid gap-3 lg:grid-cols-2">{mine}</div>}
      {others.length > 0 && (
        <section className="space-y-2">
          <Heading>{isOwner ? t('With the Plant Manager', 'प्लांट मैनेजर के पास') : t('Waiting for the Admin', 'एडमिन के पास')}</Heading>
          <div className="grid gap-3 lg:grid-cols-2">{others}</div>
        </section>
      )}

      {waiting.length > 0 && (
        <section className="space-y-2">
          <Heading>{t(`Fixed, waiting for the person who reported (${waiting.length})`, `ठीक हुआ, बताने वाले की पुष्टि बाकी (${waiting.length})`)}</Heading>
          <p className="text-sm text-slate-400">{t('If that person is away, you can confirm it.', 'वह व्यक्ति न हो तो आप पुष्टि कर सकते हैं।')}</p>
          <div className="grid gap-3 lg:grid-cols-3">{waiting.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => onOpenTicket(k.key)} />)}</div>
        </section>
      )}

      <section className="space-y-2">
        <Heading>{t(`Today’s checks: ${doneToday.length} of ${machines.length} done`, `आज की जाँच: ${machines.length} में से ${doneToday.length} हुई`)}</Heading>
        {data.firstCheck == null && <p className="text-sm text-slate-400">{t('No check has been saved yet. Missed checks are counted from the first one.', 'अभी कोई जाँच सेव नहीं हुई। छूटी जाँच पहली जाँच के बाद से गिनी जाती है।')}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {machines.map((m) => {
            const tone = runTone(runFor(data, m.code, today))
            const look = {
              ok: ['border-emerald-500/60 bg-emerald-950/60', 'text-emerald-300', t('Fine', 'ठीक')],
              bad: ['border-red-500/60 bg-red-950/60', 'text-red-300', t('Problem', 'खराबी')],
              idle: ['border-slate-600 bg-slate-700', 'text-slate-200', t('Not running', 'बंद')],
              none: ['border-dashed border-slate-500', 'text-slate-400', t('Not checked yet', 'अभी नहीं जाँची')],
            }[tone]
            return (
              <button key={m.code} type="button" onClick={() => onOpenMachine(m.code)} className={`min-h-16 rounded-xl border px-3 py-2 text-left ${look[0]}`}>
                <span className="block font-semibold text-slate-100">{t(m.name, m.nameHi)}</span>
                <span className={`block text-sm ${look[1]}`}>{look[2]}</span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="space-y-2">
        <Heading>{t(`Open breakdowns (${open.length})`, `खुली खराबियाँ (${open.length})`)}</Heading>
        {open.length === 0 && <p className="text-slate-400">{t('No open breakdown.', 'कोई खराबी खुली नहीं।')}</p>}
        <div className="grid gap-3 lg:grid-cols-3">{open.map((k) => <TicketCard key={k.key} ticket={k} data={data} onOpen={() => onOpenTicket(k.key)} />)}</div>
      </section>

      {added.length > 0 && (
        <section className="space-y-2">
          <Heading>{t(`Added by Maintenance, last 14 days (${added.length})`, `मेंटेनेंस ने जोड़ा, पिछले 14 दिन (${added.length})`)}</Heading>
          <p className="text-sm text-slate-400">{t('Added by mistake? Take it off the list in Machines.', 'गलती से जोड़ा? मशीनें में जाकर सूची से हटाएँ।')}</p>
          <ul className="space-y-1 text-slate-300">{added.map((r) => <li key={r.id}><b>{describeRequest(r, data, t).detail}</b> · {r.by} · {formatDay(dayIst(r.at), language)}</li>)}</ul>
        </section>
      )}

      {older.length > 0 && (
        <section className="space-y-2">
          <Heading>{t('Checks missed in the last 7 days', 'पिछले 7 दिन में छूटी जाँच')}</Heading>
          <ul className="space-y-1 text-slate-300">{older.map((x) => <li key={x.day}><b>{formatDay(x.day, language)}</b>: {list(x.list)}</li>)}</ul>
        </section>
      )}
    </div>
  )
}
