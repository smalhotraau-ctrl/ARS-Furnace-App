import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { dayIst, isOpen } from '../lib/mntLogic'
import { liveFor } from '../lib/passLogic'
import { createPass } from '../lib/passService'
import type { MntData } from '../lib/mntTypes'
import type { PassData } from '../lib/passTypes'
import { Alert, Button, Card, Heading, inputClass } from '../components/mntUi'
import { DoneBox, Field, PhotoInput, WarrantyNotice, usePassNames } from '../components/passUi'

interface ItemDraft { name: string; serial: string; qty: string }
const EMPTY: ItemDraft = { name: '', serial: '', qty: '1' }

// Maintenance fills a returnable gate pass. Nothing leaves until Plant Head or Owner approves it.
export function PassForm({ data, tickets, ticketKey, startMachine, onBack }: { startMachine?: string; data: PassData; tickets: MntData['tickets']; ticketKey: string | null; onBack: () => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const names = usePassNames(data)
  const today = dayIst()
  // "t:<ticket>", "m:<machine>" or "" (not chosen); "none" = a loose spare.
  const [about, setAbout] = useState(ticketKey ? `t:${ticketKey}` : startMachine ? `m:${startMachine}` : '')
  const [items, setItems] = useState<ItemDraft[]>([EMPTY])
  const [fault, setFault] = useState(() => tickets.find((k) => k.key === ticketKey)?.problem ?? '')
  const [vendor, setVendor] = useState('')
  const [phone, setPhone] = useState('')
  const [due, setDue] = useState('')
  const [value, setValue] = useState('')
  const [challan, setChallan] = useState('')
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  if (!user) return null
  if (sent) return <DoneBox title={t('Sent for approval', 'मंज़ूरी के लिए भेज दिया')} text={t('Plant Manager or Admin can approve it. Keep the item inside until then.', 'प्लांट मैनेजर या एडमिन मंज़ूर करेंगे। तब तक सामान अंदर रखें।')} onBack={onBack} />

  const ticket = about.startsWith('t:') ? tickets.find((k) => k.key === about.slice(2)) : undefined
  const machine = ticket?.machine ?? (about.startsWith('m:') ? about.slice(2) : null)
  const setItem = (n: number, change: Partial<ItemDraft>) => setItems(items.map((x, i) => (i === n ? { ...x, ...change } : x)))
  const missing =
    !about ? t('Choose the breakdown or machine', 'खराबी या मशीन चुनें')
    : items.some((i) => !i.name.trim() || !(Number(i.qty) >= 1)) ? t('Write each item and its quantity', 'हर सामान और गिनती लिखें')
    : !fault.trim() ? t('Write what must be repaired', 'क्या ठीक करना है, लिखें')
    : !vendor.trim() ? t('Write who it is sent to', 'किसके पास भेजना है, लिखें')
    : !due ? t('Choose the return date', 'वापसी की तारीख चुनें')
    : due < today ? t('The return date cannot be in the past', 'वापसी की तारीख बीती हुई नहीं हो सकती')
    : !photo ? t('Take a photo of the item', 'सामान की फ़ोटो लें')
    : null

  async function send() {
    if (!user || !photo || busy) return
    setBusy(true)
    setError(null)
    try {
      await createPass(user, {
        ticket_key: ticket?.key ?? null, machine_code: machine, fault: fault.trim(), vendor: vendor.trim(), vendor_phone: phone.trim(), due,
        value: value === '' ? null : Number(value), challan: challan.trim(), items: items.map((i) => ({ name: i.name.trim(), serial: i.serial.trim(), qty: Number(i.qty) })),
      }, photo)
      setSent(true)
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <button type="button" onClick={onBack} className="min-h-11 font-semibold text-slate-200">‹ {t('Gate passes', 'गेट पास')}</button>
      <div>
        <h1 className="text-2xl font-bold text-slate-100">{t('New gate pass', 'नया गेट पास')}</h1>
        <p className="text-slate-400">{t('For an item that will come back after repair', 'मरम्मत के बाद वापस आने वाला सामान')}</p>
      </div>
      <Field label={t('For which breakdown or machine?', 'किस खराबी या मशीन के लिए?')}>
        <select value={about} onChange={(e) => {
          setAbout(e.target.value)
          const k = tickets.find((x) => `t:${x.key}` === e.target.value)
          if (k && !fault.trim()) setFault(k.problem)
        }} className={inputClass}>
          <option value="">{t('Choose', 'चुनें')}</option>
          {tickets.some((k) => isOpen(k) || k.key === ticketKey) && (
            <optgroup label={t('Open breakdowns', 'खुली खराबियाँ')}>
              {tickets.filter((k) => isOpen(k) || k.key === ticketKey).map((k) => <option key={k.key} value={`t:${k.key}`}>{names.machine(k.machine)}{k.place ? ` (${k.place})` : ''}: {k.problem}</option>)}
            </optgroup>
          )}
          <optgroup label={t('No breakdown ticket', 'टिकट नहीं है')}>
            {data.machines.map((m) => <option key={m.code} value={`m:${m.code}`}>{t(m.name, m.nameHi)}</option>)}
            <option value="none">{t('Loose spare or other item', 'खुला स्पेयर या दूसरा सामान')}</option>
          </optgroup>
        </select>
      </Field>
      <WarrantyNotice list={liveFor(data, machine, today)} />

      {items.map((x, n) => (
        <Card key={n} className="space-y-3">
          <div className="flex items-center justify-between">
            <Heading>{items.length > 1 ? `${t('Item', 'सामान')} ${n + 1}` : t('Item', 'सामान')}</Heading>
            {items.length > 1 && <button type="button" onClick={() => setItems(items.filter((_, i) => i !== n))} className="min-h-11 text-sm font-semibold text-slate-300 underline">{t('Remove', 'हटाएँ')}</button>}
          </div>
          <Field label={t('Name', 'नाम')}><input value={x.name} onChange={(e) => setItem(n, { name: e.target.value })} className={inputClass} placeholder={t('Example: blower motor, 5 HP', 'जैसे: ब्लोअर मोटर, 5 HP')} /></Field>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <Field label={t('Serial no., if any', 'सीरियल नं., अगर हो')}><input value={x.serial} onChange={(e) => setItem(n, { serial: e.target.value })} className={inputClass} /></Field>
            <Field label={t('Quantity', 'गिनती')}><input inputMode="numeric" value={x.qty} onChange={(e) => setItem(n, { qty: e.target.value.replace(/\D/g, '').slice(0, 5) })} className={inputClass} /></Field>
          </div>
        </Card>
      ))}
      <Button kind="plain" className="w-full" onClick={() => setItems([...items, EMPTY])}>+ {t('Add another item', 'और सामान जोड़ें')}</Button>

      <Field label={t('What must be repaired?', 'क्या ठीक करना है?')}><textarea rows={2} value={fault} onChange={(e) => setFault(e.target.value)} className={inputClass} /></Field>
      <Field label={t('Sent to (vendor)', 'किसके पास (वेंडर)')}>
        <input list="mnt-vendors" value={vendor} onChange={(e) => {
          setVendor(e.target.value)
          const known = data.vendors.find((v) => v.name.toLowerCase() === e.target.value.trim().toLowerCase())
          if (known?.phone) setPhone(known.phone)
        }} className={inputClass} />
      </Field>
      <datalist id="mnt-vendors">{data.vendors.map((v) => <option key={v.name} value={v.name} />)}</datalist>
      <Field label={t('Vendor phone', 'वेंडर का फ़ोन')}><input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} /></Field>
      <Field label={t('Must be back by', 'कब तक वापस आए')}><input type="date" min={today} value={due} onChange={(e) => setDue(e.target.value)} className={inputClass} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Value ₹, about', 'कीमत ₹, लगभग')}><input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 9))} className={inputClass} /></Field>
        <Field label={t('Delivery challan no., if made', 'चालान नं., अगर बना हो')}><input value={challan} onChange={(e) => setChallan(e.target.value)} className={inputClass} /></Field>
      </div>
      <PhotoInput label={t('Photo of the item', 'सामान की फ़ोटो')} photo={photo} onPhoto={setPhoto} />
      {error && <Alert tone="red">{error}</Alert>}
      {missing && <p className="text-sm text-slate-300">{missing}</p>}
      <Button disabled={busy || missing != null} className="w-full" onClick={() => void send()}>{t('Send for approval', 'मंज़ूरी के लिए भेजें')}</Button>
    </div>
  )
}
