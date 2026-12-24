import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { Alert, Button, Card, Heading, formatWhen, inputClass } from '../mnt/components/mntUi'
import { DoneBox, Field } from '../mnt/components/passUi'
import { dayIst } from '../mnt/lib/mntLogic'
import type { UserRole } from '../types/auth'
import { fmtQty, fmtRs, gap, isOffice, parseQty, sameName, shortages } from './stockLogic'
import { decideShortage, linkIndentItem, saveCount, saveItem } from './stockService'
import type { Decision, StockData, StockEvent, StockItem, UnlinkedItem } from './stockTypes'
import { BackLink, NumberInput, useDecisionLabel, useItemName } from './stockUi'

function useRun() {
  const { t } = useLanguage()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }
  return { busy, error, setError, run }
}

const priceOf = (data: StockData, e: StockEvent) => data.items.find((i) => i.id === e.item)?.price ?? null
const valueOf = (data: StockData, e: StockEvent) => {
  const p = priceOf(data, e)
  return p == null ? null : p * Math.abs(gap(e) ?? 0)
}

/** A count that came out short. Only Plant Manager and Admin ever see it. */
export function ShortageCard({ event: e, data, reload }: { event: StockEvent; data: StockData; reload: () => Promise<void> }) {
  const { t, language } = useLanguage()
  const { busy, error, run } = useRun()
  const [note, setNote] = useState('')
  const short = Math.abs(gap(e) ?? 0)
  const value = valueOf(data, e)
  const earlier = shortages(data).filter((x) => x.item === e.item && x.key !== e.key && x.at < e.at).length
  const answer = (d: Decision) => void run(async () => { await decideShortage(e.key, d, note); await reload() })
  const newer = data.events.some((x) => x.kind === 'count' && x.item === e.item && x.at > e.at)
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words text-lg font-bold text-slate-100">{e.name}: {t(`${fmtQty(short)} ${e.unit} short`, `${fmtQty(short)} ${e.unit} कम`)}</p>
        <p className="shrink-0 text-lg font-bold text-red-300">{value == null ? t('No rate yet', 'रेट नहीं') : fmtRs(value)}</p>
      </div>
      <p className="text-slate-200">
        {t(`Should be ${fmtQty(e.expected ?? 0)}, counted ${fmtQty(e.qty ?? 0)}.`, `होना चाहिए ${fmtQty(e.expected ?? 0)}, गिना ${fmtQty(e.qty ?? 0)}।`)}{' '}
        {earlier === 0 ? t('First time in the last 12 months.', 'पिछले 12 महीने में पहली बार।') : t(`Short ${earlier} more time(s) in the last 12 months.`, `पिछले 12 महीने में ${earlier} बार और कम निकला।`)}
      </p>
      <p className="text-sm text-slate-400">{t('Counted by', 'गिनने वाला')} {e.by} · {formatWhen(e.at, language)}</p>
      <Field label={t('Note (optional)', 'टिप्पणी (ज़रूरी नहीं)')}><input className={inputClass} value={note} onChange={(x) => setNote(x.target.value)} /></Field>
      {error && <Alert tone="red">{error}</Alert>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button kind="plain" disabled={busy} onClick={() => answer('used')}>{t('Used, but not written', 'इस्तेमाल हुआ, लिखा नहीं')}</Button>
        <Button kind="plain" disabled={busy} onClick={() => answer('damaged')}>{t('Spilled or damaged', 'गिरा या खराब हुआ')}</Button>
        {!newer && <Button kind="plain" disabled={busy} onClick={() => answer('recount')}>{t('Count again', 'फिर गिनें')}</Button>}
        <Button kind="plain" disabled={busy} onClick={() => answer('loss')}>{t('Cannot explain: record as loss', 'पता नहीं: नुकसान दर्ज करें')}</Button>
      </div>
      {!newer && <p className="text-sm text-slate-400">{t('For “Count again”, ask a different person to count.', '“फिर गिनें” के लिए किसी दूसरे व्यक्ति से गिनवाएँ।')}</p>}
    </Card>
  )
}

export function ShortageHistory({ data, onBack, reload, now }: { data: StockData; onBack: () => void; reload: () => Promise<void>; now: Date }) {
  const { t, language } = useLanguage()
  const label = useDecisionLabel()
  const month = dayIst(now).slice(0, 7)
  const all = shortages(data)
  const open = all.filter((e) => !e.decision)
  const again = all.filter((e) => e.decision === 'recount')
  const answered = all.filter((e) => e.decision && e.decision !== 'recount')
  const extra = data.events.filter((e) => (gap(e) ?? 0) > 0)
  const sum = (list: StockEvent[]) => list.reduce((s, e) => s + (valueOf(data, e) ?? 0), 0)
  const noRate = (list: StockEvent[]) => list.filter((e) => valueOf(data, e) == null).length
  const thisMonth = (list: StockEvent[]) => list.filter((e) => dayIst(e.at).startsWith(month))
  const tiles = [
    { title: t('Waiting for your answer', 'आपका जवाब बाकी'), list: open },
    { title: t('Explained this month', 'इस महीने वजह मिली'), list: thisMonth(answered.filter((e) => e.decision !== 'loss')) },
    { title: t('Recorded as loss this month', 'इस महीने नुकसान दर्ज'), list: thisMonth(answered.filter((e) => e.decision === 'loss')) },
  ]
  const line = (e: StockEvent) => {
    const v = valueOf(data, e)
    const g = gap(e) ?? 0
    return (
      <li key={e.key} className="rounded-xl border border-slate-700 bg-slate-800/60 p-3 text-slate-200">
        <p className="font-bold text-slate-100">{e.name}: {fmtQty(Math.abs(g))} {e.unit} {g < 0 ? t('short', 'कम') : t('more', 'ज़्यादा')}{v == null ? '' : ` · ${fmtRs(v)}`}</p>
        <p>{t(`Should be ${fmtQty(e.expected ?? 0)}, counted ${fmtQty(e.qty ?? 0)}`, `होना चाहिए ${fmtQty(e.expected ?? 0)}, गिना ${fmtQty(e.qty ?? 0)}`)}{e.decision ? ` · ${label(e.decision)}` : ''}{e.note ? ` · ${e.note}` : ''}</p>
        <p className="text-sm text-slate-400">{t('Counted by', 'गिनने वाला')} {e.by} · {formatWhen(e.at, language)}{e.decidedBy ? ` · ${t('answered by', 'जवाब')} ${e.decidedBy}` : ''}</p>
      </li>
    )
  }
  const section = (title: string, list: StockEvent[], hint?: string) => list.length > 0 && (
    <section className="space-y-2"><Heading>{title} ({list.length})</Heading>{hint && <p className="text-sm text-slate-400">{hint}</p>}<ul className="grid gap-2 lg:grid-cols-2">{list.map(line)}</ul></section>
  )
  return (
    <div className="space-y-5">
      <BackLink onBack={onBack} />
      <div>
        <h1 className="text-2xl font-bold text-slate-100">{t('Missing stock and losses', 'कम निकला और नुकसान')}</h1>
        <p className="text-slate-300">{t('From the counts. Only the Plant Manager and Admin see this page. In the first month most shortages are entries that were not written.', 'गिनती से। यह पेज सिर्फ़ प्लांट मैनेजर और एडमिन देखते हैं। पहले महीने में ज़्यादातर कमी न लिखी गई एंट्री की होती है।')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((x) => (
          <Card key={x.title}>
            <p className="text-sm font-semibold text-slate-200">{x.title}</p>
            <p className="text-2xl font-bold text-slate-100">{fmtRs(sum(x.list))}</p>
            <p className="text-sm text-slate-300">{t(`${x.list.length} count(s)`, `${x.list.length} गिनती`)}{noRate(x.list) > 0 ? ` · ${t(`${noRate(x.list)} without a rate`, `${noRate(x.list)} का रेट नहीं`)}` : ''}</p>
          </Card>
        ))}
      </div>
      {all.length === 0 && extra.length === 0 && <Alert tone="green">{t('Every count so far matched the book.', 'अब तक हर गिनती हिसाब से मिली।')}</Alert>}
      {open.length > 0 && <section className="space-y-2"><Heading>{t(`Waiting for your answer (${open.length})`, `आपका जवाब बाकी (${open.length})`)}</Heading><div className="grid gap-3 lg:grid-cols-2">{open.map((e) => <ShortageCard key={e.key} event={e} data={data} reload={reload} />)}</div></section>}
      {section(t('Waiting for a second count', 'दूसरी गिनती बाकी'), again)}
      {section(t('Answered', 'जवाब मिल गया'), answered)}
      {section(t('More than expected', 'हिसाब से ज़्यादा'), extra, t('Usually a receipt or a return that was not entered.', 'आम तौर पर कोई आवक या वापसी दर्ज नहीं हुई।'))}
    </div>
  )
}

export function UnitsCard({ item, onOpen }: { item: StockItem; onOpen: () => void }) {
  const { t } = useLanguage()
  return (
    <Card className="space-y-3">
      <p className="text-lg font-bold text-slate-100">{item.name}: {t('received goods are not in stock yet', 'आया माल अभी स्टॉक में नहीं')}</p>
      <p className="text-slate-200">{t(`It is bought in ${item.buyUnit ?? 'another unit'} and kept in ${item.unit}. Write how the two compare, once.`, `खरीद ${item.buyUnit ?? 'दूसरी यूनिट'} में, स्टॉक ${item.unit} में है। दोनों का हिसाब एक बार लिखें।`)}</p>
      <Button kind="plain" onClick={onOpen}>{t('Open', 'खोलें')}</Button>
    </Card>
  )
}

/** Goods received on an indent whose item was typed by hand, not picked from the stock list. */
export function UnlinkedCard({ line, data, reload }: { line: UnlinkedItem; data: StockData; reload: () => Promise<void> }) {
  const { t } = useLanguage()
  const name = useItemName()
  const { busy, error, setError, run } = useRun()
  const items = data.items.filter((i) => i.active)
  const [item, setItem] = useState(() => items.find((i) => sameName(i.name) === sameName(line.item))?.id ?? '')
  const [factor, setFactor] = useState('')
  const picked = items.find((i) => i.id === item)
  const plain = (u: string | null) => (u ?? '').toLowerCase().replace(/[ .]/g, '')
  const asks = picked != null && plain(picked.unit) !== plain(line.unit) && !(plain(picked.buyUnit) === plain(line.unit) && picked.buyFactor != null)
  const link = (id: string | null) => {
    const f = asks && factor.trim() !== '' ? parseQty(factor) : null
    if (id && asks && factor.trim() !== '' && (f == null || f <= 0)) return setError(t('Write a number above 0.', '0 से बड़ी संख्या लिखें।'))
    void run(async () => { await linkIndentItem(line.id, id, id ? f : null); await reload() })
  }
  return (
    <Card className="space-y-3">
      <p className="text-lg font-bold text-slate-100">{line.item}: {t('received, but not in the stock list', 'आया, पर स्टॉक सूची में नहीं')}</p>
      <p className="text-slate-200">{fmtQty(line.received)} {line.unit} · {line.docNo ?? ''} · {line.dept}</p>
      <Field label={t('Which stock item is this?', 'यह कौन सा स्टॉक आइटम है?')}>
        <select className={inputClass} value={item} onChange={(e) => setItem(e.target.value)}>
          <option value="">{t('Choose…', 'चुनें…')}</option>
          {items.map((i) => <option key={i.id} value={i.id}>{name(i)}</option>)}
        </select>
      </Field>
      {asks && <Field label={t(`1 ${line.unit} is how many ${picked!.unit}?`, `1 ${line.unit} में कितने ${picked!.unit}?`)}><NumberInput label={t('Units', 'यूनिट')} value={factor} onChange={setFactor} unit={picked!.unit} /></Field>}
      {picked?.lastCount && <p className="text-sm text-slate-400">{t('Goods that came before the last count are already in that count, so the figure does not go up for them.', 'पिछली गिनती से पहले आया माल उसी गिनती में है, इसलिए उससे स्टॉक नहीं बढ़ेगा।')}</p>}
      {error && <Alert tone="red">{error}</Alert>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button kind="plain" disabled={busy || !item} onClick={() => link(item)}>{t('Add to this item', 'इस आइटम में जोड़ें')}</Button>
        <Button kind="plain" disabled={busy} onClick={() => link(null)}>{t('Not a stock item', 'स्टॉक का आइटम नहीं')}</Button>
      </div>
    </Card>
  )
}

export function AddItem({ data, role, onBack, reload }: { data: StockData; role: UserRole; onBack: () => void; reload: () => Promise<void> }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const { busy, error, setError, run } = useRun()
  const office = isOffice(role)
  // Kept for this form: a lost answer and a second tap can never add the item twice.
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [v, setV] = useState({ name: '', nameHi: '', unit: '', count: '', min: '', rate: '' })
  const [done, setDone] = useState<string | null>(null)
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }))
  const similar = v.name.trim().length > 2 ? data.items.filter((i) => sameName(i.name).includes(sameName(v.name)) || sameName(v.name).includes(sameName(i.name))) : []

  function submit() {
    if (!v.name.trim() || !v.unit.trim()) return setError(t('Write the item name and its unit.', 'आइटम का नाम और यूनिट लिखें।'))
    const bad = [v.count, v.min, v.rate].some((x) => x.trim() !== '' && (parseQty(x) ?? -1) < 0)
    if (bad) return setError(t('Quantities must be numbers, 0 or more.', 'मात्रा 0 या उससे ज़्यादा संख्या हो।'))
    void run(async () => {
      const id = await saveItem({ idempotency_key: key, name: v.name.trim(), name_hi: v.nameHi.trim(), unit: v.unit.trim(), min_qty: parseQty(v.min), rate: parseQty(v.rate) })
      const n = parseQty(v.count)
      if (n != null) await saveCount(user!, id, n)
      setDone(v.name.trim())
      await reload()
    })
  }
  if (done) return (
    <DoneBox title={t('Item added', 'आइटम जुड़ गया')} text={done} onBack={onBack}>
      <Button kind="plain" className="w-full" onClick={() => { setDone(null); setKey(crypto.randomUUID()); setV({ name: '', nameHi: '', unit: '', count: '', min: '', rate: '' }) }}>{t('Add another item', 'एक और आइटम जोड़ें')}</Button>
    </DoneBox>
  )
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <BackLink onBack={onBack} />
      <h1 className="text-2xl font-bold text-slate-100">{t('Add an item to the list', 'सूची में आइटम जोड़ें')}</h1>
      <p className="text-slate-300">{t('Needs internet. Start with the items you use most.', 'इंटरनेट चाहिए। सबसे ज़्यादा इस्तेमाल वाले आइटम से शुरू करें।')}</p>
      <Field label={t('Item name (English)', 'आइटम का नाम (अंग्रेज़ी)')}><input className={inputClass} value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      {similar.length > 0 && <Alert tone="amber">{t('Already in the list:', 'सूची में पहले से:')} {similar.map((i) => i.name).join(', ')}</Alert>}
      <Field label={t('Name in Hindi (optional)', 'हिंदी नाम (ज़रूरी नहीं)')}><input className={inputClass} value={v.nameHi} onChange={(e) => set({ nameHi: e.target.value })} /></Field>
      <Field label={t('Unit (kg, pcs, L)', 'यूनिट (kg, pcs, L)')}><input className={inputClass} value={v.unit} onChange={(e) => set({ unit: e.target.value })} /></Field>
      <Field label={t('Counted now in the store', 'अभी स्टोर में गिनकर')}><NumberInput label={t('Counted now in the store', 'अभी स्टोर में गिनकर')} value={v.count} onChange={(x) => set({ count: x })} unit={v.unit} /></Field>
      <p className="text-sm text-slate-400">{t('Not counted yet? Leave it empty: it stays under “Count” until someone counts it.', 'अभी नहीं गिना? खाली छोड़ें: गिनने तक “गिनें” में रहेगा।')}</p>
      {office && <Field label={t('Keep at least (minimum)', 'कम से कम रखें (न्यूनतम)')}><NumberInput label={t('Minimum', 'न्यूनतम')} value={v.min} onChange={(x) => set({ min: x })} unit={v.unit} /></Field>}
      {office && <Field label={t('Rate ₹ per unit (optional)', 'रेट ₹ प्रति यूनिट (ज़रूरी नहीं)')}><NumberInput label={t('Rate', 'रेट')} value={v.rate} onChange={(x) => set({ rate: x })} /></Field>}
      {error && <Alert tone="red">{error}</Alert>}
      <Button className="w-full" disabled={busy} onClick={submit}>{t('Add item', 'आइटम जोड़ें')}</Button>
    </div>
  )
}

const text = (n: number | null) => (n == null ? '' : String(Math.round(n * 10000) / 10000))

/** Minimum, rate and buying unit: Plant Manager and Admin. */
export function EditItem({ item, reload }: { item: StockItem; reload: () => Promise<void> }) {
  const { t } = useLanguage()
  const { busy, error, setError, run } = useRun()
  const tank = item.kind === 'tank'
  const [v, setV] = useState({
    name: item.name, nameHi: item.nameHi === item.name ? '' : item.nameHi, min: text(item.min), rate: text(item.rate), buyUnit: item.buyUnit ?? '',
    // The tank asks "1 litre weighs how many kg", as the supplier's bill gives it; others "1 box is how many pcs".
    compare: item.buyFactor == null ? '' : text(tank ? 1 / item.buyFactor : item.buyFactor),
  })
  const [saved, setSaved] = useState(false)
  const set = (patch: Partial<typeof v>) => { setV((x) => ({ ...x, ...patch })); setSaved(false) }

  function submit(active = item.active) {
    if (!v.name.trim()) return setError(t('Write the item name.', 'आइटम का नाम लिखें।'))
    if ([v.min, v.rate].some((x) => x.trim() !== '' && (parseQty(x) ?? -1) < 0)) return setError(t('Quantities must be numbers, 0 or more.', 'मात्रा 0 या उससे ज़्यादा संख्या हो।'))
    const c = parseQty(v.compare)
    if (v.buyUnit.trim() && (c == null || c <= 0)) return setError(t('Write how the two units compare.', 'दोनों यूनिट का हिसाब लिखें।'))
    void run(async () => {
      // An untouched comparison goes back exactly as it was, so rounding on screen never changes it.
      const same = v.compare === (item.buyFactor == null ? '' : text(tank ? 1 / item.buyFactor : item.buyFactor))
      await saveItem({
        id: item.id, idempotency_key: crypto.randomUUID(), name: v.name.trim(), name_hi: v.nameHi.trim(), unit: item.unit,
        buy_unit: v.buyUnit.trim() || null, buy_factor: !v.buyUnit.trim() ? null : same ? item.buyFactor : tank ? 1 / c! : c, min_qty: parseQty(v.min), rate: parseQty(v.rate), active,
      })
      await reload()
      setSaved(true)
    })
  }
  return (
    <details className="rounded-2xl border border-slate-700 bg-slate-800/60 p-4" open={item.waitingUnits || undefined}>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-100">{t('Minimum, rate and buying unit', 'न्यूनतम, रेट और खरीद यूनिट')}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <Field label={t('Item name (English)', 'आइटम का नाम (अंग्रेज़ी)')}><input className={inputClass} value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={t('Name in Hindi (optional)', 'हिंदी नाम (ज़रूरी नहीं)')}><input className={inputClass} value={v.nameHi} onChange={(e) => set({ nameHi: e.target.value })} /></Field>
        <Field label={t('Keep at least (minimum)', 'कम से कम रखें (न्यूनतम)')}><NumberInput label={t('Minimum', 'न्यूनतम')} value={v.min} onChange={(x) => set({ min: x })} unit={item.unit} /></Field>
        <Field label={t(`Rate ₹ per ${item.unit}, used until an indent gives one`, `रेट ₹ प्रति ${item.unit}, इंडेंट से रेट आने तक`)}><NumberInput label={t('Rate', 'रेट')} value={v.rate} onChange={(x) => set({ rate: x })} /></Field>
        <Field label={t(`Bought in another unit? (kept in ${item.unit})`, `दूसरी यूनिट में खरीदते हैं? (स्टॉक ${item.unit} में)`)}><input className={inputClass} value={v.buyUnit} placeholder={t('Leave empty if the same', 'एक ही हो तो खाली छोड़ें')} onChange={(e) => set({ buyUnit: e.target.value })} /></Field>
        {v.buyUnit.trim() && (
          <Field label={tank ? t(`1 ${item.unit} weighs how many ${v.buyUnit}? (density on the supplier’s bill)`, `1 ${item.unit} का वज़न कितने ${v.buyUnit}? (बिल पर डेंसिटी)`) : t(`1 ${v.buyUnit} is how many ${item.unit}?`, `1 ${v.buyUnit} में कितने ${item.unit}?`)}>
            <NumberInput label={t('Comparison', 'हिसाब')} value={v.compare} onChange={(x) => set({ compare: x })} unit={tank ? v.buyUnit : item.unit} />
          </Field>
        )}
      </div>
      <div className="mt-3 space-y-3">
        {error && <Alert tone="red">{error}</Alert>}
        {saved && <Alert tone="green">{t('Saved.', 'सेव हो गया।')}</Alert>}
        <Button className="w-full" disabled={busy} onClick={() => submit()}>{t('Save', 'सेव करें')}</Button>
        {!tank && <button type="button" disabled={busy} className="min-h-11 text-sm font-semibold text-slate-300 underline" onClick={() => { if (!item.active || window.confirm(t('Take this item off the stock list? Its history stays.', 'यह आइटम सूची से हटाएँ? इसका हिसाब बना रहेगा।'))) submit(!item.active) }}>{item.active ? t('No longer kept: take off the list', 'अब नहीं रखते: सूची से हटाएँ') : t('Put back on the list', 'सूची में वापस लाएँ')}</button>}
      </div>
    </details>
  )
}
