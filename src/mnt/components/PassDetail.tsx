import { useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { dayIst } from '../lib/mntLogic'
import { daysLate, liveFor, passTitle } from '../lib/passLogic'
import { confirmPassStep, recordPassStep } from '../lib/passService'
import type { GatePass, PassData, PassStepKind } from '../lib/passTypes'
import { Alert, Button, Card, Heading, formatWhen, inputClass, type Accent } from './mntUi'
import { CallLink, DoneBox, Field, PassChip, PhotoInput, Pick, SavedPhoto, WarrantyNotice, WarrantyTerm, formatDate, formatRs, termOk, usePassNames, type Term } from './passUi'
import { PassPrint } from './PassPrint'

// One gate pass, for every role. The buttons follow the role: Plant Head or Owner approves, the gate
// lets it out and takes it back, Maintenance checks the repair. The database enforces the same rules.
export function PassDetail({ pass, data, now, accent = 'mnt', reload, onBack, onNewPass, onOpenTicket }: {
  pass: GatePass
  data: PassData
  now: Date
  accent?: Accent
  reload: () => Promise<void>
  onBack: () => void
  /** Maintenance: make a fresh pass (item not repaired). */
  onNewPass?: () => void
  onOpenTicket?: (key: string) => void
}) {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const names = usePassNames(data)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ title: string; text: string } | null>(null)
  const [printing, setPrinting] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  // One key per action, kept if the person taps again after a lost connection.
  const keys = useRef<Partial<Record<PassStepKind, string>>>({})
  if (!user) return null

  const today = dayIst(now)
  const gate = user.role === 'rm_gate'
  const maintenance = user.role === 'maintenance'
  const office = user.role === 'plant_head' || user.role === 'admin_owner'
  const { status } = pass
  const late = daysLate(pass, today)
  const uploaded = !pass.pending
  const printable = uploaded && (status === 'approved' || status === 'out' || status === 'back')

  async function run(action: () => Promise<{ title: string; text: string } | null>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const box = await action()
      if (box) setDone(box)
      setReason('')
      setCancelling(false)
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }
  const confirm = (kind: 'approved' | 'rejected' | 'cancelled' | 'went_out', box: { title: string; text: string } | null, details: Parameters<typeof confirmPassStep>[3] = {}, photo?: Blob) =>
    run(async () => {
      const key = (keys.current[kind] ??= crypto.randomUUID())
      const result = await confirmPassStep(key, pass, kind, details, photo)
      delete keys.current[kind]
      await reload()
      if (result === 'stale') throw new Error(t('Nothing was saved. This pass has changed meanwhile, see its status now.', 'कुछ सेव नहीं हुआ। पास इस बीच बदल गया, अब की स्थिति देखें।'))
      return box
    })

  if (done) return <DoneBox title={done.title} text={done.text} accent={accent} onBack={onBack} />

  const stepLabel: Record<PassStepKind, string> = {
    approved: t('Approved', 'मंज़ूर'), rejected: t('Rejected', 'अस्वीकार'), cancelled: t('Cancelled', 'रद्द'), went_out: t('Went out', 'बाहर गया'),
    stopped: t('Stopped at the gate', 'गेट पर रोका'), came_back: t('Came back', 'वापस आया'), checked: t('Checked by Maintenance', 'मेंटेनेंस ने जाँचा'),
  }
  const facts: [string, string | null][] = [
    [t('Repair needed', 'क्या ठीक करना है'), pass.fault],
    [t('Machine', 'मशीन'), names.machine(pass.machine)],
    [t('Going to', 'किसके पास'), pass.vendor],
    [t('Back by', 'कब तक'), formatDate(pass.due, language)],
    [t('Value, about', 'कीमत, लगभग'), pass.value == null ? null : formatRs(pass.value)],
    [t('Challan no.', 'चालान नं.'), pass.challan],
  ]
  const banner = !gate ? null
    : status === 'approved' ? <Alert tone="green"><p className="text-lg font-bold">{t('Approved. It can go out.', 'मंज़ूर है। बाहर जा सकता है।')}</p></Alert>
    : status === 'out' ? null
    : <Alert tone="red"><p className="text-lg font-bold">{t('Do not let it out', 'बाहर मत जाने दें')}</p><p>{
        status === 'waiting' ? t('Not approved yet. Plant Manager or Admin must approve.', 'अभी मंज़ूर नहीं। प्लांट मैनेजर या एडमिन मंज़ूर करेंगे।')
        : status === 'stopped' ? t('Stopped at the gate. It needs approval again.', 'गेट पर रोका गया। फिर से मंज़ूरी चाहिए।')
        : status === 'rejected' || status === 'cancelled' ? t('This pass was refused or cancelled.', 'यह पास अस्वीकार या रद्द है।')
        : t('This pass has already been used once.', 'यह पास एक बार इस्तेमाल हो चुका है।')}</p></Alert>

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-11 font-semibold text-slate-200">‹ {t('Gate passes', 'गेट पास')}</button>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold text-slate-100">{passTitle(pass)}</h1>
          <p className="text-sm text-slate-400">{names.no(pass)} · {pass.by} · {formatWhen(pass.at, language)}</p>
        </div>
        <PassChip pass={pass} today={today} gate={gate} />
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      {banner}
      {late > 0 && <Alert tone="red"><b>{t(`Late. It was due back on ${formatDate(pass.due, language)}.`, `देर हो गई। ${formatDate(pass.due, language)} तक आना था।`)}</b> <CallLink phone={pass.vendorPhone} /></Alert>}
      {!gate && (status === 'waiting' || status === 'approved') && <WarrantyNotice list={liveFor(data, pass.machine, today)} />}
      {maintenance && status === 'waiting' && <Alert tone="amber">{t('Waiting for Plant Manager or Admin to approve. Keep the item inside.', 'प्लांट मैनेजर या एडमिन की मंज़ूरी बाकी। सामान अंदर रखें।')}</Alert>}
      {maintenance && status === 'stopped' && <Alert tone="red">{t('The gate stopped this item. Plant Manager or Admin can approve it again, or cancel it and make a correct pass.', 'गेट ने सामान रोका। प्लांट मैनेजर या एडमिन फिर मंज़ूर करें, या इसे रद्द करके सही पास बनाएँ।')}</Alert>}

      <Card className="space-y-3">
        <ul className="space-y-1">
          {pass.items.map((i) => (
            <li key={i.line} className="flex justify-between gap-3 text-slate-100">
              <span className="min-w-0 break-words"><b>{i.name}</b>{i.serial ? ` · ${t('Serial no.', 'सीरियल नं.')} ${i.serial}` : ''}</span>
              <span className="shrink-0">{t('Qty', 'गिनती')} <b>{i.qty}</b>{status === 'out' && i.back > 0 ? ` · ${t(`${i.back} back`, `${i.back} वापस`)}` : ''}</span>
            </li>
          ))}
        </ul>
        <dl className="grid gap-x-6 gap-y-1 border-t border-slate-700 pt-3 lg:grid-cols-2">
          {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-32 shrink-0 text-sm text-slate-400">{k}</dt><dd className="min-w-0 break-words text-slate-100">{v}</dd></div>)}
        </dl>
        {pass.ticketKey && (onOpenTicket ? (
          <button type="button" onClick={() => onOpenTicket(pass.ticketKey!)} className="min-h-11 font-semibold text-slate-200 underline">{t(`See breakdown ticket ${pass.ticketDocNo ?? pass.ticketNo ?? ''}`, `खराबी टिकट ${pass.ticketDocNo ?? pass.ticketNo ?? ''} देखें`)}</button>
        ) : <p className="text-sm text-slate-400">{t('Breakdown ticket', 'खराबी टिकट')} {pass.ticketDocNo ?? pass.ticketNo ?? ''}</p>)}
        <SavedPhoto path={pass.photo} label={t('Photo by Maintenance', 'मेंटेनेंस की फ़ोटो')} />
      </Card>

      {/* ---- Plant Head / Owner ---- */}
      {office && (status === 'waiting' || status === 'stopped') && (
        <div className="space-y-3">
          {!uploaded ? null : <>
            <Button disabled={busy} className="w-full" onClick={() => void confirm('approved', { title: t('Approved. The gate can see it now', 'मंज़ूर। गेट को दिख रहा है'), text: t(`Paper is not needed. Tell the gate to check ${names.no(pass)} in the app.`, `कागज़ ज़रूरी नहीं। गेट से कहें कि ऐप में ${names.no(pass)} देखें।`) })}>
              {status === 'stopped' ? t('Approve again, it can go out', 'फिर मंज़ूर, बाहर जा सकता है') : t('Approve, it can go out', 'मंज़ूर, बाहर जा सकता है')}
            </Button>
            <Field label={t('Not approving? Say why', 'मंज़ूर नहीं? कारण लिखें')}><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
            <Button kind="plain" disabled={busy || !reason.trim()} className="w-full" onClick={() => void confirm('rejected', { title: t('Rejected', 'अस्वीकार किया'), text: t('Maintenance will see your reason. The gate will not let it out.', 'मेंटेनेंस को कारण दिखेगा। गेट इसे नहीं जाने देगा।') }, { note: reason })}>{t('Reject', 'अस्वीकार')}</Button>
            <p className="text-sm text-slate-400">{t('One approval is enough: Plant Manager or Admin.', 'एक मंज़ूरी काफ़ी है: प्लांट मैनेजर या एडमिन।')}</p>
          </>}
        </div>
      )}

      {/* ---- Gate ---- */}
      {gate && status === 'approved' && <GoOut pass={pass} busy={busy}
        onOut={(vehicle, person, photo) => void confirm('went_out', { title: t(`${names.no(pass)} has gone out`, `${names.no(pass)} बाहर गया`), text: t(`Due back ${formatDate(pass.due, language)}. This pass cannot be used to go out again.`, `${formatDate(pass.due, language)} तक वापस आना है। यह पास दोबारा नहीं चलेगा।`) }, { vehicle, person }, photo)}
        onStop={(note, photo) => void run(async () => {
          await recordPassStep(user, pass, 'stopped', { note }, { item: photo })
          return { title: t('Stopped at the gate', 'गेट पर रोक दिया'), text: t('Plant Manager, Admin and Maintenance will see this.', 'प्लांट मैनेजर, एडमिन और मेंटेनेंस को दिखेगा।') }
        })} />}
      {gate && status === 'out' && <ComeBack key={pass.events.length} pass={pass} busy={busy}
        onSave={(returned, noBill, item, bill) => void run(async () => {
          await recordPassStep(user, pass, 'came_back', { returned, no_bill: noBill }, { item, bill })
          const all = pass.items.every((i) => i.back + (returned.find((r) => r.line === i.line)?.qty ?? 0) >= i.qty)
          return all
            ? { title: t('All items are back', 'सारा सामान वापस आ गया'), text: t('Maintenance will now check the repair.', 'अब मेंटेनेंस मरम्मत जाँचेगा।') }
            : { title: t('Saved. Some items are still outside', 'सेव हुआ। कुछ सामान अभी बाहर है'), text: t('The pass stays open until the rest comes back.', 'बाकी आने तक पास चालू रहेगा।') }
        })} />}

      {/* ---- Maintenance ---- */}
      {maintenance && status === 'back' && <CheckRepair busy={busy} today={today} onSave={(repaired, note, cost, term, covers) => void run(async () => {
        await recordPassStep(user, pass, 'checked', repaired
          ? { repaired, cost: cost ?? 0, note, ...(term ? { warranty: { key: crypto.randomUUID(), starts: term.starts, months: Number(term.months), covers } } : {}) }
          : { repaired, note })
        return repaired
          ? { title: t(`${names.no(pass)} closed`, `${names.no(pass)} बंद`), text: term ? t('The warranty is now in the warranty list.', 'वारंटी सूची में आ गई।') : t('Repaired, no warranty.', 'बन गया, वारंटी नहीं।') }
          : null
      })} />}
      {maintenance && status === 'closed' && onNewPass && pass.events.some((e) => e.repaired === false) && (
        <Alert tone="amber">
          <p>{t('Not repaired. To send it out again, make a new pass. It needs approval again.', 'नहीं बना। फिर भेजने के लिए नया पास बनाएँ। मंज़ूरी फिर चाहिए।')}</p>
          <button type="button" onClick={onNewPass} className="min-h-11 font-semibold underline">{t('Make a new gate pass', 'नया गेट पास बनाएँ')}</button>
        </Alert>
      )}

      {printable && <Button kind="plain" className="w-full" onClick={() => setPrinting(true)}>{t('Print the gate pass', 'गेट पास प्रिंट करें')}</Button>}
      {printing && <PassPrint pass={pass} data={data} onClose={() => setPrinting(false)} />}

      <Heading>{t('What happened', 'क्या-क्या हुआ')}</Heading>
      <ol className="space-y-3">
        <li className="flex gap-3"><span aria-hidden className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-emerald-500" /><span><span className="block font-semibold text-slate-100">{t('Sent for approval', 'मंज़ूरी के लिए भेजा')}</span><span className="block text-sm text-slate-400">{pass.by} · {formatWhen(pass.at, language)}{pass.pending ? ` · ${t('not uploaded yet', 'अभी अपलोड नहीं')}` : ''}</span></span></li>
        {pass.events.map((e) => (
          <li key={e.key} className="flex gap-3">
            <span aria-hidden className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${['rejected', 'stopped', 'cancelled'].includes(e.kind) || e.repaired === false ? 'bg-red-500' : 'bg-emerald-500'}`} />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-slate-100">{stepLabel[e.kind]}{e.qty ? ` (${e.qty})` : ''}{e.repaired != null ? `: ${e.repaired ? t('repaired', 'बन गया') : t('not repaired', 'नहीं बना')}` : ''}</p>
              <p className="text-sm text-slate-400">{e.by} · {formatWhen(e.at, language)}{e.pending ? ` · ${t('not uploaded yet', 'अभी अपलोड नहीं')}` : ''}</p>
              {(e.vehicle || e.person) && <p className="text-slate-200">{[e.vehicle, e.person].filter(Boolean).join(' · ')}</p>}
              {e.cost != null && <p className="text-slate-200">{t('Repair cost', 'मरम्मत का खर्च')}: {formatRs(e.cost)}</p>}
              {e.note && <p className="break-words text-slate-200">{e.note}</p>}
              {e.kind === 'came_back' && !e.billPhoto && <p className="text-sm text-amber-300">{t('Vendor gave no bill', 'बिल नहीं मिला')}</p>}
              <div className="flex flex-wrap gap-3">
                {e.photo && <SavedPhoto path={e.photo} label={t('Item at the gate', 'गेट पर सामान')} />}
                {e.billPhoto && <SavedPhoto path={e.billPhoto} label={t('Vendor bill', 'बिल')} />}
              </div>
            </div>
          </li>
        ))}
      </ol>

      {uploaded && ((maintenance && ['waiting', 'approved', 'stopped'].includes(status)) || (office && status === 'approved')) && (cancelling ? (
        <Card className="space-y-3">
          <Field label={t('Why cancel this pass?', 'पास क्यों रद्द करना है?')}><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
          <div className="flex gap-2">
            <Button kind="plain" className="flex-1" onClick={() => { setCancelling(false); setReason('') }}>{t('Keep pass', 'पास रखें')}</Button>
            <Button kind="plain" className="flex-1" disabled={busy || !reason.trim()} onClick={() => void confirm('cancelled', null, { note: reason })}>{t('Cancel pass', 'पास रद्द करें')}</Button>
          </div>
        </Card>
      ) : <button type="button" onClick={() => setCancelling(true)} className="min-h-11 text-sm font-semibold text-slate-300 underline">{t('Not needed any more? Cancel this pass', 'अब ज़रूरत नहीं? पास रद्द करें')}</button>)}
    </div>
  )
}

function Tick({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className={`flex min-h-14 items-center gap-3 rounded-xl border px-4 font-semibold text-slate-100 ${on ? 'border-emerald-500 bg-emerald-950/50' : 'border-slate-500'}`}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0" />{label}
    </label>
  )
}

function GoOut({ pass, busy, onOut, onStop }: { pass: GatePass; busy: boolean; onOut: (vehicle: string, person: string, photo: Blob) => void; onStop: (note: string, photo: Blob | null) => void }) {
  const { t } = useLanguage()
  const [ticks, setTicks] = useState<Record<number, boolean>>({})
  const [vehicle, setVehicle] = useState('')
  const [person, setPerson] = useState('')
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [stopping, setStopping] = useState(false)
  const [why, setWhy] = useState('')
  const matched = pass.items.every((i) => ticks[i.line])
  if (stopping) {
    return (
      <Card className="space-y-3">
        <Field label={t('What does not match?', 'क्या मेल नहीं खाता?')}><input value={why} onChange={(e) => setWhy(e.target.value)} className={inputClass} placeholder={t('Example: serial number is different', 'जैसे: सीरियल नंबर अलग है')} /></Field>
        <PhotoInput label={t('Photo, if you can', 'हो सके तो फ़ोटो')} photo={photo} onPhoto={setPhoto} />
        <div className="flex gap-2">
          <Button kind="plain" className="flex-1" onClick={() => setStopping(false)}>{t('Back', 'वापस')}</Button>
          <button type="button" disabled={busy || !why.trim()} onClick={() => onStop(why, photo)} className="min-h-12 flex-1 rounded-xl bg-red-500 px-4 font-bold text-on-accent disabled:opacity-50">{t('Stop this item', 'सामान रोकें')}</button>
        </div>
      </Card>
    )
  }
  const missing = !matched ? t('Tick each item after matching it', 'मिलाकर हर सामान पर टिक करें') : !vehicle.trim() && !person.trim() ? t('Write the vehicle number or who is taking it', 'गाड़ी नंबर या ले जाने वाले का नाम लिखें') : !photo ? t('Take a photo of the item', 'सामान की फ़ोटो लें') : null
  return (
    <div className="space-y-3">
      <Heading>{t('Match the item', 'सामान मिलाएँ')}</Heading>
      {pass.items.map((i) => (
        <Tick key={i.line} on={ticks[i.line] ?? false} onChange={(v) => setTicks({ ...ticks, [i.line]: v })}
          label={`${i.name} · ${t('quantity', 'गिनती')} ${i.qty}${i.serial ? ` · ${t('serial no.', 'सीरियल नं.')} ${i.serial}` : ''}`} />
      ))}
      <Field label={t('Vehicle number', 'गाड़ी नंबर')}><input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} autoCapitalize="characters" className={inputClass} /></Field>
      <Field label={t('Who is taking it?', 'कौन ले जा रहा है?')}><input value={person} onChange={(e) => setPerson(e.target.value)} className={inputClass} /></Field>
      <PhotoInput label={t('Photo of the item', 'सामान की फ़ोटो')} photo={photo} onPhoto={setPhoto} />
      {missing && <p className="text-sm text-slate-300">{missing}</p>}
      <Button accent="gate" disabled={busy || missing != null} className="w-full" onClick={() => photo && onOut(vehicle, person, photo)}>{busy ? t('Checking approval…', 'मंज़ूरी जाँच रहे हैं…') : t('Let it go out', 'बाहर जाने दें')}</Button>
      <Button kind="plain" disabled={busy} className="w-full" onClick={() => setStopping(true)}>{t('Does not match, stop it', 'मेल नहीं खाता, रोकें')}</Button>
    </div>
  )
}

function ComeBack({ pass, busy, onSave }: { pass: GatePass; busy: boolean; onSave: (returned: { line: number; qty: number }[], noBill: boolean, item: Blob, bill: Blob | null) => void }) {
  const { t } = useLanguage()
  const waiting = pass.items.filter((i) => i.back < i.qty)
  const [counts, setCounts] = useState<Record<number, number>>(() => Object.fromEntries(waiting.map((i) => [i.line, i.qty - i.back])))
  const [item, setItem] = useState<Blob | null>(null)
  const [bill, setBill] = useState<Blob | null>(null)
  const [noBill, setNoBill] = useState(false)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const missing = total === 0 ? t('Say how many came back', 'कितने वापस आए, बताएँ') : !item ? t('Take a photo of the item', 'सामान की फ़ोटो लें') : !bill && !noBill ? t('Add the bill photo, or tick that no bill came', 'बिल की फ़ोटो लें, या टिक करें कि बिल नहीं मिला') : null
  return (
    <div className="space-y-3">
      <Heading>{t('How many came back?', 'कितने वापस आए?')}</Heading>
      {waiting.map((i) => {
        const left = i.qty - i.back
        const n = counts[i.line] ?? 0
        const set = (v: number) => setCounts({ ...counts, [i.line]: Math.min(left, Math.max(0, v)) })
        return (
          <div key={i.line} className="flex items-center justify-between gap-3 rounded-xl border border-slate-600 p-3">
            <span className="min-w-0 break-words font-semibold text-slate-100">{i.name}</span>
            <span className="flex shrink-0 items-center gap-2">
              <button type="button" aria-label={t('One less', 'एक कम')} onClick={() => set(n - 1)} disabled={n === 0} className="h-12 w-12 rounded-xl border border-slate-500 text-xl font-bold text-slate-100 disabled:opacity-40">−</button>
              <span className="min-w-14 text-center font-bold text-slate-100">{t(`${n} of ${left}`, `${left} में ${n}`)}</span>
              <button type="button" aria-label={t('One more', 'एक और')} onClick={() => set(n + 1)} disabled={n === left} className="h-12 w-12 rounded-xl border border-slate-500 text-xl font-bold text-slate-100 disabled:opacity-40">+</button>
            </span>
          </div>
        )
      })}
      <PhotoInput label={t('Photo of the item', 'सामान की फ़ोटो')} photo={item} onPhoto={setItem} />
      <PhotoInput label={t('Photo of the vendor bill', 'बिल की फ़ोटो')} photo={bill} onPhoto={(b) => { setBill(b); setNoBill(false) }} />
      {!bill && <Tick on={noBill} onChange={setNoBill} label={t('Vendor gave no bill', 'बिल नहीं मिला')} />}
      {missing && <p className="text-sm text-slate-300">{missing}</p>}
      <Button accent="gate" disabled={busy || missing != null} className="w-full" onClick={() => item && onSave(waiting.map((i) => ({ line: i.line, qty: counts[i.line] ?? 0 })).filter((r) => r.qty > 0), !bill, item, bill)}>{t('Save: it came back', 'सेव करें: वापस आया')}</Button>
    </div>
  )
}

function CheckRepair({ busy, today, onSave }: { busy: boolean; today: string; onSave: (repaired: boolean, note: string, cost: number | null, term: Term | null, covers: string) => void }) {
  const { t } = useLanguage()
  const [repaired, setRepaired] = useState<boolean | null>(null)
  const [cost, setCost] = useState('')
  const [hasWarranty, setHasWarranty] = useState<boolean | null>(null)
  const [term, setTerm] = useState<Term>({ starts: today, months: '' })
  const [covers, setCovers] = useState('')
  const [note, setNote] = useState('')
  const yesNo = [{ id: true, label: t('Yes', 'हाँ') }, { id: false, label: t('No', 'नहीं') }]
  const ready = repaired === false ? note.trim() !== '' : repaired === true && cost !== '' && !Number.isNaN(Number(cost)) && hasWarranty != null && (!hasWarranty || termOk(term))
  return (
    <Card className="space-y-4">
      <div className="space-y-2"><Heading>{t('Repaired properly?', 'ठीक से बना?')}</Heading><Pick value={repaired} options={yesNo} onPick={setRepaired} /></div>
      {repaired === true && <>
        <Field label={t('Repair cost ₹ (0 if free)', 'मरम्मत का खर्च ₹ (मुफ़्त हो तो 0)')}><input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ''))} className={inputClass} /></Field>
        <div className="space-y-2"><Heading>{t('Did the vendor give a warranty?', 'वारंटी मिली?')}</Heading><Pick value={hasWarranty} options={yesNo} onPick={setHasWarranty} /></div>
        {hasWarranty && <>
          <WarrantyTerm term={term} onTerm={setTerm} />
          <Field label={t('What is covered?', 'क्या शामिल है?')}><input value={covers} onChange={(e) => setCovers(e.target.value)} className={inputClass} placeholder={t('Example: winding and bearings', 'जैसे: वाइंडिंग और बेयरिंग')} /></Field>
        </>}
      </>}
      {repaired === false && <Field label={t('What is still wrong?', 'क्या खराबी है?')}><input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} /></Field>}
      <Button disabled={busy || !ready} className="w-full" onClick={() => repaired != null && onSave(repaired, note, repaired ? Number(cost) : null, repaired && hasWarranty ? term : null, covers.trim())}>{t('Save and close the pass', 'सेव करें, पास बंद')}</Button>
    </Card>
  )
}
