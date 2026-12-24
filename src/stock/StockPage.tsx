import { useState } from 'react'
import { useLanguage } from '../context/LanguageContext'
import { Alert, Button, Chip, Heading, inputClass } from '../mnt/components/mntUi'
import { dayIst } from '../mnt/lib/mntLogic'
import type { MntData } from '../mnt/lib/mntTypes'
import type { UserRole } from '../types/auth'
import { CountForm, GiveOutForm, TankForm } from './StockForms'
import { AddItem, EditItem, ShortageCard, ShortageHistory, UnitsCard, UnlinkedCard } from './StockOffice'
import { fmtQty, isOffice, stockTodo, tanksToRead, toCount, unanswered, waitingUnits } from './stockLogic'
import { dropRefusedStock, type useStock } from './stockService'
import type { StockData, StockItem } from './stockTypes'
import { BackLink, Movement, useItemName } from './stockUi'

type View =
  | { kind: 'list' } | { kind: 'give'; item?: string } | { kind: 'count'; item?: string } | { kind: 'tank'; item: string }
  | { kind: 'item'; id: string } | { kind: 'register' } | { kind: 'missing' } | { kind: 'add' }

/** Maintenance stock: the store's list, issue register, counts and LSHS reading; shortages for the office. */
export function StockPage({ role, stock, mnt, now, onOrder }: {
  role: UserRole
  stock: ReturnType<typeof useStock>
  mnt: MntData | null
  now: Date
  onOrder: (itemId: string) => void
}) {
  const { t } = useLanguage()
  const [view, setView] = useState<View>({ kind: 'list' })
  const { data, queue, error, reload } = stock
  const go = (v: View) => { setView(v); window.scrollTo({ top: 0 }) }
  const back = () => go({ kind: 'list' })
  const refused = queue.filter((a) => a.refusal != null)
  const waiting = queue.length - refused.length

  const status = (
    <>
      {error && <Alert tone="red">{error}</Alert>}
      {waiting > 0 && <Alert tone="amber">{t(`${waiting} stock entries saved on this phone, waiting to upload.`, `${waiting} स्टॉक एंट्री इसी फ़ोन पर सेव, अपलोड बाकी।`)}</Alert>}
      {refused.map((a) => (
        <Alert key={a.payload.idempotency_key} tone="red">
          <p className="font-semibold">{t('This stock entry was not accepted:', 'यह स्टॉक एंट्री स्वीकार नहीं हुई:')} {a.kind === 'issue' ? t('given out', 'दिया गया') : a.kind === 'count' ? t('count', 'गिनती') : t('taken back', 'वापस लिया')}{a.kind !== 'return' ? ` · ${data?.items.find((i) => i.id === a.payload.item_id)?.name ?? ''} · ${fmtQty(a.kind === 'issue' ? a.payload.qty : a.payload.counted)}` : ''}</p>
          <p>{a.refusal}</p>
          <button type="button" className="min-h-10 font-semibold underline" onClick={() => { if (window.confirm(t('Remove this entry from the phone? It will not be saved.', 'यह एंट्री फ़ोन से हटाएँ? यह सेव नहीं होगी।'))) dropRefusedStock(a.payload.idempotency_key) }}>{t('Remove', 'हटाएँ')}</button>
        </Alert>
      ))}
    </>
  )
  if (!data) return <div className="space-y-3">{status}{!error && <p className="text-slate-300">{navigator.onLine ? t('Loading…', 'लोड हो रहा है…') : t('Connect to the internet once to load the stock list.', 'स्टॉक सूची के लिए एक बार इंटरनेट जोड़ें।')}</p>}</div>

  const item = view.kind === 'item' ? data.items.find((i) => i.id === view.id) : undefined
  return (
    <div className="space-y-4">
      {status}
      {view.kind === 'give' ? <GiveOutForm data={data} mnt={mnt} itemId={view.item} onBack={back} />
        : view.kind === 'count' ? <CountForm data={data} itemId={view.item} onBack={back} />
          : view.kind === 'tank' ? <TankForm data={data} itemId={view.item} onBack={back} />
            : view.kind === 'add' ? <AddItem data={data} role={role} onBack={back} reload={reload} />
              : view.kind === 'register' ? <Register data={data} mnt={mnt} onBack={back} />
                : view.kind === 'missing' && isOffice(role) ? <ShortageHistory data={data} onBack={back} reload={reload} now={now} />
                  : item ? <ItemPage key={item.id} item={item} data={data} mnt={mnt} role={role} onBack={back} go={go} onOrder={onOrder} reload={reload} />
                    : <StockList data={data} role={role} now={now} go={go} reload={reload} />}
    </div>
  )
}

function StockList({ data, role, now, go, reload }: { data: StockData; role: UserRole; now: Date; go: (v: View) => void; reload: () => Promise<void> }) {
  const { t } = useLanguage()
  const name = useItemName()
  const [search, setSearch] = useState('')
  const office = isOffice(role)
  const today = dayIst(now)
  const count = toCount(data)
  const tanks = tanksToRead(data, today)
  const todo = stockTodo(data, role, today)
  const word = search.trim().toLowerCase()
  const active = data.items.filter((i) => i.active && (!word || i.name.toLowerCase().includes(word) || i.nameHi.toLowerCase().includes(word)))
  const low = active.filter((i) => i.low)
  const rest = active.filter((i) => !i.low)
  const off = data.items.filter((i) => !i.active)

  const card = (i: StockItem) => (
    <button key={i.id} type="button" onClick={() => go({ kind: 'item', id: i.id })} className={`flex w-full items-start justify-between gap-3 rounded-2xl border bg-slate-800/60 p-4 text-left hover:bg-slate-800 ${i.low ? 'border-amber-500/70' : 'border-slate-700'}`}>
      <span className="min-w-0">
        <span className="block break-words text-lg font-bold text-slate-100">{name(i)}</span>
        <span className="block text-sm text-slate-300">
          {[
            i.min != null ? t(`Keep at least ${fmtQty(i.min)} ${i.unit}`, `कम से कम ${fmtQty(i.min)} ${i.unit} रखें`) : '',
            i.onOrder > 0 ? t(`${fmtQty(i.onOrder)} ${i.unit} on order`, `${fmtQty(i.onOrder)} ${i.unit} ऑर्डर पर`) : i.low ? t('nothing on order', 'कोई ऑर्डर नहीं') : '',
          ].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="shrink-0 space-y-1 text-right">
        <Figure item={i} className="block text-xl font-bold text-slate-100" />
        {i.low && <Chip tone="amber">{t('Low', 'कम')}</Chip>}
      </span>
    </button>
  )

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{t('Stock', 'स्टॉक')}</h1>

      {todo > 0 && (
        <section className="space-y-3">
          <Heading>{office ? t(`Needs your answer (${todo})`, `आपका जवाब चाहिए (${todo})`) : t(`To do now (${todo})`, `अभी करना है (${todo})`)}</Heading>
          {office ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {unanswered(data).map((e) => <ShortageCard key={e.key} event={e} data={data} reload={reload} />)}
              {waitingUnits(data).map((i) => <UnitsCard key={i.id} item={i} onOpen={() => go({ kind: 'item', id: i.id })} />)}
              {data.unlinked.map((u) => <UnlinkedCard key={u.id} line={u} data={data} reload={reload} />)}
            </div>
          ) : (
            <div className="grid gap-3">
              {tanks.map((i) => <Button key={i.id} kind="plain" onClick={() => go({ kind: 'tank', item: i.id })} className="w-full">{t(`${i.name} tank: enter today’s reading`, `${i.nameHi} टैंक: आज की रीडिंग डालें`)}</Button>)}
              {count.length > 0 && <Button kind="plain" onClick={() => go({ kind: 'count' })} className="w-full">{count.length === 1 ? t('Count 1 item', '1 आइटम गिनें') : t(`Count ${count.length} items`, `${count.length} आइटम गिनें`)}</Button>}
            </div>
          )}
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Button onClick={() => go({ kind: 'give' })}>{t('Give out item', 'सामान दें')}</Button>
        <Button kind="plain" onClick={() => go({ kind: 'register' })}>{t('Issue register', 'सामान देने का रजिस्टर')}</Button>
        {office && <Button kind="plain" onClick={() => go({ kind: 'missing' })}>{t('Missing stock and losses', 'कम निकला और नुकसान')}</Button>}
        <Button kind="plain" onClick={() => go({ kind: 'add' })}>+ {t('Add an item to the list', 'सूची में आइटम जोड़ें')}</Button>
      </div>

      {data.items.length > 8 && <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search item', 'आइटम खोजें')} aria-label={t('Search item', 'आइटम खोजें')} />}
      {low.length > 0 && <section className="space-y-2"><Heading>{t(`Running low (${low.length})`, `कम है (${low.length})`)}</Heading><div className="grid gap-3 lg:grid-cols-2">{low.map(card)}</div></section>}
      <section className="space-y-2">
        <Heading>{low.length > 0 ? t(`Other items (${rest.length})`, `बाकी आइटम (${rest.length})`) : t(`All items (${rest.length})`, `सभी आइटम (${rest.length})`)}</Heading>
        <div className="grid gap-3 lg:grid-cols-2">{rest.map(card)}</div>
      </section>
      {off.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-200">{t(`No longer kept (${off.length})`, `अब नहीं रखते (${off.length})`)}</summary><div className="grid gap-3 lg:grid-cols-2">{off.map(card)}</div></details>}
      <p className="text-sm text-slate-400">{t('Goods received at the gate on an indent are added here on their own.', 'इंडेंट पर गेट पर आया माल यहाँ अपने आप जुड़ जाता है।')}</p>
    </div>
  )
}

/** The stock figure, or why there is none. */
function Figure({ item, className }: { item: StockItem; className: string }) {
  const { t } = useLanguage()
  if (item.book != null && item.counted) return <span className={className}>{fmtQty(item.book)} {item.unit}</span>
  return <Chip tone="violet">{item.counted ? t('Count it first', 'पहले गिनें') : item.kind === 'tank' ? t('No reading yet', 'अभी रीडिंग नहीं') : t('Not counted yet', 'अभी नहीं गिना')}</Chip>
}

function ItemPage({ item, data, mnt, role, onBack, go, onOrder, reload }: {
  item: StockItem; data: StockData; mnt: MntData | null; role: UserRole; onBack: () => void; go: (v: View) => void; onOrder: (id: string) => void; reload: () => Promise<void>
}) {
  const { t } = useLanguage()
  const name = useItemName()
  const events = data.events.filter((e) => e.item === item.id)
  return (
    <div className="space-y-4">
      <BackLink onBack={onBack} />
      <h1 className="break-words text-2xl font-bold text-slate-100">{name(item)}</h1>
      <div className="rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
        <p className="text-sm text-slate-300">{t('In stock', 'स्टॉक में')}</p>
        <Figure item={item} className="block text-3xl font-bold text-slate-100" />
        <p className="mt-1 text-sm text-slate-300">
          {item.min != null ? t(`Keep at least ${fmtQty(item.min)} ${item.unit}`, `कम से कम ${fmtQty(item.min)} ${item.unit} रखें`) : t('No minimum set yet', 'अभी न्यूनतम तय नहीं')}
          {item.onOrder > 0 ? ` · ${t(`${fmtQty(item.onOrder)} ${item.unit} on order`, `${fmtQty(item.onOrder)} ${item.unit} ऑर्डर पर`)}` : ''}
        </p>
      </div>
      {item.active && (
        <div className="grid gap-3 sm:grid-cols-3">
          {item.kind === 'tank' ? <Button onClick={() => go({ kind: 'tank', item: item.id })}>{t('Enter a reading', 'रीडिंग डालें')}</Button> : <Button onClick={() => go({ kind: 'give', item: item.id })}>{t('Give out', 'दें')}</Button>}
          {item.kind === 'count' && <Button kind="plain" onClick={() => go({ kind: 'count', item: item.id })}>{t('Count it', 'गिनें')}</Button>}
          <Button kind="plain" onClick={() => onOrder(item.id)}>{t('Order: new indent', 'मँगाएँ: नया इंडेंट')}</Button>
        </div>
      )}
      {isOffice(role) && <EditItem item={item} reload={reload} />}
      <section className="space-y-2">
        <Heading>{t('Every movement', 'पूरा हिसाब')}</Heading>
        {events.length === 0 && <p className="text-slate-300">{t('Nothing recorded yet.', 'अभी कुछ दर्ज नहीं।')}</p>}
        <ul className="space-y-2">{events.map((e) => <Movement key={e.key} event={e} mnt={mnt} />)}</ul>
        <p className="text-sm text-slate-400">{t('Nobody can change or delete a line. A mistake is corrected with a new line.', 'कोई लाइन बदली या हटाई नहीं जा सकती। गलती नई लाइन से ठीक होती है।')}</p>
      </section>
    </div>
  )
}

function Register({ data, mnt, onBack }: { data: StockData; mnt: MntData | null; onBack: () => void }) {
  const { t } = useLanguage()
  const [shown, setShown] = useState(50)
  const events = data.events.filter((e) => e.kind === 'issue' || e.kind === 'came_back' || e.kind === 'mistake')
  return (
    <div className="space-y-4">
      <BackLink onBack={onBack} />
      <h1 className="text-2xl font-bold text-slate-100">{t('Issue register', 'सामान देने का रजिस्टर')}</h1>
      {events.length === 0 && <p className="text-slate-300">{t('Nothing has been given out yet.', 'अभी कुछ नहीं दिया गया।')}</p>}
      <ul className="space-y-2">{events.slice(0, shown).map((e) => <Movement key={e.key} event={e} mnt={mnt} showItem />)}</ul>
      {events.length > shown && <Button kind="plain" className="w-full" onClick={() => setShown((n) => n + 50)}>{t('Show older', 'पुराने दिखाएँ')}</Button>}
    </div>
  )
}
