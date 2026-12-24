import { useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { Alert, Button, Card, Chip, Heading, inputClass, type Accent } from '../mnt/components/mntUi'
import type { UserRole } from '../types/auth'
import type { Indent, IndentItem, NewIndentItem } from './indentTypes'
import { isOpen, itemValue, remaining } from './indentTypes'
import { fmtQty, hasEnough, sameName, suggestedOrder } from '../stock/stockLogic'
import type { StockData, StockItem } from '../stock/stockTypes'
import {
  decideIndent,
  dropRefused,
  raiseIndent,
  receiveGoods,
  saveBillRate,
  savePo,
  setAdminLimit,
  shortClose,
  useIndents,
} from './indentService'

// Indents (migration 65): the paper Indent Requisition slip in the app. One screen, and each login
// sees its own jobs: department heads raise and track, the Plant Manager approves (with a rate, or
// "rate not known yet"), Commercial enters the ERP PO or the market bill's rate, Security & Gate
// receives the goods. Gate never sees rates.

type Tab = 'new' | 'mine' | 'approve' | 'order' | 'receive' | 'all'

const RAISERS: UserRole[] = ['maintenance', 'rm_office', 'plant_head', 'admin_owner']
const APPROVERS: UserRole[] = ['plant_head', 'admin_owner']
const BUYERS: UserRole[] = ['rm_office', 'admin_owner']
const RECEIVERS: UserRole[] = ['rm_gate', 'admin_owner']

const DEPTS: { en: string; hi: string }[] = [
  { en: 'Maintenance', hi: 'मेंटेनेंस' },
  { en: 'Production', hi: 'प्रोडक्शन' },
  { en: 'Commercial', hi: 'कमर्शियल' },
  { en: 'Quality', hi: 'क्वालिटी' },
  { en: 'Stores', hi: 'स्टोर' },
  { en: 'Office', hi: 'ऑफ़िस' },
]
const DEFAULT_DEPT: Partial<Record<UserRole, string>> = { maintenance: 'Maintenance', rm_office: 'Commercial', plant_head: 'Production' }

const fmtNum = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const fmtRs = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const num = (s: string) => {
  const v = Number(s.replace(/,/g, '').trim())
  return s.trim() === '' || !Number.isFinite(v) ? null : v
}
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

function useWhen() {
  const { language } = useLanguage()
  return (iso: string) =>
    new Date(iso).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}
function useDay() {
  const { language } = useLanguage()
  return (day: string) => new Date(`${day}T00:00:00+05:30`).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
}

function deptLabel(dept: string, t: (en: string, hi: string) => string) {
  const d = DEPTS.find((x) => x.en === dept)
  return d ? t(d.en, d.hi) : dept
}

function StatusChip({ d }: { d: Indent }) {
  const { t } = useLanguage()
  if (d.pending) return <Chip tone="grey">{t('Not uploaded yet', 'अभी अपलोड नहीं हुआ')}</Chip>
  switch (d.status) {
    case 'raised': return <Chip tone="grey">{t('Waiting for approval', 'मंज़ूरी बाकी')}</Chip>
    case 'waiting_admin': return <Chip tone="grey">{t('Waiting for Admin', 'एडमिन की मंज़ूरी बाकी')}</Chip>
    case 'sent_back': return <Chip tone="amber">{t('Sent back', 'वापस भेजा')}</Chip>
    case 'rejected': return <Chip tone="red">{t('Rejected', 'अस्वीकार')}</Chip>
    case 'closed': return <Chip tone="green">{d.shortClosed ? t('Closed short', 'अधूरा बंद') : t('Closed', 'बंद')}</Chip>
    default: {
      if (d.items.some((i) => i.received > 0)) return <Chip tone="amber">{t('Part received', 'कुछ माल आया')}</Chip>
      if (d.items.some((i) => i.ratePending)) return <Chip tone="violet">{t('Rate pending', 'रेट बाकी')}</Chip>
      if (d.items.every((i) => i.poNo)) return <Chip tone="green">{t('Ordered', 'ऑर्डर हुआ')}</Chip>
      return <Chip tone="green">{t('Approved', 'मंज़ूर')}</Chip>
    }
  }
}

const EVENT_LABEL: Record<Indent['events'][number]['kind'], [string, string]> = {
  raised: ['Raised', 'बनाया'],
  resent: ['Sent again', 'फिर भेजा'],
  approved: ['Approved', 'मंज़ूर'],
  admin_needed: ['Sent to Admin (above the value limit)', 'एडमिन को भेजा (सीमा से ऊपर)'],
  sent_back: ['Sent back', 'वापस भेजा'],
  rejected: ['Rejected', 'अस्वीकार'],
  ordered: ['Ordered', 'ऑर्डर हुआ'],
  rate_entered: ['Rate entered from bill', 'बिल से रेट डाला'],
  received: ['Goods received', 'माल आया'],
  closed: ['Closed', 'बंद'],
  short_closed: ['Closed short', 'अधूरा बंद'],
}

function IndentTitle({ d }: { d: Indent }) {
  const { t } = useLanguage()
  const day = useDay()
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-base font-bold text-slate-100">{d.docNo ?? t('New indent', 'नया इंडेंट')}</p>
        <p className="text-sm text-slate-300">
          {deptLabel(d.dept, t)} · {d.by}
          {d.neededBy ? ` · ${t('needed by', 'चाहिए')} ${day(d.neededBy)}` : ''}
        </p>
      </div>
      <StatusChip d={d} />
    </div>
  )
}

function ItemLine({ it, showRates }: { it: IndentItem; showRates: boolean }) {
  const { t } = useLanguage()
  const value = itemValue(it)
  return (
    <li className="border-t border-slate-700 py-2 text-sm text-slate-200 first:border-t-0">
      <p className="font-semibold text-slate-100">
        {it.line}. {it.item}
        {it.partNo ? <span className="font-normal text-slate-300"> · {it.partNo}</span> : null}
      </p>
      <p className="text-slate-300">
        {t('Needs', 'चाहिए')} {fmtNum(it.qty)} {it.unit}
        {it.stockQty != null ? ` · ${t('in stock', 'स्टॉक में')} ${fmtNum(it.stockQty)}` : ''}
        {it.received > 0 ? ` · ${t('received', 'आया')} ${fmtNum(it.received)}` : ''}
        {it.purpose ? ` · ${it.purpose}` : ''}
      </p>
      {(showRates || it.poNo || it.ratePending) && (
        <p className="text-slate-300">
          {showRates && it.rate != null ? `${fmtRs(it.rate)}/${it.unit} = ${fmtRs(value ?? 0)}` : ''}
          {it.ratePending ? <span className="font-semibold text-purple-300">{t('Rate pending (market buy)', 'रेट बाकी (बाज़ार से)')}</span> : null}
          {it.poNo ? ` · PO ${it.poNo}` : ''}
          {it.vendor ? ` · ${it.vendor}` : ''}
          {it.billNo ? ` · ${t('bill', 'बिल')} ${it.billNo}` : ''}
        </p>
      )}
    </li>
  )
}

function Timeline({ d }: { d: Indent }) {
  const { t } = useLanguage()
  const when = useWhen()
  if (d.events.length === 0 && d.receipts.length === 0) return null
  return (
    <details className="mt-2 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-200">{t('History and goods received', 'इतिहास और आया माल')}</summary>
      <ol className="space-y-1 text-slate-300">
        {d.events.map((e, i) => (
          <li key={i}>
            <b className="text-slate-100">{t(...EVENT_LABEL[e.kind])}</b> · {when(e.at)}
            {e.by ? ` · ${e.by}` : ` · ${t('by the app', 'ऐप ने')}`}
            {e.note ? ` · “${e.note}”` : ''}
          </li>
        ))}
      </ol>
      {d.receipts.map((r, i) => (
        <p key={i} className="mt-1 text-slate-300">
          <b className="text-slate-100">{r.docNo ?? t('Goods received', 'माल आया')}</b> · {when(r.at)} · {r.by}
          {r.billNo ? ` · ${t('bill', 'बिल')} ${r.billNo}` : ''}
          {r.vehicleNo ? ` · ${r.vehicleNo}` : ''}: {r.lines.map((l) => `${l.item} ${fmtNum(l.qty)} ${l.unit}`).join(', ')}
        </p>
      ))}
    </details>
  )
}

// ---------------------------------------------------------------------------
// Raise (department heads)
// ---------------------------------------------------------------------------

interface ItemDraft { stockItemId: string | null; item: string; partNo: string; unit: string; qty: string; stock: string; purpose: string; rate: string }
const blankItem = (): ItemDraft => ({ stockItemId: null, item: '', partNo: '', unit: '', qty: '', stock: '', purpose: '', rate: '' })

/** An item picked from the stock list brings its own name, unit and stock figure. */
const fromStock = (i: StockItem): ItemDraft => ({
  ...blankItem(), stockItemId: i.id, item: i.name, unit: i.buyUnit ?? i.unit, qty: suggestedOrder(i) == null ? '' : String(suggestedOrder(i)),
})

/** What the stock list says about an item, on the indent and on its approval. */
function StockFacts({ item, approving }: { item: StockItem; approving?: IndentItem }) {
  const { t } = useLanguage()
  const day = useDay()
  // On the approval screen the indent being approved is not itself "on order".
  const factor = approving && item.buyUnit && approving.unit === item.buyUnit ? (item.buyFactor ?? 0) : 1
  const onOrder = Math.max(0, item.onOrder - (approving ? approving.qty * factor : 0))
  const parts = [
    item.book != null && item.counted ? t(`In stock ${fmtQty(item.book)} ${item.unit}`, `स्टॉक में ${fmtQty(item.book)} ${item.unit}`)
      : item.counted ? t('To be counted: the stock figure shows after the count', 'गिनना है: गिनती के बाद स्टॉक दिखेगा') : t('Not counted yet', 'अभी नहीं गिना'),
    onOrder > 0 ? t(`${fmtQty(onOrder)} ${item.unit}${approving ? ' more' : ''} on order`, `${fmtQty(onOrder)} ${item.unit}${approving ? ' और' : ''} ऑर्डर पर`) : approving ? t('nothing else on order', 'और कोई ऑर्डर नहीं') : t('nothing on order', 'कोई ऑर्डर नहीं'),
    item.min != null ? t(`minimum ${fmtQty(item.min)}`, `न्यूनतम ${fmtQty(item.min)}`) : '',
    item.lastOrdered && !approving ? t(`last ordered ${day(item.lastOrdered.slice(0, 10))}`, `पिछला ऑर्डर ${day(item.lastOrdered.slice(0, 10))}`) : '',
  ]
  return <p className="text-sm font-semibold text-slate-200">{parts.filter(Boolean).join(' · ')}</p>
}

function NewIndent({ role, accent, stock, orderItem, resend, onDone }: { role: UserRole; accent: Accent; stock: StockData | null; orderItem?: string | null; resend?: Indent; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const [dept, setDept] = useState(resend?.dept ?? DEFAULT_DEPT[role] ?? '')
  const [neededBy, setNeededBy] = useState(resend?.neededBy ?? '')
  const [items, setItems] = useState<ItemDraft[]>(
    resend
      ? resend.items.map((i) => ({ stockItemId: i.stockItemId ?? null, item: i.item, partNo: i.partNo ?? '', unit: i.unit, qty: String(i.qty), stock: i.stockQty == null ? '' : String(i.stockQty), purpose: i.purpose ?? '', rate: i.rate == null ? '' : String(i.rate) }))
      : [stock?.items.some((i) => i.id === orderItem) ? fromStock(stock.items.find((i) => i.id === orderItem)!) : blankItem()],
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const set = (i: number, patch: Partial<ItemDraft>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  function submit() {
    setError(null)
    if (!dept) return setError(t('Choose the department.', 'विभाग चुनें।'))
    const out: NewIndentItem[] = []
    for (const [i, x] of items.entries()) {
      const qty = num(x.qty)
      if (!x.item.trim() || !x.unit.trim() || qty == null || qty <= 0) {
        return setError(t(`Item ${i + 1}: write what is needed, its unit and the quantity.`, `आइटम ${i + 1}: क्या चाहिए, यूनिट और मात्रा लिखें।`))
      }
      out.push({ item: x.item.trim(), part_no: x.partNo.trim(), unit: x.unit.trim(), qty, stock_qty: num(x.stock), purpose: x.purpose.trim(), rate: num(x.rate), stock_item_id: x.stockItemId })
    }
    setBusy(true)
    try {
      raiseIndent(user!, { key: resend?.key, dept, neededBy: neededBy || null, items: out, resend: !!resend })
      onDone(resend ? t('Sent again for approval.', 'मंज़ूरी के लिए फिर भेजा।') : t('Indent saved and sent for approval. Its number appears once it uploads.', 'इंडेंट सेव हुआ और मंज़ूरी के लिए गया। अपलोड होते ही नंबर दिखेगा।'))
    } catch (e) {
      setError(readableError(e, t))
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {resend && (
        <Alert tone="amber">
          {t('Sent back:', 'वापस भेजा:')} “{resend.events.filter((e) => e.kind === 'sent_back').slice(-1)[0]?.note ?? ''}”. {t('Change what is needed and send again. The number stays the same.', 'ज़रूरी बदलाव करके फिर भेजें। नंबर वही रहेगा।')}
        </Alert>
      )}
      <Card className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="ind-dept" className="mb-1 block text-sm font-semibold text-slate-200">{t('Department', 'विभाग')}</label>
          <select id="ind-dept" className={inputClass} value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">{t('Choose…', 'चुनें…')}</option>
            {DEPTS.map((d) => <option key={d.en} value={d.en}>{t(d.en, d.hi)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ind-need" className="mb-1 block text-sm font-semibold text-slate-200">{t('Needed by', 'कब तक चाहिए')}</label>
          <input id="ind-need" type="date" className={inputClass} value={neededBy} min={today()} onChange={(e) => setNeededBy(e.target.value)} />
        </div>
      </Card>
      {items.map((x, i) => (
        <Card key={i} className="space-y-2">
          <div className="flex items-center justify-between">
            <Heading>{t(`Item ${i + 1}`, `आइटम ${i + 1}`)}</Heading>
            {items.length > 1 && (
              <button type="button" className="min-h-11 px-2 text-sm font-semibold text-slate-300 underline" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                {t('Remove', 'हटाएँ')}
              </button>
            )}
          </div>
          <ItemPicker index={i} x={x} stock={stock} onChange={(patch) => set(i, patch)} />
          <div className="grid grid-cols-2 gap-2">
            <Field id={`ind-part-${i}`} label={t('Part no. (if any)', 'पार्ट नं. (हो तो)')} value={x.partNo} onChange={(v) => set(i, { partNo: v })} />
            {x.stockItemId ? <p className="self-end pb-3 font-semibold text-slate-100">{t('Unit', 'यूनिट')}: {x.unit}</p>
              : <Field id={`ind-unit-${i}`} label={t('Unit (kg, pcs, ltr)', 'यूनिट (किलो, नग, लीटर)')} value={x.unit} onChange={(v) => set(i, { unit: v })} />}
            <Field id={`ind-qty-${i}`} label={t('Qty needed', 'कितना चाहिए')} value={x.qty} onChange={(v) => set(i, { qty: v })} numeric />
            {!x.stockItemId && <Field id={`ind-stock-${i}`} label={t('In stock now', 'अभी स्टॉक में')} value={x.stock} onChange={(v) => set(i, { stock: v })} numeric />}
            <Field id={`ind-purpose-${i}`} label={t('Purpose', 'किस काम के लिए')} value={x.purpose} onChange={(v) => set(i, { purpose: v })} />
            <Field id={`ind-rate-${i}`} label={t('Rate ₹ if known', 'रेट ₹ (पता हो तो)')} value={x.rate} onChange={(v) => set(i, { rate: v })} numeric />
          </div>
        </Card>
      ))}
      <Button kind="plain" className="w-full" onClick={() => setItems((xs) => [...xs, blankItem()])}>+ {t('Add item', 'आइटम जोड़ें')}</Button>
      {error && <Alert tone="red">{error}</Alert>}
      <Button accent={accent} className="w-full" disabled={busy} onClick={submit}>
        {resend ? t('Send again for approval', 'मंज़ूरी के लिए फिर भेजें') : t('Send for approval', 'मंज़ूरी के लिए भेजें')}
      </Button>
      <p className="text-sm text-slate-300">{t('Rate is optional: leave it empty if nobody knows it yet.', 'रेट ज़रूरी नहीं: पता न हो तो खाली छोड़ें।')}</p>
    </div>
  )
}

/** Type a name: matching stock items come up to tap. Anything else can still be written by hand. */
function ItemPicker({ index, x, stock, onChange }: { index: number; x: ItemDraft; stock: StockData | null; onChange: (patch: Partial<ItemDraft>) => void }) {
  const { t } = useLanguage()
  const items = stock?.items.filter((i) => i.active) ?? []
  const picked = stock?.items.find((i) => i.id === x.stockItemId)
  if (x.stockItemId) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 break-words text-lg font-bold text-slate-100">{picked ? t(picked.name, picked.nameHi) : x.item}</p>
          <button type="button" className="min-h-11 shrink-0 px-2 text-sm font-semibold text-slate-300 underline" onClick={() => onChange({ stockItemId: null, item: '', unit: '', qty: '' })}>{t('Change', 'बदलें')}</button>
        </div>
        {picked && <StockFacts item={picked} />}
        {picked && hasEnough(picked) && <Alert tone="amber">{t('There is enough for the minimum. Write in Purpose why it is needed now.', 'न्यूनतम के लिए काफ़ी है। अभी क्यों चाहिए, “किस काम के लिए” में लिखें।')}</Alert>}
      </div>
    )
  }
  const word = sameName(x.item)
  const found = word.length === 0 ? items.filter((i) => i.low).slice(0, 6) : items.filter((i) => sameName(i.name).includes(word) || i.nameHi.includes(x.item.trim())).slice(0, 6)
  return (
    <div className="space-y-2">
      <Field id={`ind-item-${index}`} label={t('Item description', 'आइटम का नाम')} value={x.item} onChange={(v) => onChange({ item: v })} />
      {found.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm text-slate-300">{word.length === 0 ? t('Running low in stock. Tap to pick:', 'स्टॉक में कम। चुनने के लिए दबाएँ:') : t('In the stock list. Tap to pick:', 'स्टॉक सूची में। चुनने के लिए दबाएँ:')}</p>
          <div className="flex flex-wrap gap-2">
            {found.map((i) => <button key={i.id} type="button" className="min-h-11 rounded-xl border border-slate-500 px-3 text-sm font-semibold text-slate-100 hover:bg-slate-800" onClick={() => onChange({ ...fromStock(i), purpose: x.purpose, partNo: x.partNo })}>{t(i.name, i.nameHi)}</button>)}
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ id, label, value, onChange, numeric }: { id: string; label: string; value: string; onChange: (v: string) => void; numeric?: boolean }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-slate-200">{label}</label>
      <input id={id} className={inputClass} value={value} inputMode={numeric ? 'decimal' : undefined} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Approve (Plant Manager, Admin)
// ---------------------------------------------------------------------------

function ApproveCard({ d, role, accent, stock, adminLimit, onDone }: { d: Indent; role: UserRole; stock: StockData | null; accent: Accent; adminLimit: number | null; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const [rows, setRows] = useState(() => d.items.map((i) => ({ id: i.id, rate: i.rate == null ? '' : String(i.rate), pending: i.ratePending, vendor: i.vendor ?? '' })))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows((xs) => xs.map((x, j) => (j === k ? { ...x, ...patch } : x)))

  const known = rows.reduce((sum, r, k) => (r.pending || num(r.rate) == null ? sum : sum + (num(r.rate) ?? 0) * d.items[k].qty), 0)
  const pendingCount = rows.filter((r) => r.pending).length

  async function decide(decision: 'approved' | 'sent_back' | 'rejected') {
    setError(null)
    if (decision === 'approved' && rows.some((r) => !r.pending && num(r.rate) == null)) {
      return setError(t('Give every item a rate, or tick "Rate not known yet".', 'हर आइटम का रेट डालें, या "रेट अभी पता नहीं" चुनें।'))
    }
    if (decision !== 'approved' && !note.trim()) return setError(t('Write the reason, so the department knows what to change.', 'कारण लिखें, ताकि विभाग को पता चले क्या बदलना है।'))
    setBusy(true)
    try {
      const result = await decideIndent(d.id!, decision, note, rows.map((r) => ({ id: r.id, rate: r.pending ? null : num(r.rate), rate_pending: r.pending, vendor: r.vendor })))
      onDone(
        result === 'waiting_admin'
          ? t('Above the value limit: sent to Admin for approval.', 'सीमा से ऊपर: एडमिन की मंज़ूरी के लिए भेजा।')
          : decision === 'approved' ? t(`${d.docNo} approved.`, `${d.docNo} मंज़ूर।`) : decision === 'sent_back' ? t(`${d.docNo} sent back.`, `${d.docNo} वापस भेजा।`) : t(`${d.docNo} rejected.`, `${d.docNo} अस्वीकार।`),
      )
    } catch (e) {
      setError(readableError(e, t))
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <IndentTitle d={d} />
      {d.status === 'waiting_admin' && <Alert tone="amber">{t('The Plant Manager approved this. It is above the value limit, so it needs Admin too.', 'प्लांट मैनेजर ने मंज़ूर किया। यह सीमा से ऊपर है, इसलिए एडमिन की मंज़ूरी भी चाहिए।')}</Alert>}
      {d.items.map((it, k) => (
        <div key={it.id} className="space-y-2 border-t border-slate-700 pt-3">
          <p className="text-sm text-slate-200">
            <b className="text-slate-100">{it.line}. {it.item}</b>{it.partNo ? ` · ${it.partNo}` : ''}<br />
            {t('Needs', 'चाहिए')} {fmtNum(it.qty)} {it.unit}{it.stockQty != null ? ` · ${t('in stock', 'स्टॉक में')} ${fmtNum(it.stockQty)}` : ''}{it.purpose ? ` · ${it.purpose}` : ''}
          </p>
          {(() => { const s = stock?.items.find((i) => i.id === it.stockItemId); return s ? <StockFacts item={s} approving={it} /> : null })()}
          <label className="flex min-h-11 items-center gap-3 text-sm text-slate-100">
            <input type="checkbox" className="h-5 w-5" checked={rows[k].pending} onChange={(e) => set(k, { pending: e.target.checked })} />
            {t('Rate not known yet: buy from market, rate from the bill', 'रेट अभी पता नहीं: बाज़ार से लें, रेट बिल से')}
          </label>
          <div className="grid grid-cols-2 gap-2">
            {!rows[k].pending && <Field id={`ap-rate-${it.id}`} label={t(`Rate ₹ per ${it.unit}`, `रेट ₹ प्रति ${it.unit}`)} value={rows[k].rate} onChange={(v) => set(k, { rate: v })} numeric />}
            <Field id={`ap-vendor-${it.id}`} label={t('Vendor (if known)', 'विक्रेता (पता हो तो)')} value={rows[k].vendor} onChange={(v) => set(k, { vendor: v })} />
          </div>
        </div>
      ))}
      <p className="border-t border-slate-700 pt-3 text-base font-bold text-slate-100">
        {t('Indent value', 'इंडेंट की कीमत')}: {fmtRs(known)}
        {pendingCount > 0 && <span className="text-sm font-semibold text-purple-300"> + {t(`${pendingCount} item(s) rate pending`, `${pendingCount} आइटम का रेट बाकी`)}</span>}
      </p>
      {adminLimit != null && role === 'plant_head' && known > adminLimit && (
        <p className="text-sm text-amber-200">{t(`Above ${fmtRs(adminLimit)}: after you approve, it also goes to Admin.`, `${fmtRs(adminLimit)} से ऊपर: आपकी मंज़ूरी के बाद एडमिन के पास भी जाएगा।`)}</p>
      )}
      <Field id={`ap-note-${d.key}`} label={t('Note (needed to send back or reject)', 'टिप्पणी (वापस भेजने या अस्वीकार के लिए ज़रूरी)')} value={note} onChange={setNote} />
      {error && <Alert tone="red">{error}</Alert>}
      <Button accent={accent} className="w-full" disabled={busy} onClick={() => void decide('approved')}>{t('Approve', 'मंज़ूर करें')}</Button>
      <div className="grid grid-cols-2 gap-2">
        <Button kind="plain" disabled={busy} onClick={() => void decide('sent_back')}>{t('Send back', 'वापस भेजें')}</Button>
        <Button kind="plain" disabled={busy} onClick={() => void decide('rejected')}>{t('Reject', 'अस्वीकार करें')}</Button>
      </div>
      <Timeline d={d} />
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Order or buy (Commercial, Admin)
// ---------------------------------------------------------------------------

function OrderView({ indents, accent, onDone }: { indents: Indent[]; accent: Accent; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const toOrder = indents.filter(isOpen).flatMap((d) => d.items.filter((i) => !i.poNo && !i.ratePending && remaining(i) > 0).map((i) => ({ d, i })))
  const ratePending = indents.filter(isOpen).flatMap((d) => d.items.filter((i) => i.ratePending).map((i) => ({ d, i })))
  const [picked, setPicked] = useState<string[]>([])
  const [po, setPo] = useState({ no: '', date: today(), vendor: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submitPo() {
    setError(null)
    if (picked.length === 0) return setError(t('Tick the items that are on this PO.', 'इस PO वाले आइटम चुनें।'))
    if (!po.no.trim() || !po.date || !po.vendor.trim()) return setError(t('Enter the ERP PO number, its date and the vendor.', 'ERP का PO नंबर, तारीख और विक्रेता डालें।'))
    setBusy(true)
    try {
      await savePo({ poNo: po.no.trim(), poDate: po.date, vendor: po.vendor.trim(), itemIds: picked, rates: {} })
      setPicked([])
      setPo({ no: '', date: today(), vendor: '' })
      onDone(t(`PO ${po.no.trim()} saved.`, `PO ${po.no.trim()} सेव हुआ।`))
    } catch (e) {
      setError(readableError(e, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3">
        <Heading>{t(`Approved, waiting for a PO (${toOrder.length})`, `मंज़ूर, PO बाकी (${toOrder.length})`)}</Heading>
        {toOrder.length === 0 ? (
          <p className="text-sm text-slate-300">{t('Nothing waiting for a PO.', 'कोई PO बाकी नहीं।')}</p>
        ) : (
          <Card className="space-y-2">
            {toOrder.map(({ d, i }) => (
              <label key={i.id} className="flex min-h-11 items-start gap-3 text-sm text-slate-200">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={picked.includes(i.id)} onChange={(e) => setPicked((xs) => (e.target.checked ? [...xs, i.id] : xs.filter((x) => x !== i.id)))} />
                <span>
                  <b className="text-slate-100">{i.item}</b> · {fmtNum(i.qty)} {i.unit}{i.rate != null ? ` · ${fmtRs(i.rate)}/${i.unit}` : ''}{i.vendor ? ` · ${i.vendor}` : ''}<br />
                  <span className="text-slate-300">{d.docNo} · {deptLabel(d.dept, t)}</span>
                </span>
              </label>
            ))}
            <div className="grid gap-2 border-t border-slate-700 pt-3 sm:grid-cols-3">
              <Field id="po-no" label={t('ERP PO number', 'ERP PO नंबर')} value={po.no} onChange={(v) => setPo({ ...po, no: v })} />
              <div>
                <label htmlFor="po-date" className="mb-1 block text-sm font-semibold text-slate-200">{t('PO date', 'PO तारीख')}</label>
                <input id="po-date" type="date" className={inputClass} value={po.date} onChange={(e) => setPo({ ...po, date: e.target.value })} />
              </div>
              <Field id="po-vendor" label={t('Vendor', 'विक्रेता')} value={po.vendor} onChange={(v) => setPo({ ...po, vendor: v })} />
            </div>
            {error && <Alert tone="red">{error}</Alert>}
            <Button accent={accent} className="w-full" disabled={busy} onClick={() => void submitPo()}>{t('Save PO · mark ordered', 'PO सेव करें · ऑर्डर हुआ')}</Button>
            <p className="text-sm text-slate-300">{t('The PO itself stays in the ERP. The app keeps its number, date and vendor.', 'PO ERP में ही रहता है। ऐप सिर्फ़ नंबर, तारीख और विक्रेता रखता है।')}</p>
          </Card>
        )}
      </section>
      <section className="space-y-3">
        <Heading>{t(`Rate pending: market buys (${ratePending.length})`, `रेट बाकी: बाज़ार से खरीद (${ratePending.length})`)}</Heading>
        {ratePending.length === 0 ? (
          <p className="text-sm text-slate-300">{t('No market buys waiting for a rate.', 'किसी बाज़ार खरीद का रेट बाकी नहीं।')}</p>
        ) : (
          ratePending.map(({ d, i }) => <BillRateCard key={i.id} d={d} it={i} accent={accent} onDone={onDone} />)
        )}
      </section>
    </div>
  )
}

function BillRateCard({ d, it, accent, onDone }: { d: Indent; it: IndentItem; accent: Accent; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const [rate, setRate] = useState('')
  const [bill, setBill] = useState('')
  const [vendor, setVendor] = useState(it.vendor ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit() {
    setError(null)
    const r = num(rate)
    if (r == null || r < 0) return setError(t('Enter the rate from the bill.', 'बिल से रेट डालें।'))
    setBusy(true)
    try {
      await saveBillRate(it.id, r, bill, vendor)
      onDone(t(`Rate saved for ${it.item}.`, `${it.item} का रेट सेव हुआ।`))
    } catch (e) {
      setError(readableError(e, t))
      setBusy(false)
    }
  }
  return (
    <Card className="space-y-2">
      <p className="text-sm text-slate-200">
        <b className="text-slate-100">{it.item}</b> · {fmtNum(it.qty)} {it.unit}<br />
        <span className="text-slate-300">{d.docNo} · {deptLabel(d.dept, t)}{it.received > 0 ? ` · ${t('received', 'आया')} ${fmtNum(it.received)}` : ''}</span>
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Field id={`br-rate-${it.id}`} label={t(`Rate ₹ per ${it.unit}`, `रेट ₹ प्रति ${it.unit}`)} value={rate} onChange={setRate} numeric />
        <Field id={`br-bill-${it.id}`} label={t('Bill no.', 'बिल नं.')} value={bill} onChange={setBill} />
        <Field id={`br-vendor-${it.id}`} label={t('Shop / vendor', 'दुकान / विक्रेता')} value={vendor} onChange={setVendor} />
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      <Button accent={accent} className="w-full" disabled={busy} onClick={() => void submit()}>{t('Save rate', 'रेट सेव करें')}</Button>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Receive (Security & Gate)
// ---------------------------------------------------------------------------

function ReceiveView({ indents, accent, onDone }: { indents: Indent[]; accent: Accent; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const open = indents.filter((d) => isOpen(d) && d.items.some((i) => remaining(i) > 0))
  const [qty, setQty] = useState<Record<string, string>>({})
  const [bill, setBill] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function submit() {
    setError(null)
    const lines = Object.entries(qty).map(([itemId, v]) => ({ itemId, qty: num(v) ?? 0 })).filter((l) => l.qty > 0)
    if (lines.length === 0) return setError(t('Enter the quantity that came for at least one item.', 'कम से कम एक आइटम की आई मात्रा डालें।'))
    setBusy(true)
    try {
      receiveGoods(user!, { billNo: bill, vehicleNo: vehicle, lines })
      setQty({})
      setBill('')
      setVehicle('')
      onDone(t('Goods saved. The GRN number appears once it uploads.', 'माल सेव हुआ। अपलोड होते ही GRN नंबर दिखेगा।'))
    } catch (e) {
      setError(readableError(e, t))
    } finally {
      setBusy(false)
    }
  }

  if (open.length === 0) return <p className="text-sm text-slate-300">{t('No approved indents waiting for goods.', 'कोई मंज़ूर इंडेंट माल का इंतज़ार नहीं कर रहा।')}</p>
  return (
    <div className="space-y-3">
      <Heading>{t(`Approved indents waiting for goods (${open.length})`, `माल बाकी वाले मंज़ूर इंडेंट (${open.length})`)}</Heading>
      <p className="text-sm text-slate-300">{t('Enter only what came in this truck. Less than ordered is fine: the rest stays open.', 'सिर्फ़ इस गाड़ी में आया माल डालें। कम आया तो ठीक है: बाकी खुला रहेगा।')}</p>
      {open.map((d) => (
        <Card key={d.key} className="space-y-2">
          <IndentTitle d={d} />
          {d.items.filter((i) => remaining(i) > 0).map((i) => (
            <div key={i.id} className="flex items-end gap-3 border-t border-slate-700 pt-2">
              <p className="min-w-0 flex-1 text-sm text-slate-200">
                <b className="text-slate-100">{i.item}</b><br />
                {t('Still to come', 'अभी आना है')} {fmtNum(remaining(i))} {i.unit}{i.poNo ? ` · PO ${i.poNo}` : ''}
              </p>
              <div className="w-32">
                <Field id={`rc-${i.id}`} label={t(`Came now (${i.unit})`, `अभी आया (${i.unit})`)} value={qty[i.id] ?? ''} onChange={(v) => setQty((q) => ({ ...q, [i.id]: v }))} numeric />
              </div>
            </div>
          ))}
        </Card>
      ))}
      <Card className="grid gap-2 sm:grid-cols-2">
        <Field id="rc-bill" label={t('Supplier bill / challan no.', 'सप्लायर बिल / चालान नं.')} value={bill} onChange={setBill} />
        <Field id="rc-vehicle" label={t('Vehicle no.', 'गाड़ी नं.')} value={vehicle} onChange={setVehicle} />
      </Card>
      {error && <Alert tone="red">{error}</Alert>}
      <Button accent={accent} className="w-full" disabled={busy} onClick={submit}>{t('Save · get GRN number', 'सेव करें · GRN नंबर लें')}</Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Register (Plant Manager, Admin, Commercial)
// ---------------------------------------------------------------------------

type Filter = 'approval' | 'nopo' | 'rate' | 'coming' | 'late' | 'all'

function Register({ indents, role, adminLimit, accent, onDone }: { indents: Indent[]; role: UserRole; adminLimit: number | null; accent: Accent; onDone: (msg: string) => void }) {
  const { t } = useLanguage()
  const day = useDay()
  const now = today()
  const groups: Record<Filter, Indent[]> = useMemo(() => ({
    approval: indents.filter((d) => d.status === 'raised' || d.status === 'waiting_admin'),
    nopo: indents.filter((d) => isOpen(d) && d.items.some((i) => !i.poNo && !i.ratePending && remaining(i) > 0)),
    rate: indents.filter((d) => isOpen(d) && d.items.some((i) => i.ratePending)),
    coming: indents.filter((d) => isOpen(d) && d.items.some((i) => remaining(i) > 0)),
    late: indents.filter((d) => (isOpen(d) || d.status === 'raised' || d.status === 'waiting_admin') && d.neededBy != null && d.neededBy < now && d.items.some((i) => remaining(i) > 0)),
    all: indents,
  }), [indents, now])
  const [filter, setFilter] = useState<Filter>('all')
  const [closing, setClosing] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [limit, setLimit] = useState(adminLimit == null ? '' : String(adminLimit))

  const tiles: { id: Filter; en: string; hi: string }[] = [
    { id: 'approval', en: 'Waiting for approval', hi: 'मंज़ूरी बाकी' },
    { id: 'nopo', en: 'Approved, no PO yet', hi: 'मंज़ूर, PO बाकी' },
    { id: 'rate', en: 'Rate pending', hi: 'रेट बाकी' },
    { id: 'coming', en: 'Goods still to come', hi: 'माल आना बाकी' },
    { id: 'late', en: 'Past needed-by date', hi: 'तारीख निकल गई' },
    { id: 'all', en: 'All indents', hi: 'सभी इंडेंट' },
  ]
  const list = groups[filter]
  const value = (d: Indent) => d.items.reduce((s, i) => s + (itemValue(i) ?? 0), 0)

  async function doClose(d: Indent) {
    setError(null)
    try {
      await shortClose(d.id!, note)
      setClosing(null)
      setNote('')
      onDone(t(`${d.docNo} closed short.`, `${d.docNo} अधूरा बंद किया।`))
    } catch (e) {
      setError(readableError(e, t))
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((tile) => (
          <button key={tile.id} type="button" aria-pressed={filter === tile.id} onClick={() => setFilter(tile.id)}
            className={`min-h-16 rounded-xl border p-3 text-left ${filter === tile.id ? 'border-sky-400 bg-sky-950/50' : 'border-slate-700 bg-slate-800/60'}`}>
            <span className="block text-2xl font-bold text-slate-100">{groups[tile.id].length}</span>
            <span className="block text-sm font-semibold text-slate-200">{t(tile.en, tile.hi)}</span>
          </button>
        ))}
      </div>
      <Heading>{t(tiles.find((x) => x.id === filter)!.en, tiles.find((x) => x.id === filter)!.hi)} ({list.length})</Heading>
      {error && <Alert tone="red">{error}</Alert>}
      {list.length === 0 && <p className="text-sm text-slate-300">{t('None.', 'कोई नहीं।')}</p>}
      <div className="space-y-3">
        {list.map((d) => (
          <Card key={d.key} className="space-y-1">
            <IndentTitle d={d} />
            <p className="text-sm text-slate-300">
              {t('Raised', 'बनाया')} {day(d.at.slice(0, 10))}
              {value(d) > 0 ? ` · ${t('value', 'कीमत')} ${fmtRs(value(d))}` : ''}
              {d.items.some((i) => i.ratePending) ? ` · ${t('some rates pending', 'कुछ रेट बाकी')}` : ''}
              {d.neededBy && d.neededBy < now && isOpen(d) && d.items.some((i) => remaining(i) > 0) ? <b className="text-red-300"> · {t('late', 'देर')}</b> : null}
            </p>
            <ul>{d.items.map((i) => <ItemLine key={i.id} it={i} showRates />)}</ul>
            <Timeline d={d} />
            {APPROVERS.includes(role) && isOpen(d) && (
              closing === d.key ? (
                <div className="space-y-2 border-t border-slate-700 pt-2">
                  <Field id={`sc-${d.key}`} label={t('Why is the rest not needed?', 'बाकी क्यों नहीं चाहिए?')} value={note} onChange={setNote} />
                  <div className="grid grid-cols-2 gap-2">
                    <Button kind="plain" onClick={() => setClosing(null)}>{t('Cancel', 'रद्द')}</Button>
                    <Button accent={accent} onClick={() => void doClose(d)}>{t('Close short', 'अधूरा बंद करें')}</Button>
                  </div>
                </div>
              ) : (
                <button type="button" className="min-h-11 text-sm font-semibold text-slate-300 underline" onClick={() => { setClosing(d.key); setNote('') }}>
                  {t('Close short (rest not needed)', 'अधूरा बंद करें (बाकी नहीं चाहिए)')}
                </button>
              )
            )}
          </Card>
        ))}
      </div>
      {role === 'admin_owner' && (
        <Card className="space-y-2">
          <Heading>{t('Admin approval limit', 'एडमिन मंज़ूरी सीमा')}</Heading>
          <p className="text-sm text-slate-300">{t('Indents above this value need Admin after the Plant Manager. Leave empty for no Admin step.', 'इस कीमत से ऊपर के इंडेंट प्लांट मैनेजर के बाद एडमिन के पास जाएँगे। खाली छोड़ें तो एडमिन की ज़रूरत नहीं।')}</p>
          <div className="flex items-end gap-2">
            <div className="flex-1"><Field id="adm-limit" label={t('Limit ₹', 'सीमा ₹')} value={limit} onChange={setLimit} numeric /></div>
            <Button kind="plain" onClick={() => void setAdminLimit(num(limit)).then(() => onDone(t('Limit saved.', 'सीमा सेव हुई।'))).catch((e) => setError(readableError(e, t)))}>{t('Save', 'सेव')}</Button>
          </div>
        </Card>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

export function IndentsPage({ role, accent = 'gate', stock = null, orderItem }: {
  role: UserRole
  accent?: Accent
  /** The Maintenance stock list, to pick items from. */
  stock?: StockData | null
  /** Opened from the Stock screen with this item. */
  orderItem?: string | null
}) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const { data, indents, queue, error, reload } = useIndents(user)
  const [notice, setNotice] = useState<string | null>(null)
  const [resendKey, setResendKey] = useState<string | null>(null)

  const mine = indents.filter((d) => d.byMe)
  const toApprove = indents.filter((d) => d.status === 'raised' || (d.status === 'waiting_admin' && role === 'admin_owner'))
  const toOrderCount = indents.filter(isOpen).reduce((n, d) => n + d.items.filter((i) => (!i.poNo && !i.ratePending && remaining(i) > 0) || i.ratePending).length, 0)
  const toReceive = indents.filter((d) => isOpen(d) && d.items.some((i) => remaining(i) > 0))
  const myAction = mine.filter((d) => d.status === 'sent_back').length

  const tabs: { id: Tab; label: string }[] = [
    ...(RECEIVERS.includes(role) ? [{ id: 'receive' as const, label: `${t('Receive goods', 'माल लें')}${toReceive.length ? ` (${toReceive.length})` : ''}` }] : []),
    ...(APPROVERS.includes(role) ? [{ id: 'approve' as const, label: `${t('To approve', 'मंज़ूरी के लिए')}${toApprove.length ? ` (${toApprove.length})` : ''}` }] : []),
    ...(BUYERS.includes(role) ? [{ id: 'order' as const, label: `${t('Order or buy', 'ऑर्डर या खरीद')}${toOrderCount ? ` (${toOrderCount})` : ''}` }] : []),
    ...(RAISERS.includes(role) ? [
      { id: 'new' as const, label: t('New indent', 'नया इंडेंट') },
      { id: 'mine' as const, label: `${t('My indents', 'मेरे इंडेंट')}${myAction ? ` (${myAction})` : ''}` },
    ] : []),
    ...([...APPROVERS, ...BUYERS].includes(role) ? [{ id: 'all' as const, label: t('Register', 'रजिस्टर') }] : []),
  ]
  const [tab, setTab] = useState<Tab>(orderItem && RAISERS.includes(role) ? 'new' : (tabs[0]?.id ?? 'mine'))

  function done(msg: string) {
    setNotice(msg)
    setResendKey(null)
    if (tab === 'new') setTab('mine')
    void reload()
    window.scrollTo({ top: 0 })
  }

  const refused = queue.filter((a) => a.refusal)
  const resend = resendKey ? mine.find((d) => d.key === resendKey) : undefined

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">{t('Indents', 'इंडेंट')}</h1>
        <p className="text-sm text-slate-300">{t('Requests for items to buy, from indent to goods received.', 'खरीद के लिए माँग: इंडेंट से माल आने तक।')}</p>
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1" role="tablist">
        {tabs.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => { setTab(x.id); setNotice(null); setResendKey(null) }}
            className={`min-h-11 whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${tab === x.id ? 'border-sky-400 bg-sky-950/60 text-sky-200' : 'border-slate-600 text-slate-200'}`}>
            {x.label}
          </button>
        ))}
      </div>
      {notice && <Alert tone="green">{notice}</Alert>}
      {!!error && !data && <Alert tone="red">{t('Could not load indents: ', 'इंडेंट लोड नहीं हुए: ')}{readableError(error, t)}</Alert>}
      {queue.length - refused.length > 0 && (
        <Alert tone="amber">{t(`${queue.length - refused.length} entries waiting to upload. They go by themselves when the internet is back.`, `${queue.length - refused.length} एंट्री अपलोड बाकी। इंटरनेट आते ही अपने आप जाएँगी।`)}</Alert>
      )}
      {refused.map((a) => (
        <Alert key={a.payload.idempotency_key} tone="red">
          {t('Not saved:', 'सेव नहीं हुआ:')} {a.refusal}{' '}
          <button type="button" className="font-semibold underline" onClick={() => dropRefused(a.payload.idempotency_key)}>{t('Remove from this phone', 'इस फ़ोन से हटाएँ')}</button>
        </Alert>
      ))}

      {tab === 'new' && <NewIndent role={role} accent={accent} stock={stock} orderItem={orderItem} onDone={done} />}
      {tab === 'mine' && (resend ? (
        <NewIndent key={resend.key} role={role} accent={accent} stock={stock} resend={resend} onDone={done} />
      ) : (
        <div className="space-y-3">
          {mine.length === 0 && <p className="text-sm text-slate-300">{t('You have not raised any indent yet.', 'आपने अभी कोई इंडेंट नहीं बनाया।')}</p>}
          {mine.map((d) => (
            <Card key={d.key} className="space-y-1">
              <IndentTitle d={d} />
              <ul>{d.items.map((i) => <ItemLine key={i.id} it={i} showRates={false} />)}</ul>
              {d.status === 'sent_back' && (
                <Button accent={accent} className="w-full" onClick={() => setResendKey(d.key)}>{t('Change and send again', 'बदलकर फिर भेजें')}</Button>
              )}
              <Timeline d={d} />
            </Card>
          ))}
        </div>
      ))}
      {tab === 'approve' && (
        <div className="space-y-3">
          <Heading>{t(`Waiting for your approval (${toApprove.length})`, `आपकी मंज़ूरी बाकी (${toApprove.length})`)}</Heading>
          {toApprove.length === 0 && <p className="text-sm text-slate-300">{t('Nothing waiting.', 'कुछ बाकी नहीं।')}</p>}
          {toApprove.filter((d) => !d.pending).map((d) => (
            <ApproveCard key={`${d.key}:${d.status}`} d={d} role={role} accent={accent} stock={stock} adminLimit={data?.adminLimit ?? null} onDone={done} />
          ))}
          {role === 'plant_head' && indents.some((d) => d.status === 'waiting_admin') && (
            <p className="text-sm text-slate-300">{t('Indents above the value limit wait for Admin after your approval: see Register.', 'सीमा से ऊपर के इंडेंट आपकी मंज़ूरी के बाद एडमिन के पास हैं: रजिस्टर देखें।')}</p>
          )}
        </div>
      )}
      {tab === 'order' && <OrderView indents={indents} accent={accent} onDone={done} />}
      {tab === 'receive' && <ReceiveView indents={indents} accent={accent} onDone={done} />}
      {tab === 'all' && <Register indents={indents.filter((d) => !d.pending)} role={role} adminLimit={data?.adminLimit ?? null} accent={accent} onDone={done} />}
    </div>
  )
}
