import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { dayIst } from '../lib/mntLogic'
import { needsRole, passNo } from '../lib/passLogic'
import { setCompany } from '../lib/passService'
import type { MntData } from '../lib/mntTypes'
import type { Company, GatePass, PassData, PassStatus } from '../lib/passTypes'
import { Alert, Button, Card, Heading, inputClass, type Accent } from '../components/mntUi'
import { Field, PassCard } from '../components/passUi'
import { PassDetail } from '../components/PassDetail'
import { PassForm } from './PassForm'

export type PassView = { kind: 'list' } | { kind: 'open'; key: string } | { kind: 'linked'; no: number } | { kind: 'new'; ticketKey: string | null; machine?: string }

// Every gate pass, for Maintenance, Plant Head, Owner and (inside the Raw Material app) the gate.
// The first group is always what waits for this login: the number on its tab.
export function PassesPage({ data, tickets = [], now, view, onView, reload, accent = 'mnt', onOpenTicket }: {
  data: PassData
  tickets?: MntData['tickets']
  now: Date
  view: PassView
  onView: (v: PassView) => void
  reload: () => Promise<void>
  accent?: Accent
  onOpenTicket?: (key: string) => void
}) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [showDone, setShowDone] = useState(false)
  if (!user) return null
  const today = dayIst(now)
  const gate = user.role === 'rm_gate'
  const maintenance = user.role === 'maintenance'
  const back = () => onView({ kind: 'list' })

  if (view.kind === 'new' && maintenance) return <PassForm data={data} tickets={tickets} ticketKey={view.ticketKey} startMachine={view.machine} onBack={back} />
  const chosen = view.kind === 'open' ? data.passes.find((p) => p.key === view.key) : view.kind === 'linked' ? data.passes.find((p) => p.no === view.no) : undefined
  if (chosen) {
    return <PassDetail key={chosen.key} pass={chosen} data={data} now={now} accent={accent} reload={reload} onBack={back}
      onNewPass={maintenance ? () => onView({ kind: 'new', ticketKey: chosen.ticketKey }) : undefined} onOpenTicket={onOpenTicket} />
  }

  const mine = data.passes.filter((p) => needsRole(p, user.role))
  const rest = data.passes.filter((p) => !needsRole(p, user.role))
  const of = (...s: PassStatus[]) => rest.filter((p) => s.includes(p.status))
  const out = of('out').sort((a, b) => a.due.localeCompare(b.due))
  const groups: { title: string; list: GatePass[] }[] = gate
    ? [
        { title: t('Approved, can go out', 'मंज़ूर, बाहर जा सकता है'), list: mine },
        { title: t('Outside, to come back', 'बाहर है, वापस आना है'), list: out },
        { title: t('Not approved, do not let out', 'मंज़ूर नहीं, मत जाने दें'), list: of('waiting', 'stopped') },
      ]
    : maintenance
      ? [
          { title: t('For you: check or correct', 'आपके लिए: जाँचें या सुधारें'), list: mine },
          { title: t('Waiting for Plant Manager or Admin', 'प्लांट मैनेजर या एडमिन की मंज़ूरी बाकी'), list: of('waiting') },
          { title: t('Approved, take it to the gate', 'मंज़ूर, गेट पर ले जाएँ'), list: of('approved') },
          { title: t('Out for repair', 'मरम्मत के लिए बाहर'), list: out },
        ]
      : [
          { title: t('Waiting for your approval', 'आपकी मंज़ूरी बाकी'), list: mine },
          { title: t('Out for repair', 'मरम्मत के लिए बाहर'), list: out },
          { title: t('Approved, not gone out yet', 'मंज़ूर, अभी बाहर नहीं गया'), list: of('approved') },
          { title: t('Came back, Maintenance to check', 'वापस आया, मेंटेनेंस जाँचेगा'), list: of('back') },
        ]
  const done = of('closed', 'rejected', 'cancelled', ...(gate ? (['back'] as const) : []))
  const n = mine.length
  const title = gate
    ? n === 0 ? t('Nothing is approved to go out', 'कुछ भी बाहर जाने के लिए मंज़ूर नहीं') : n === 1 ? t('1 item can go out', '1 सामान बाहर जा सकता है') : t(`${n} items can go out`, `${n} सामान बाहर जा सकते हैं`)
    : n === 0 ? t('No gate pass needs you now', 'अभी कोई गेट पास आपके लिए नहीं') : n === 1 ? t('1 gate pass needs you', '1 गेट पास आपके लिए') : t(`${n} gate passes need you`, `${n} गेट पास आपके लिए`)
  const card = (p: GatePass) => <PassCard key={p.key} pass={p} data={data} today={today} gate={gate} onOpen={() => { onView({ kind: 'open', key: p.key }); window.scrollTo({ top: 0 }) }} />

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{title}</h1>
      {view.kind === 'linked' && <Alert tone="red"><b>{t(`${passNo({ no: view.no })} is not in the app. Do not let the item out.`, `${passNo({ no: view.no })} ऐप में नहीं है। सामान मत जाने दें।`)}</b></Alert>}
      {maintenance && <Button className="w-full" onClick={() => { onView({ kind: 'new', ticketKey: null }); window.scrollTo({ top: 0 }) }}>{t('New gate pass', 'नया गेट पास')}</Button>}
      {user.role === 'admin_owner' && <CompanyDetails company={data.company} reload={reload} />}
      {data.passes.length === 0 && <p className="text-slate-300">{t('No gate pass has been made yet.', 'अभी कोई गेट पास नहीं बना।')}{!gate && !maintenance ? ` ${t('Maintenance makes them.', 'मेंटेनेंस बनाता है।')}` : ''}</p>}
      {groups.filter((g) => g.list.length > 0).map((g) => (
        <section key={g.title} className="space-y-2">
          <Heading>{g.title} ({g.list.length})</Heading>
          <div className="grid gap-3 lg:grid-cols-2">{g.list.map(card)}</div>
        </section>
      ))}
      {done.length > 0 && (
        <section className="space-y-2">
          <button type="button" onClick={() => setShowDone(!showDone)} aria-expanded={showDone} className="min-h-11 font-semibold text-slate-200 underline">{showDone ? t('Hide finished passes', 'पूरे हुए पास छिपाएँ') : t(`Show finished, last 90 days (${done.length})`, `पूरे हुए पास देखें, 90 दिन (${done.length})`)}</button>
          {showDone && <div className="grid gap-3 lg:grid-cols-2">{done.map(card)}</div>}
        </section>
      )}
    </div>
  )
}

function CompanyDetails({ company, reload }: { company: Company; reload: () => Promise<void> }) {
  const { t } = useLanguage()
  const [form, setForm] = useState<Company | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const missing = [!company.address && t('address', 'पता'), !company.gstin && t('GST number', 'जीएसटी नंबर')].filter(Boolean).join(t(' and ', ' और '))
  if (!form) {
    const button = <button type="button" onClick={() => setForm(company)} className="min-h-11 font-semibold underline">{t('Company details on the pass', 'पास पर कंपनी की जानकारी')}</button>
    return missing ? <Alert tone="amber">{t(`The printed pass has no ${missing} yet.`, `छपे पास पर अभी ${missing} नहीं है।`)} {button}</Alert> : <div className="text-sm text-slate-300">{button}</div>
  }
  const input = (key: keyof Company, label: string) => <Field label={label}><input value={form[key] ?? ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
  async function saveDetails() {
    if (!form || busy) return
    setBusy(true)
    setError(null)
    try {
      await setCompany(form)
      await reload()
      setForm(null)
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="max-w-2xl space-y-3">
      <Heading>{t('Company details on the printed pass', 'छपे पास पर कंपनी की जानकारी')}</Heading>
      {input('name', t('Company name', 'कंपनी का नाम'))}
      {input('address', t('Factory address', 'फैक्ट्री का पता'))}
      {input('gstin', t('GST number', 'जीएसटी नंबर'))}
      {input('phone', t('Phone', 'फ़ोन'))}
      {error && <Alert tone="red">{error}</Alert>}
      <div className="flex gap-2">
        <Button kind="plain" className="flex-1" disabled={busy} onClick={() => setForm(null)}>{t('Close', 'बंद करें')}</Button>
        <Button className="flex-1 !min-h-12 !text-base" disabled={busy} onClick={() => void saveDetails()}>{t('Save', 'सेव करें')}</Button>
      </div>
    </Card>
  )
}
