import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { Alert, Button, Card, Heading, inputClass, useNames } from '../mnt/components/mntUi'
import { DoneBox, Field, PhotoInput } from '../mnt/components/passUi'
import { addDays, dayIst, isOpen } from '../mnt/lib/mntLogic'
import type { MntData } from '../mnt/lib/mntTypes'
import { ticketRef } from '../mnt/lib/passLogic'
import { fmtQty, parseQty, toCount } from './stockLogic'
import { giveOut, saveCount } from './stockService'
import type { StockData } from './stockTypes'
import { BackLink, NumberInput, useItemName } from './stockUi'

const OTHER = '_other'
const TICKET = '_ticket'

/** Two or three to a row, so long names never spill over on a phone. */
function Tiles({ value, options, onPick }: { value: string | null; options: { id: string; label: string }[]; onPick: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id)} className={`min-h-12 min-w-0 break-words rounded-xl border px-2 font-semibold ${value === o.id ? 'border-purple-300 bg-purple-950 text-purple-200' : 'border-slate-500 text-slate-100'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Issue register entry: what, how much, where, who took it. */
export function GiveOutForm({ data, mnt, itemId, onBack }: { data: StockData; mnt: MntData | null; itemId?: string; onBack: () => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const name = useItemName()
  const names = useNames(mnt)
  const items = data.items.filter((i) => i.active && i.kind === 'count')
  const [night, setNight] = useState<string | null>(null)
  const yesterday = addDays(dayIst(), -1)
  const [item, setItem] = useState(itemId ?? '')
  const [qty, setQty] = useState('')
  const [place, setPlace] = useState<string | null>(null)
  const [machine, setMachine] = useState('')
  const [ticket, setTicket] = useState('')
  const [taker, setTaker] = useState<string | null>(data.takers.length === 0 ? OTHER : null)
  const [otherName, setOtherName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  const furnaces = (mnt?.machines ?? []).filter((m) => m.active && m.code.startsWith('SF-'))
  const others = (mnt?.machines ?? []).filter((m) => m.active && !m.code.startsWith('SF-'))
  const tickets = (mnt?.tickets ?? []).filter((k) => isOpen(k) && !k.pending)
  const picked = items.find((i) => i.id === item)
  const n = parseQty(qty)

  function submit() {
    setError(null)
    if (!picked) return setError(t('Choose the item.', 'आइटम चुनें।'))
    if (n == null || n <= 0) return setError(t('Write how much is given out.', 'कितना दिया लिखें।'))
    if (place == null || (place === OTHER && !machine) || (place === TICKET && !ticket)) return setError(t('Choose where it is going.', 'कहाँ के लिए है चुनें।'))
    const who = taker === OTHER ? otherName : (taker ?? '')
    if (!who.trim()) return setError(t('Write who is taking it.', 'कौन ले रहा है लिखें।'))
    if (night != null && (night < addDays(yesterday, -4) || night > yesterday)) return setError(t('Choose a night in the last 5 days.', 'पिछले 5 दिन की रात चुनें।'))
    setBusy(true)
    try {
      giveOut(user!, { itemId: item, qty: n, machine: place === TICKET ? (tickets.find((k) => k.key === ticket)?.machine ?? null) : place === OTHER ? machine : place, ticketKey: place === TICKET ? ticket : null, takenBy: who, night })
      setDone(t(`${fmtQty(n)} ${picked.unit} of ${picked.name}, taken by ${who.trim()}.`, `${picked.nameHi} ${fmtQty(n)} ${picked.unit}, ${who.trim()} ने लिया।`))
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }

  if (done) return (
    <DoneBox title={t('Saved', 'सेव हो गया')} text={done} onBack={onBack}>
      <Button kind="plain" className="w-full" onClick={() => { setDone(null); setItem(''); setQty('') }}>{t('Give out another item', 'एक और सामान दें')}</Button>
    </DoneBox>
  )
  return (
    <div className="mx-auto max-w-lg space-y-5">
      <BackLink onBack={onBack} />
      <h1 className="text-2xl font-bold text-slate-100">{t('Give out an item', 'सामान दें')}</h1>
      {items.length === 0 && <Alert tone="amber">{t('There is no item in the stock list yet. Add one first.', 'स्टॉक सूची में अभी कोई आइटम नहीं। पहले जोड़ें।')}</Alert>}
      <div className="space-y-2">
        <Heading>{t('When was it given out?', 'कब दिया गया?')}</Heading>
        <Tiles value={night == null ? 'now' : 'night'} onPick={(v) => setNight(v === 'now' ? null : (night ?? yesterday))} options={[{ id: 'now', label: t('Now', 'अभी') }, { id: 'night', label: t('At night, by Security', 'रात में, सिक्योरिटी ने') }]} />
        {night != null && (
          <>
            <Field label={t('Night of', 'किस रात')}><input type="date" className={inputClass} value={night} min={addDays(yesterday, -4)} max={yesterday} onChange={(e) => setNight(e.target.value)} /></Field>
            <p className="text-sm text-slate-300">{t('Copy from Security’s slip, one item at a time.', 'सिक्योरिटी की पर्ची से लिखें, एक बार में एक आइटम।')}</p>
          </>
        )}
      </div>
      <Field label={t('1. What?', '1. क्या?')}>
        <select className={inputClass} value={item} onChange={(e) => setItem(e.target.value)}>
          <option value="">{t('Choose…', 'चुनें…')}</option>
          {items.map((i) => <option key={i.id} value={i.id}>{name(i)}</option>)}
        </select>
      </Field>
      <div className="space-y-1">
        <Heading>{t('2. How much?', '2. कितना?')}</Heading>
        <NumberInput label={t('How much?', 'कितना?')} value={qty} onChange={setQty} unit={picked?.unit} />
        {picked?.book != null && picked.counted && n != null && n > picked.book && <Alert tone="amber">{t(`The book shows only ${fmtQty(Math.max(picked.book, 0))} ${picked.unit}. Check the quantity. You can still save.`, `हिसाब में सिर्फ़ ${fmtQty(Math.max(picked.book, 0))} ${picked.unit} है। मात्रा जाँचें। फिर भी सेव कर सकते हैं।`)}</Alert>}
      </div>
      <div className="space-y-2">
        <Heading>{t('3. Where is it going?', '3. कहाँ के लिए?')}</Heading>
        <Tiles value={place} onPick={setPlace} options={[...furnaces.map((m) => ({ id: m.code, label: names.machine(m.code) })), { id: OTHER, label: t('Other machine', 'दूसरी मशीन') }, ...(tickets.length > 0 ? [{ id: TICKET, label: t('Repair ticket', 'मरम्मत टिकट') }] : [])]} />
        {place === OTHER && (
          <select className={inputClass} aria-label={t('Machine', 'मशीन')} value={machine} onChange={(e) => setMachine(e.target.value)}>
            <option value="">{t('Choose the machine…', 'मशीन चुनें…')}</option>
            {others.map((m) => <option key={m.code} value={m.code}>{names.machine(m.code)}</option>)}
          </select>
        )}
        {place === TICKET && (
          <select className={inputClass} aria-label={t('Repair ticket', 'मरम्मत टिकट')} value={ticket} onChange={(e) => setTicket(e.target.value)}>
            <option value="">{t('Choose the ticket…', 'टिकट चुनें…')}</option>
            {tickets.map((k) => <option key={k.key} value={k.key}>{names.machine(k.machine)}: {k.problem} ({ticketRef(k)})</option>)}
          </select>
        )}
      </div>
      <div className="space-y-2">
        <Heading>{t('4. Who is taking it?', '4. कौन ले रहा है?')}</Heading>
        {data.takers.length > 0 && <Tiles value={taker} onPick={setTaker} options={[...data.takers.map((x) => ({ id: x, label: x })), { id: OTHER, label: t('Someone else', 'कोई और') }]} />}
        {taker === OTHER && <input className={inputClass} value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder={t('Name', 'नाम')} aria-label={t('Name of the person taking it', 'लेने वाले का नाम')} />}
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      <Button className="w-full" disabled={busy} onClick={submit}>{t('Save', 'सेव करें')}</Button>
    </div>
  )
}

/** The count is blind: this screen never shows what the book says, before or after. */
export function CountForm({ data, itemId, onBack }: { data: StockData; itemId?: string; onBack: () => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const name = useItemName()
  // Fixed when the screen opens, so the list does not shrink while counting.
  const [ids] = useState(() => (itemId ? [itemId] : toCount(data).map((i) => i.id)))
  const items = ids.map((id) => data.items.find((i) => i.id === id)).filter((i) => i != null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const filled = items.filter((i) => (values[i.id] ?? '').trim() !== '')

  async function submit() {
    setError(null)
    const wrong = filled.find((i) => (parseQty(values[i.id]) ?? -1) < 0)
    if (wrong) return setError(t(`${wrong.name}: write a number, 0 or more.`, `${wrong.nameHi}: 0 या उससे ज़्यादा संख्या लिखें।`))
    if (filled.length === 0) return setError(t('Write the count for at least one item.', 'कम से कम एक आइटम की गिनती लिखें।'))
    setBusy(true)
    try {
      for (const i of filled) await saveCount(user!, i.id, parseQty(values[i.id])!)
      setDone(filled.length)
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }

  if (done > 0) return <DoneBox title={t('Count saved', 'गिनती सेव हो गई')} text={items.length > done && !itemId ? t(`Thank you. ${items.length - done} more to count.`, `धन्यवाद। ${items.length - done} और गिनने हैं।`) : t('Thank you.', 'धन्यवाद।')} onBack={onBack} />
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <BackLink onBack={onBack} />
      <h1 className="text-2xl font-bold text-slate-100">{t('Count stock', 'स्टॉक गिनें')}</h1>
      <p className="text-slate-300">{t('Go to the store, count, and write what is there. Write 0 if there is none. Before counting, enter anything given out and not yet written, including last night’s slip.', 'स्टोर में जाकर गिनें और जो है वह लिखें। कुछ न हो तो 0 लिखें। गिनने से पहले, जो दिया पर दर्ज नहीं किया वह दर्ज करें, रात की पर्ची भी।')}</p>
      {items.map((i) => (
        <Card key={i.id} className="flex items-center justify-between gap-3">
          <p className="min-w-0 flex-1 break-words font-bold text-slate-100">{name(i)}</p>
          <div className="w-36 shrink-0"><NumberInput label={i.name} value={values[i.id] ?? ''} onChange={(v) => setValues((x) => ({ ...x, [i.id]: v }))} unit={i.unit} /></div>
        </Card>
      ))}
      {error && <Alert tone="red">{error}</Alert>}
      <Button className="w-full" disabled={busy || filled.length === 0} onClick={() => void submit()}>{t(`Save count (${filled.length} of ${items.length})`, `गिनती सेव करें (${items.length} में से ${filled.length})`)}</Button>
    </div>
  )
}

export function TankForm({ data, itemId, onBack }: { data: StockData; itemId: string; onBack: () => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const item = data.items.find((i) => i.id === itemId)!
  const [value, setValue] = useState('')
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  // As it was when the form opened: saving changes the book to the new reading.
  const [before] = useState(item.counted ? item.book : null)
  const n = parseQty(value)

  async function submit() {
    setError(null)
    if (n == null || n < 0) return setError(t(`Write how much is in the tank, in ${item.unit}.`, `टैंक में कितना है ${item.unit} में लिखें।`))
    if (!photo) return setError(t('Take a photo of the dipstick or gauge.', 'डिपस्टिक या गेज की फ़ोटो लें।'))
    setBusy(true)
    try {
      await saveCount(user!, item.id, n, photo)
      setDone(true)
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }
  if (done) return <DoneBox title={t('Reading saved', 'रीडिंग सेव हो गई')} text={`${fmtQty(n ?? 0)} ${item.unit}`} onBack={onBack} />
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <BackLink onBack={onBack} />
      <h1 className="text-2xl font-bold text-slate-100">{t(`${item.name} tank reading`, `${item.nameHi} टैंक की रीडिंग`)}</h1>
      <p className="text-slate-300">{t('Once a day, at the same time.', 'दिन में एक बार, एक ही समय पर।')}</p>
      <Heading>{t(`In the tank (${item.unit})`, `टैंक में (${item.unit})`)}</Heading>
      <NumberInput label={t('In the tank', 'टैंक में')} value={value} onChange={setValue} unit={item.unit} />
      {item.unit.toLowerCase() === 'kg' && <p className="text-sm text-slate-300">{t('If the tank shows litres, write the same number: 1 litre is taken as 1 kg.', 'टैंक लीटर दिखाए तो वही संख्या लिखें: 1 लीटर को 1 kg माना है।')}</p>}
      {before != null && n != null && n > before && <Alert tone="amber">{t('This is more than the last reading and the oil received. Check it. If a tanker came, Security & Gate must enter it. You can still save.', 'यह पिछली रीडिंग और आए तेल से ज़्यादा है। जाँचें। टैंकर आया हो तो गेट पर दर्ज होना चाहिए। फिर भी सेव कर सकते हैं।')}</Alert>}
      <PhotoInput label={t('Photo of the dipstick or gauge', 'डिपस्टिक या गेज की फ़ोटो')} photo={photo} onPhoto={setPhoto} />
      {error && <Alert tone="red">{error}</Alert>}
      <Button className="w-full" disabled={busy} onClick={() => void submit()}>{t('Save reading', 'रीडिंग सेव करें')}</Button>
      <p className="text-sm text-slate-400">{t('Oil received comes from the gate. The oil used is worked out from one reading to the next.', 'आया तेल गेट से आता है। खपत दो रीडिंग से अपने आप निकलती है।')}</p>
    </div>
  )
}
