import { lotRef, grnPrefix } from '../lib/rmInwardService'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import {
  BLOCK_TYPES,
  entryStatus,
  isLotFinished,
  liveWeighments,
  lotBilledKg,
  lotBlocks,
  lotNeedsSleeveWeight,
  lotSleeveIron,
  unsortedLines,
  type EntryStatus,
  type InwardEntry,
  type IqcLot,
} from '../lib/rmInwardService'
import { materialGroupOf, partyLabel } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'
import { Chip, SmallButton, dayIst, formatDate, formatKg, formatTime, todayIst } from './rmUi'
import { photoViewUrl } from '../lib/rmPhotoStore'
import { readableError } from '../../lib/errorMessage'

// The clickable boxes at the top of the Raw Material "Today" screen (Plant Head / Owner).
// Every box opens its own list underneath; every row in a list opens the full bill.

type Tile = 'trucks' | 'office' | 'waiting' | 'weighing' | 'finished' | 'received' | 'suppliers' | 'cost'

interface Props {
  masters: CachedMasters
  entries: InwardEntry[]
  lots: IqcLot[]
  userName: (id: string | null) => string
  busy: boolean
  onCheckAndPrint: (lot: IqcLot) => void
  onPrint: (lot: IqcLot) => void
  /** Real cost per kg of aluminium: Owner only (owner decision, 12 Dec 2026). */
  showCost: boolean
  /** Owner only (migration 53): remove a wrong bill or IQC lot. Throws a readable error on failure. */
  canRemove?: boolean
  onRemoveBill?: (entry: InwardEntry, reason: string) => Promise<void>
  onRemoveLot?: (lot: IqcLot, reason: string) => Promise<void>
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—'
}

/** "1 lot" / "3 lots" */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function perKg(n: number): string {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/kg`
}

export interface LotCost {
  /** Bill value of the lines this lot covers (kg × rate). */
  value: number
  billed: number
  al: number
  /** Value ÷ kg on bill: what the bill says aluminium-bearing material costs. */
  billRate: number
  /** Value ÷ aluminium recovered: what each kg of real aluminium actually cost. */
  real: number | null
}

/** Null when any covered bill line has no rate (the cost cannot be worked out honestly). */
export function lotCost(lot: IqcLot, entry: InwardEntry | undefined, isAl: (typeId: string) => boolean): LotCost | null {
  if (!entry) return null
  const lines = entry.lines.filter((l) => lot.lineIds.includes(l.id))
  // Only bills the office has verified, so the rupee figure rests on checked rates and kg.
  if (!entry.verifiedAt) return null
  if (lines.length === 0 || lines.some((l) => l.ratePerKg == null)) return null
  const value = lines.reduce((a, l) => a + l.kg * (l.ratePerKg ?? 0), 0)
  const billed = lines.reduce((a, l) => a + l.kg, 0)
  // Engine blocks: no honest aluminium figure until the Owner sets the sleeve weight.
  if (lotSleeveIron(lot) == null) return null
  const al = lotAluminiumKg(lot, isAl)
  if (billed <= 0) return null
  return { value, billed, al, billRate: value / billed, real: al > 0 ? value / al : null }
}

/** Aluminium in a lot: aluminium weighed, less the iron in engine-block sleeves once the Owner has set it. */
export function lotAluminiumKg(lot: IqcLot, isAl: (typeId: string) => boolean): number {
  const weighed = liveWeighments(lot)
    .filter((w) => isAl(w.materialTypeId))
    .reduce((a, w) => a + w.kg, 0)
  return Math.max(weighed - (lotSleeveIron(lot) ?? 0), 0)
}

function extraText(real: number, billRate: number): string {
  const d = real - billRate
  return `${d >= 0 ? '+' : '−'}${perKg(Math.abs(d))} (${d >= 0 ? '+' : '−'}${((Math.abs(d) / billRate) * 100).toFixed(1)}%)`
}

function rupees(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

function BillPaperwork({ entry, docs }: { entry: InwardEntry; docs: { code: string; name: string }[] }) {
  const { t } = useLanguage()
  const [url, setUrl] = useState<string | null | 'none'>(null)
  const [busy, setBusy] = useState(false)
  async function openPhoto() {
    if (!entry.photoPath) return setUrl('none')
    setBusy(true)
    const u = await photoViewUrl(entry.photoPath)
    setBusy(false)
    if (!u) return setUrl('none')
    setUrl(u)
  }
  const got = docs.filter((d) => entry.docsReceived.includes(d.code))
  return (
    <section className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-100">{t('Paperwork', 'कागज़ात')}</h3>
        <div className="flex items-center gap-2">
          {entry.verifiedAt && !entry.photoPath ? (
            <Chip tone="info">{t('Before photos: not office-checked', 'फ़ोटो से पहले का: कमर्शियल जाँच नहीं')}</Chip>
          ) : entry.verifiedAt ? (
            <Chip tone="done">{t(`Commercial verified ${formatDate(entry.verifiedAt)}`, `कमर्शियल ने ${formatDate(entry.verifiedAt)} को जाँचा`)}</Chip>
          ) : (
            <Chip tone="wait">{t('Waiting for office check', 'कमर्शियल जाँच बाकी')}</Chip>
          )}
          {entry.photoPath && (
            <SmallButton disabled={busy} onClick={() => void openPhoto()}>
              {t('View bill photo', 'बिल की फ़ोटो देखें')}
            </SmallButton>
          )}
        </div>
      </div>
      {url && url !== 'none' && (
        <a href={url} target="_blank" rel="noreferrer" title={t('Open full size', 'पूरा आकार खोलें')}>
          <img src={url} alt={t('Bill photo', 'बिल की फ़ोटो')} className="max-h-96 w-full rounded-lg border border-slate-600 bg-white object-contain" />
        </a>
      )}
      {url === 'none' && (
        <p className="text-xs text-slate-400">{t('The photo has not reached the office yet.', 'फ़ोटो अभी कमर्शियल तक नहीं पहुँची।')}</p>
      )}
      <p className="text-sm text-slate-300">
        {t(`Documents received: ${got.length} of ${docs.length}`, `मिले कागज़: ${docs.length} में से ${got.length}`)}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {docs.map((d) => {
          const on = entry.docsReceived.includes(d.code)
          return (
            <span
              key={d.code}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${on ? 'bg-emerald-950 text-emerald-200' : 'bg-slate-700 text-slate-400 line-through'}`}
            >
              {d.name}
            </span>
          )
        })}
      </div>
    </section>
  )
}

export function RmDashboard({ masters, entries, lots, userName, busy, onCheckAndPrint, onPrint, showCost, canRemove, onRemoveBill, onRemoveLot }: Props) {
  const { t, language } = useLanguage()
  const [tile, setTile] = useState<Tile>('trucks')
  const [openEntryId, setOpenEntryId] = useState<string | null>(null)
  const [openParty, setOpenParty] = useState<string | null>(null)
  const today = todayIst()
  const now = Date.now()

  const typeOf = (id: string) => masters.materialTypes.find((m) => m.id === id)
  const typeName = (id: string | null) => (id ? typeOf(id)?.name ?? '' : '')
  const isAl = (id: string) => {
    const m = typeOf(id)
    return m ? materialGroupOf(m) === 'aluminium' : false
  }
  const party = (id: string) => masters.parties.find((p) => p.id === id)
  const partyName = (id: string) => party(id)?.name ?? t('Party', 'पार्टी')
  const billedName = (code: string) => masters.billingTypes.find((b) => b.code === code)?.name ?? code
  const entryOf = (id: string) => entries.find((e) => e.id === id)
  const lineText = (e: InwardEntry, ids?: string[]) =>
    e.lines
      .filter((l) => !ids || ids.includes(l.id))
      .map((l) => `${l.billingTypeCode === 'CONSUMABLES' ? typeName(l.consumableTypeId) : billedName(l.billingTypeCode)} ${formatKg(l.kg)}`)
      .join(' + ')
  const weighed = (lot: IqcLot) => liveWeighments(lot).reduce((a, w) => a + w.kg, 0)
  const alKg = (lot: IqcLot) => lotAluminiumKg(lot, isAl)
  const since = (iso: string) => {
    const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return h > 0 ? t(`${h} h ${m} min`, `${h} घंटे ${m} मिनट`) : t(`${m} min`, `${m} मिनट`)
  }

  // ---- the numbers behind each box (all worked out from the loaded records) ----
  const todays = entries.filter((e) => e.entryDate === today)
  const todaysKg = todays.reduce((a, e) => a + e.lines.reduce((b, l) => b + l.kg, 0), 0)
  const waiting = entries
    .filter((e) => !e.pending && unsortedLines(e, lots).length > 0)
    .sort((a, b) => a.enteredAt.localeCompare(b.enteredAt))
  const officeWaiting = entries.filter((e) => !e.pending && !e.verifiedAt).sort((a, b) => a.enteredAt.localeCompare(b.enteredAt))
  const weighing = lots.filter((l) => !isLotFinished(l))
  const weighingKg = weighing.reduce((a, l) => a + weighed(l), 0)
  const finishedToday = lots.filter((l) => l.finishedAt && dayIst(l.finishedAt) === today)
  const ftBilled = finishedToday.reduce((a, l) => a + lotBilledKg(l, entryOf(l.inwardEntryId)), 0)
  const ftAl = finishedToday.reduce((a, l) => a + alKg(l), 0)

  const received = useMemo(() => {
    const m = new Map<string, { kg: number; n: number; how: 'iqc' | 'gate' }>()
    for (const l of lots)
      for (const w of liveWeighments(l))
        if (dayIst(w.createdAt) === today) {
          const s = m.get(w.materialTypeId) ?? { kg: 0, n: 0, how: 'iqc' as const }
          m.set(w.materialTypeId, { ...s, kg: s.kg + w.kg, n: s.n + 1 })
        }
    for (const e of entries)
      if (!e.pending && e.entryDate === today)
        for (const l of e.lines)
          if (l.billingTypeCode === 'CONSUMABLES' && l.consumableTypeId) {
            const s = m.get(l.consumableTypeId) ?? { kg: 0, n: 0, how: 'gate' as const }
            m.set(l.consumableTypeId, { ...s, kg: s.kg + l.kg, n: s.n + 1 })
          }
    return [...m].map(([id, s]) => ({ id, ...s })).sort((a, b) => b.kg - a.kg)
  }, [lots, entries, today])
  const receivedKg = received.reduce((a, r) => a + r.kg, 0)

  const suppliers = useMemo(() => {
    const m = new Map<
      string,
      { lots: IqcLot[]; billed: number; al: number; weighed: number; cValue: number; cBilled: number; cAl: number; unpriced: number }
    >()
    for (const l of lots) {
      if (!l.finishedAt) continue
      const e = entries.find((x) => x.id === l.inwardEntryId)
      if (!e) continue
      const s = m.get(e.partyId) ?? { lots: [], billed: 0, al: 0, weighed: 0, cValue: 0, cBilled: 0, cAl: 0, unpriced: 0 }
      const c = lotCost(l, e, (id) => {
        const mt = masters.materialTypes.find((x) => x.id === id)
        return mt ? materialGroupOf(mt) === 'aluminium' : false
      })
      if (c && c.al > 0) {
        s.cValue += c.value
        s.cBilled += c.billed
        s.cAl += c.al
      } else s.unpriced += 1
      s.lots.push(l)
      s.billed += lotBilledKg(l, e)
      s.al += lotAluminiumKg(l, (id) => {
        const mt = masters.materialTypes.find((x) => x.id === id)
        return mt ? materialGroupOf(mt) === 'aluminium' : false
      })
      s.weighed += liveWeighments(l).reduce((a, w) => a + w.kg, 0)
      m.set(e.partyId, s)
    }
    return [...m].map(([partyId, s]) => ({ partyId, ...s })).sort((a, b) => b.billed - a.billed)
  }, [lots, entries, masters])
  const supBilled = suppliers.reduce((a, s) => a + s.billed, 0)
  const supAl = suppliers.reduce((a, s) => a + s.al, 0)
  const cValue = suppliers.reduce((a, s) => a + s.cValue, 0)
  const cBilled = suppliers.reduce((a, s) => a + s.cBilled, 0)
  const cAl = suppliers.reduce((a, s) => a + s.cAl, 0)
  const costRows = suppliers.filter((s) => s.cAl > 0).sort((a, b) => a.cValue / a.cAl - b.cValue / b.cAl)

  const allTiles: { id: Tile; step: string; label: string; value: string; sub: string }[] = [
    {
      id: 'trucks',
      step: t('1 · Gate Entry', '1 · गेट एंट्री'),
      label: t('Trucks today', 'आज की गाड़ियाँ'),
      value: String(todays.length),
      sub: t(`${formatKg(todaysKg)} on bills`, `बिल पर ${formatKg(todaysKg)}`),
    },
    {
      id: 'waiting',
      step: t('2 · Inward QC', '2 · इनवर्ड क्यूसी'),
      label: t('Bills waiting for Inward QC', 'इनवर्ड क्यूसी बाकी बिल'),
      value: String(waiting.length),
      sub: waiting[0] ? t(`Oldest waiting ${since(waiting[0].enteredAt)}`, `सबसे पुराना ${since(waiting[0].enteredAt)} से`) : t('None waiting', 'कोई बाकी नहीं'),
    },
    {
      id: 'weighing',
      step: t('2 · Inward QC', '2 · इनवर्ड क्यूसी'),
      label: t('Lots being weighed', 'तौले जा रहे लॉट'),
      value: String(weighing.length),
      sub: t(`${formatKg(weighingKg)} weighed so far`, `अब तक ${formatKg(weighingKg)} तौला`),
    },
    {
      id: 'office',
      step: t('1 · Commercial', '1 · कमर्शियल'),
      label: t('Bills waiting for office check', 'कमर्शियल जाँच बाकी बिल'),
      value: String(officeWaiting.length),
      sub: officeWaiting[0]
        ? t(`Oldest from ${formatDate(officeWaiting[0].enteredAt)}`, `सबसे पुराना ${formatDate(officeWaiting[0].enteredAt)} का`)
        : t('All checked', 'सब जाँचे गए'),
    },
    {
      id: 'finished',
      step: t('3 · Plant Manager', '3 · प्लांट मैनेजर'),
      label: t('Lots finished today', 'आज पूरे लॉट'),
      value: String(finishedToday.length),
      sub: t(`Aluminium recovered ${pct(ftAl, ftBilled)}`, `एल्युमिनियम ${pct(ftAl, ftBilled)} निकला`),
    },
    {
      id: 'received',
      step: t('Stock', 'स्टॉक'),
      label: t('Received into stock today', 'आज स्टॉक में आया'),
      value: formatKg(receivedKg),
      sub: t(count(received.length, 'material', 'materials'), `${received.length} माल`),
    },
    {
      id: 'suppliers',
      step: t('Last 30 days', 'पिछले 30 दिन'),
      label: t('Recovery by supplier', 'पार्टी के हिसाब से निकासी'),
      value: pct(supAl, supBilled),
      sub: t(`${count(suppliers.length, 'supplier', 'suppliers')}, finished lots`, `${suppliers.length} पार्टी, पूरे लॉट`),
    },
    {
      id: 'cost',
      step: t('Last 30 days', 'पिछले 30 दिन'),
      label: t('Real cost per kg of aluminium', 'असली लागत प्रति किलो एल्युमिनियम'),
      value: cAl > 0 ? perKg(cValue / cAl) : '—',
      sub:
        cAl > 0 && cBilled > 0
          ? t(`Bill rate ${perKg(cValue / cBilled)}`, `बिल रेट ${perKg(cValue / cBilled)}`)
          : t('Needs finished lots with rates', 'रेट वाले पूरे लॉट चाहिए'),
    },
  ]
  const tiles = allTiles.filter((x) => showCost || x.id !== 'cost')

  const chip = (s: EntryStatus) =>
    ({
      upload: <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>,
      waiting: <Chip tone="wait">{t('Waiting for Inward QC', 'इनवर्ड क्यूसी बाकी')}</Chip>,
      in_progress: <Chip tone="info">{t('Inward QC in progress', 'इनवर्ड क्यूसी चल रही')}</Chip>,
      sorted: <Chip tone="done">{t('Sorted', 'छँट गया')}</Chip>,
      stock: <Chip tone="done">{t('In stock', 'स्टॉक में')}</Chip>,
    })[s]

  const lotChip = (lot: IqcLot) =>
    !isLotFinished(lot) ? (
      <Chip tone="info">{t('Being weighed', 'तौला जा रहा')}</Chip>
    ) : lot.checkedAt ? (
      <Chip tone="done">{t('Checked', 'जाँचा गया')}</Chip>
    ) : (
      <Chip tone="wait">{t('To check', 'जाँच बाकी')}</Chip>
    )

  const lotAction = (lot: IqcLot) =>
    lot.finishedAt && !lot.checkedAt && lotNeedsSleeveWeight(lot) ? (
      <Chip tone="wait">
        {showCost
          ? t('Enter sleeve weight in "To check" below', 'नीचे "जाँच बाकी" में स्लीव का वज़न डालें')
          : t('Waiting for Admin: sleeve weight', 'एडमिन का इंतज़ार: स्लीव का वज़न')}
      </Chip>
    ) : lot.finishedAt && !lot.checkedAt ? (
      <SmallButton primary disabled={busy} onClick={() => onCheckAndPrint(lot)}>
        {t('Check and print', 'जाँचें और प्रिंट करें')}
      </SmallButton>
    ) : lot.checkedAt ? (
      <SmallButton onClick={() => onPrint(lot)}>{t('Print again', 'फिर प्रिंट करें')}</SmallButton>
    ) : null

  const Row = ({ onClick, children, right }: { onClick: () => void; children: ReactNode; right?: ReactNode }) => (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-left hover:border-sky-500"
      >
        <div className="min-w-0 text-sm">{children}</div>
        {right}
      </button>
    </li>
  )

  const empty = (en: string, hi: string) => <p className="text-sm text-slate-400">{t(en, hi)}</p>

  const openEntry = openEntryId ? entryOf(openEntryId) : undefined

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((x) => {
          const on = tile === x.id
          return (
            <button
              key={x.id}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setTile(x.id)
                setOpenParty(null)
              }}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                on ? 'border-sky-400 bg-sky-950/60 ring-2 ring-sky-500/40' : 'border-slate-700 bg-slate-800/60 hover:border-sky-500'
              }`}
            >
              <p className="text-xs text-slate-400">{x.step}</p>
              <p className="text-sm font-semibold text-slate-200">{x.label}</p>
              <p className="text-2xl font-bold tabular-nums text-sky-300">{x.value}</p>
              <p className="text-xs text-slate-400">{x.sub}</p>
            </button>
          )
        })}
      </div>

      <div className="rounded-2xl border border-slate-700 bg-slate-900/40 p-4">
        <h2 className="mb-3 text-base font-semibold text-slate-100">{tiles.find((x) => x.id === tile)?.label}</h2>

        {tile === 'trucks' && (
          <ul className="space-y-2">
            {todays.length === 0 && empty('No trucks entered today yet.', 'आज अभी कोई गाड़ी नहीं आई।')}
            {todays.map((e) => (
              <Row key={e.id} onClick={() => setOpenEntryId(e.id)} right={chip(entryStatus(e, lots))}>
                <p className="font-semibold text-slate-100">
                  {grnPrefix(e)}{partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo}
                </p>
                <p className="text-slate-300">{lineText(e)}</p>
                <p className="text-xs text-slate-400">
                  {formatTime(e.enteredAt)}
                  {e.vehicleNo ? ` · ${e.vehicleNo}` : ''} · {t('entered by', 'दर्ज')} {userName(e.enteredBy)}
                </p>
              </Row>
            ))}
          </ul>
        )}

        {tile === 'waiting' && (
          <ul className="space-y-2">
            {waiting.length === 0 && empty('Nothing waiting for Inward QC.', 'इनवर्ड क्यूसी के लिए कुछ बाकी नहीं।')}
            {waiting.map((e) => (
              <Row
                key={e.id}
                onClick={() => setOpenEntryId(e.id)}
                right={<Chip tone="wait">{t(`Waiting ${since(e.enteredAt)}`, `${since(e.enteredAt)} से`)}</Chip>}
              >
                <p className="font-semibold text-slate-100">
                  {grnPrefix(e)}{partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo}
                </p>
                <p className="text-slate-300">{lineText(e, unsortedLines(e, lots).map((l) => l.id))}</p>
                <p className="text-xs text-slate-400">
                  {t('Arrived', 'आई')} {formatTime(e.enteredAt)}
                  {e.entryDate !== today ? ` · ${formatDate(e.enteredAt)}` : ''}
                </p>
              </Row>
            ))}
            {waiting.length > 0 && (
              <p className="text-xs text-slate-400">{t('Oldest first. The Inward QC sorts these on the Inward QC phone.', 'सबसे पुराना पहले। इनवर्ड क्यूसी इन्हें इनवर्ड क्यूसी फ़ोन पर छाँटते हैं।')}</p>
            )}
          </ul>
        )}

        {tile === 'weighing' && (
          <ul className="space-y-2">
            {weighing.length === 0 && empty('No lot is being weighed right now.', 'अभी कोई लॉट नहीं तौला जा रहा।')}
            {weighing.map((l) => {
              const e = entryOf(l.inwardEntryId)
              const last = liveWeighments(l).slice(-1)[0]
              return (
                <Row key={l.key} onClick={() => e && setOpenEntryId(e.id)} right={lotChip(l)}>
                  <p className="font-semibold text-slate-100">
                    {lotRef(l) ? `${lotRef(l)} · ` : ''}
                    {e ? partyName(e.partyId) : ''}
                  </p>
                  <p className="text-slate-300">
                    {t('Weighed', 'तौला')} {formatKg(weighed(l))} {t('of', 'में से')} {formatKg(lotBilledKg(l, e))} {t('on bill', 'बिल पर')} ·{' '}
                    {t(count(liveWeighments(l).length, 'weighment', 'weighments'), `${liveWeighments(l).length} बार`)}
                  </p>
                  <p className="text-xs text-slate-400">
                    {last
                      ? t(`Last weighment ${formatTime(last.createdAt)} by ${userName(last.createdBy)}`, `आखिरी वज़न ${formatTime(last.createdAt)}, ${userName(last.createdBy)}`)
                      : t(`Opened ${formatTime(l.openedAt)} by ${userName(l.openedBy)}`, `${formatTime(l.openedAt)} पर ${userName(l.openedBy)} ने खोला`)}
                  </p>
                </Row>
              )
            })}
          </ul>
        )}

        {tile === 'finished' && (
          <ul className="space-y-2">
            {finishedToday.length === 0 && empty('No lot finished today yet.', 'आज अभी कोई लॉट पूरा नहीं हुआ।')}
            {finishedToday.map((l) => {
              const e = entryOf(l.inwardEntryId)
              const billed = lotBilledKg(l, e)
              return (
                <li key={l.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3">
                  <button type="button" onClick={() => e && setOpenEntryId(e.id)} className="min-w-0 flex-1 text-left text-sm">
                    <p className="font-semibold text-slate-100">
                      {lotRef(l)} · {e ? partyName(e.partyId) : ''}
                    </p>
                    <p className="text-slate-300">
                      {t('Aluminium', 'एल्युमिनियम')} {formatKg(alKg(l))} ({pct(alKg(l), billed)} {t('of bill', 'बिल का')}) · {t('weighed', 'तौला')}{' '}
                      {formatKg(weighed(l))} / {formatKg(billed)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {t('Finished', 'पूरा')} {l.finishedAt ? formatTime(l.finishedAt) : ''} · {userName(l.finishedBy)}
                    </p>
                  </button>
                  <div className="flex items-center gap-2">
                    {lotChip(l)}
                    {lotAction(l)}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {tile === 'office' && (
          <ul className="space-y-2">
            {officeWaiting.length === 0 && empty('Every bill has been checked by the office.', 'हर बिल कमर्शियल ने जाँच लिया है।')}
            {officeWaiting.map((e) => (
              <Row key={e.id} onClick={() => setOpenEntryId(e.id)} right={<Chip tone="wait">{t('Waiting for office check', 'कमर्शियल जाँच बाकी')}</Chip>}>
                <p className="font-semibold text-slate-100">
                  {grnPrefix(e)}{partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo}
                </p>
                <p className="text-slate-300">{lineText(e)}</p>
                <p className="text-xs text-slate-400">
                  {formatDate(e.enteredAt)} {formatTime(e.enteredAt)} · {t(`${e.docsReceived.length} documents ticked`, `${e.docsReceived.length} कागज़ टिक`)}
                </p>
              </Row>
            ))}
            {officeWaiting.length > 0 && (
              <p className="text-xs text-slate-400">
                {t('The Commercial login checks these on the Commercial check screen. They never hold up Inward QC or stock.', 'कमर्शियल लॉगिन इन्हें "कमर्शियल जाँच" स्क्रीन पर जाँचता है। इनसे इनवर्ड क्यूसी या स्टॉक नहीं रुकता।')}
              </p>
            )}
          </ul>
        )}

        {tile === 'received' && (
          <div className="overflow-x-auto">
            {received.length === 0 ? (
              empty('Nothing received into stock today yet.', 'आज अभी स्टॉक में कुछ नहीं आया।')
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400">
                    <th className="py-2 font-semibold">{t('Material', 'माल')}</th>
                    <th className="py-2 font-semibold">{t('How', 'कैसे')}</th>
                    <th className="py-2 text-right font-semibold">{t('Kg', 'किलो')}</th>
                  </tr>
                </thead>
                <tbody>
                  {received.map((r) => (
                    <tr key={r.id} className="border-t border-slate-700/70">
                      <td className="py-2 text-slate-100">{typeName(r.id)}</td>
                      <td className="py-2 text-slate-400">
                        {r.how === 'iqc'
                          ? t(count(r.n, 'Inward QC weighment', 'Inward QC weighments'), `${r.n} बार इनवर्ड क्यूसी पर तौला`)
                          : t(`${count(r.n, 'bill line', 'bill lines')} at the gate`, `गेट पर ${r.n} बिल लाइन`)}
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-100">{formatKg(r.kg)}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-slate-600 font-semibold">
                    <td className="py-2 text-slate-100">{t('Total', 'कुल')}</td>
                    <td />
                    <td className="py-2 text-right tabular-nums text-slate-100">{formatKg(receivedKg)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        )}

        {tile === 'suppliers' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-400">
              {t(
                'Aluminium recovered as a share of the kg on the bill, for lots finished in the last 30 days. Tap a supplier to see its lots.',
                'पिछले 30 दिनों में पूरे लॉट: बिल के किलो में से कितना एल्युमिनियम निकला। लॉट देखने के लिए पार्टी पर दबाएँ।',
              )}
            </p>
            {suppliers.length === 0 && empty('No finished lots in the last 30 days yet.', 'पिछले 30 दिनों में अभी कोई पूरा लॉट नहीं।')}
            <ul className="space-y-2">
              {suppliers.map((s) => {
                const p = party(s.partyId)
                const share = s.billed > 0 ? Math.min(s.al / s.billed, 1) : 0
                const open = openParty === s.partyId
                return (
                  <li key={s.partyId} className="space-y-2">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenParty(open ? null : s.partyId)}
                      className={`w-full rounded-xl border px-4 py-3 text-left text-sm ${open ? 'border-sky-400' : 'border-slate-700 hover:border-sky-500'} bg-slate-800/60`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-100">{p ? partyLabel(p) : t('Party', 'पार्टी')}</span>
                        <span className="text-lg font-bold tabular-nums text-sky-300">{pct(s.al, s.billed)}</span>
                      </div>
                      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-700">
                        <div className="h-full rounded-full bg-sky-500" style={{ width: `${share * 100}%` }} />
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {t(
                          `${count(s.lots.length, 'lot', 'lots')} · ${formatKg(s.billed)} on bills · ${formatKg(s.al)} aluminium · ${formatKg(s.weighed)} weighed`,
                          `${s.lots.length} लॉट · बिल पर ${formatKg(s.billed)} · एल्युमिनियम ${formatKg(s.al)} · तौला ${formatKg(s.weighed)}`,
                        )}
                      </p>
                    </button>
                    {open && (
                      <ul className="ml-4 space-y-2 border-l-2 border-sky-500/40 pl-3">
                        {s.lots.map((l) => {
                          const e = entryOf(l.inwardEntryId)
                          const billed = lotBilledKg(l, e)
                          return (
                            <Row key={l.key} onClick={() => e && setOpenEntryId(e.id)} right={lotChip(l)}>
                              <p className="font-semibold text-slate-100">
                                {lotRef(l)} · {l.finishedAt ? formatDate(l.finishedAt) : ''} · {t('Bill', 'बिल')} {e?.billNo}
                              </p>
                              <p className="text-slate-300">
                                {pct(alKg(l), billed)} · {formatKg(alKg(l))} {t('aluminium of', 'एल्युमिनियम, बिल')} {formatKg(billed)}
                              </p>
                            </Row>
                          )
                        })}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {tile === 'cost' && showCost && (
          <div className="space-y-3">
            <p className="text-xs text-slate-400">
              {t(
                'Real cost = bill value ÷ aluminium actually recovered at Inward QC. The cheapest real cost is at the top. Lots finished in the last 30 days whose bill the office has verified and that have a rate on every billed line. Only the Admin sees this.',
                'असली लागत = बिल मूल्य ÷ इनवर्ड क्यूसी पर निकला असली एल्युमिनियम। सबसे सस्ती असली लागत सबसे ऊपर। पिछले 30 दिनों के पूरे लॉट, जिनका बिल कमर्शियल ने जाँच लिया है और हर बिल लाइन पर रेट है। यह केवल एडमिन देखते हैं।',
              )}
            </p>
            {costRows.length === 0 && empty('No finished lot with rates yet.', 'अभी रेट वाला कोई पूरा लॉट नहीं।')}
            {cAl > 0 && cBilled > 0 && (
              <div className="rounded-xl border border-sky-500/40 bg-sky-950/40 px-4 py-3 text-sm text-slate-200">
                {t(
                  `All suppliers: bill value ${rupees(cValue)} for ${formatKg(cBilled)} on bills, of which ${formatKg(cAl)} was aluminium. Bill rate ${perKg(cValue / cBilled)}, real cost ${perKg(cValue / cAl)}, that is ${extraText(cValue / cAl, cValue / cBilled)} per kg of aluminium.`,
                  `सभी पार्टी: ${formatKg(cBilled)} बिल का मूल्य ${rupees(cValue)}, जिसमें ${formatKg(cAl)} एल्युमिनियम निकला। बिल रेट ${perKg(cValue / cBilled)}, असली लागत ${perKg(cValue / cAl)}, यानी प्रति किलो एल्युमिनियम ${extraText(cValue / cAl, cValue / cBilled)}।`,
                )}
              </div>
            )}
            {costRows.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-400">
                      <th className="py-2 font-semibold">{t('Supplier', 'पार्टी')}</th>
                      <th className="py-2 text-right font-semibold">{t('Lots', 'लॉट')}</th>
                      <th className="py-2 text-right font-semibold">{t('Bill rate', 'बिल रेट')}</th>
                      <th className="py-2 text-right font-semibold">{t('Aluminium %', 'एल्युमिनियम %')}</th>
                      <th className="py-2 text-right font-semibold">{t('Real cost', 'असली लागत')}</th>
                      <th className="py-2 text-right font-semibold">{t('Extra vs bill', 'बिल से ज़्यादा')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {costRows.map((r) => {
                      const p = party(r.partyId)
                      const real = r.cValue / r.cAl
                      const billRate = r.cValue / r.cBilled
                      const open = openParty === r.partyId
                      return [
                        <tr
                          key={r.partyId}
                          className="cursor-pointer border-t border-slate-700/70 hover:bg-slate-800/60"
                          onClick={() => setOpenParty(open ? null : r.partyId)}
                        >
                          <td className="py-2 text-slate-100">
                            <button type="button" aria-expanded={open} className="text-left font-semibold text-sky-300 underline-offset-2 hover:underline">
                              {p ? partyLabel(p) : t('Party', 'पार्टी')}
                            </button>
                            {r.unpriced > 0 && (
                              <span className="block text-xs text-slate-400">
                                {t(`${count(r.unpriced, 'lot', 'lots')} left out: bill not verified yet, or no rate on the bill`, `${r.unpriced} लॉट छोड़े: बिल अभी जाँचा नहीं गया, या रेट नहीं`)}
                              </span>
                            )}
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-300">{r.lots.length - r.unpriced}</td>
                          <td className="py-2 text-right tabular-nums text-slate-300">{perKg(billRate)}</td>
                          <td className="py-2 text-right tabular-nums text-slate-300">{pct(r.cAl, r.cBilled)}</td>
                          <td className="py-2 text-right font-semibold tabular-nums text-slate-100">{perKg(real)}</td>
                          <td className="py-2 text-right tabular-nums text-amber-300">{extraText(real, billRate)}</td>
                        </tr>,
                        open ? (
                          <tr key={`${r.partyId}-lots`}>
                            <td colSpan={6} className="pb-3">
                              <ul className="ml-4 space-y-2 border-l-2 border-sky-500/40 pl-3">
                                {r.lots.map((l) => {
                                  const e = entryOf(l.inwardEntryId)
                                  const c = lotCost(l, e, isAl)
                                  return (
                                    <Row key={l.key} onClick={() => e && setOpenEntryId(e.id)} right={lotChip(l)}>
                                      <p className="font-semibold text-slate-100">
                                        {lotRef(l)} · {l.finishedAt ? formatDate(l.finishedAt) : ''} · {t('Bill', 'बिल')} {e?.billNo}
                                      </p>
                                      <p className="text-slate-300">
                                        {c && c.real != null
                                          ? t(
                                              `Real cost ${perKg(c.real)} · bill rate ${perKg(c.billRate)} · aluminium ${pct(c.al, c.billed)}`,
                                              `असली लागत ${perKg(c.real)} · बिल रेट ${perKg(c.billRate)} · एल्युमिनियम ${pct(c.al, c.billed)}`,
                                            )
                                          : t('Not counted: bill not verified yet, no rate on the bill, or no aluminium recovered', 'नहीं गिना: बिल अभी जाँचा नहीं गया, रेट नहीं, या एल्युमिनियम नहीं निकला')}
                                      </p>
                                    </Row>
                                  )
                                })}
                              </ul>
                            </td>
                          </tr>
                        ) : null,
                      ]
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {openEntry && (
        <BillDetail
          entry={openEntry}
          lots={lots.filter((l) => l.inwardEntryId === openEntry.id)}
          partyText={party(openEntry.partyId) ? partyLabel(party(openEntry.partyId)!) : t('Party', 'पार्टी')}
          billedName={billedName}
          typeName={typeName}
          isAl={isAl}
          showCost={showCost}
          userName={userName}
          status={chip(entryStatus(openEntry, lots))}
          lotChip={lotChip}
          lotAction={lotAction}
          docs={(masters.billDocuments ?? []).map((d) => ({ code: d.code, name: language === 'hi' ? d.nameHi : d.name }))}
          onClose={() => setOpenEntryId(null)}
          onRemoveBill={
            canRemove && onRemoveBill
              ? async (reason) => {
                  await onRemoveBill(openEntry, reason)
                  setOpenEntryId(null)
                }
              : undefined
          }
          onRemoveLot={canRemove ? onRemoveLot : undefined}
        />
      )}
    </section>
  )
}

/** Owner's remove button: asks for a reason, then a second tap to confirm. */
export function RemoveControl({ label, warning, onRemove }: { label: string; warning: string; onRemove: (reason: string) => Promise<void> }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-10 rounded-lg border border-rose-500/50 px-3 text-sm font-semibold text-rose-300 hover:bg-rose-950/40"
      >
        {label}
      </button>
    )
  return (
    <div className="w-full space-y-2 rounded-xl border border-rose-500/50 bg-rose-950/30 p-3">
      <p className="text-sm text-rose-200">{warning}</p>
      <input
        className="min-h-11 w-full rounded-xl border border-slate-600 bg-slate-900 px-3 text-base text-slate-100"
        placeholder={t('Reason, e.g. test entry / entered twice', 'कारण, जैसे टेस्ट एंट्री / दो बार दर्ज')}
        aria-label={t('Reason for removing', 'हटाने का कारण')}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {err && <p className="text-sm text-rose-200">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !reason.trim()}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await onRemove(reason.trim())
              setOpen(false)
            } catch (e) {
              setErr(readableError(e, t))
            } finally {
              setBusy(false)
            }
          }}
          className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? t('Removing…', 'हटा रहे हैं…') : t('Yes, remove', 'हाँ, हटाएँ')}
        </button>
        <SmallButton disabled={busy} onClick={() => setOpen(false)}>
          {t('Keep it', 'रहने दें')}
        </SmallButton>
      </div>
    </div>
  )
}

function BillDetail({
  onRemoveBill,
  onRemoveLot,
  docs,
  showCost,
  entry,
  lots,
  partyText,
  billedName,
  typeName,
  isAl,
  userName,
  status,
  lotChip,
  lotAction,
  onClose,
}: {
  entry: InwardEntry
  lots: IqcLot[]
  partyText: string
  billedName: (code: string) => string
  typeName: (id: string | null) => string
  isAl: (id: string) => boolean
  userName: (id: string | null) => string
  status: ReactNode
  lotChip: (lot: IqcLot) => ReactNode
  lotAction: (lot: IqcLot) => ReactNode
  showCost: boolean
  onClose: () => void
  docs: { code: string; name: string }[]
  onRemoveBill?: (reason: string) => Promise<void>
  onRemoveLot?: (lot: IqcLot, reason: string) => Promise<void>
}) {
  const { t } = useLanguage()
  const blockName = (k: string) => {
    const b = BLOCK_TYPES.find((x) => x.key === k)
    return b ? t(b.en, b.hi) : k
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const totalKg = entry.lines.reduce((a, l) => a + l.kg, 0)
  const value = entry.lines.reduce((a, l) => a + (l.ratePerKg ? l.kg * l.ratePerKg : 0), 0)

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-black/60 px-3 py-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-label={t('Bill details', 'बिल विवरण')} className="w-full max-w-3xl space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-100">
              {grnPrefix(entry)}{t('Bill', 'बिल')} {entry.billNo}
            </h2>
            <p className="text-sm text-slate-300">{partyText}</p>
            <p className="text-xs text-slate-400">
              {formatDate(entry.enteredAt)} {formatTime(entry.enteredAt)}
              {entry.vehicleNo ? ` · ${entry.vehicleNo}` : ''} · {t('entered by', 'दर्ज')} {userName(entry.enteredBy)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {status}
            <SmallButton onClick={onClose}>{t('Close', 'बंद करें')}</SmallButton>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-400">
                <th className="py-2 font-semibold">{t('Billed as', 'बिल में')}</th>
                <th className="py-2 text-right font-semibold">{t('Kg', 'किलो')}</th>
                <th className="py-2 text-right font-semibold">{t('Rate ₹/kg', 'रेट ₹/किलो')}</th>
                <th className="py-2 text-right font-semibold">{t('Value', 'मूल्य')}</th>
              </tr>
            </thead>
            <tbody>
              {entry.lines.map((l) => (
                <tr key={l.id} className="border-t border-slate-700/70">
                  <td className="py-2 text-slate-100">
                    {l.billingTypeCode === 'CONSUMABLES' ? `${billedName(l.billingTypeCode)} · ${typeName(l.consumableTypeId)}` : billedName(l.billingTypeCode)}
                  </td>
                  <td className="py-2 text-right tabular-nums text-slate-200">{formatKg(l.kg)}</td>
                  <td className="py-2 text-right tabular-nums text-slate-300">{l.ratePerKg != null ? l.ratePerKg.toLocaleString('en-IN') : '—'}</td>
                  <td className="py-2 text-right tabular-nums text-slate-200">{l.ratePerKg != null ? rupees(l.kg * l.ratePerKg) : '—'}</td>
                </tr>
              ))}
              <tr className="border-t border-slate-600 font-semibold">
                <td className="py-2 text-slate-100">{t('Total', 'कुल')}</td>
                <td className="py-2 text-right tabular-nums text-slate-100">{formatKg(totalKg)}</td>
                <td />
                <td className="py-2 text-right tabular-nums text-slate-100">{value > 0 ? rupees(value) : '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <BillPaperwork entry={entry} docs={docs} />

        <section className="space-y-3">
          <h3 className="text-base font-semibold text-slate-100">{t('Inward QC', 'इनवर्ड क्यूसी')}</h3>
          {lots.length === 0 && (
            <p className="text-sm text-slate-400">
              {entry.lines.every((l) => l.billingTypeCode === 'CONSUMABLES')
                ? t('Consumables only: went straight into stock, no Inward QC.', 'केवल उपभोग्य सामान: सीधे स्टॉक में गया, इनवर्ड क्यूसी नहीं।')
                : t('Not started yet. Waiting for the Inward QC.', 'अभी शुरू नहीं हुई। इनवर्ड क्यूसी का इंतज़ार।')}
            </p>
          )}
          {lots.map((lot) => {
            const ws = liveWeighments(lot)
            const per = new Map<string, { kg: number; n: number }>()
            for (const w of ws) {
              const s = per.get(w.materialTypeId) ?? { kg: 0, n: 0 }
              per.set(w.materialTypeId, { kg: s.kg + w.kg, n: s.n + 1 })
            }
            const billed = lotBilledKg(lot, entry)
            const total = ws.reduce((a, w) => a + w.kg, 0)
            const al = lotAluminiumKg(lot, isAl)
            const blocks = lotBlocks(lot)
            const sleeveIron = lotSleeveIron(lot)
            const diff = total - billed
            const cost = showCost && isLotFinished(lot) ? lotCost(lot, entry, isAl) : null
            return (
              <div key={lot.key} className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-100">
                    {lotRef(lot) || t('New lot', 'नया लॉट')} ·{' '}
                    <span className="font-normal text-slate-300">
                      {entry.lines
                        .filter((l) => lot.lineIds.includes(l.id))
                        .map((l) => billedName(l.billingTypeCode))
                        .join(' + ')}
                    </span>
                  </p>
                  <div className="flex items-center gap-2">
                    {lotChip(lot)}
                    {lotAction(lot)}
                  </div>
                </div>
                {onRemoveLot && (
                  <RemoveControl
                    label={t('Remove this Inward QC lot', 'यह इनवर्ड क्यूसी लॉट हटाएँ')}
                    warning={t(
                      'Its weighments stop counting in stock and its bill lines go back to "Waiting for Inward QC", to be sorted again. Kept on record with your reason.',
                      'इसके वज़न स्टॉक में नहीं गिने जाएँगे और इसकी बिल लाइनें फिर "इनवर्ड क्यूसी बाकी" में जाएँगी। आपके कारण के साथ रिकॉर्ड में रहेगा।',
                    )}
                    onRemove={(reason) => onRemoveLot(lot, reason)}
                  />
                )}
                <ul className="text-sm">
                  {[...per].map(([id, s]) => (
                    <li key={id} className="flex justify-between gap-3 border-t border-slate-700/60 py-1">
                      <span className="text-slate-200">
                        {typeName(id)}
                        {s.n > 1 ? <span className="text-slate-400"> ({t(`${s.n} weighments`, `${s.n} बार`)})</span> : null}
                      </span>
                      <span className="tabular-nums text-slate-100">
                        {formatKg(s.kg)} <span className="text-xs text-slate-400">({pct(s.kg, billed)})</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-slate-400">
                  {t(
                    `Weighed ${formatKg(total)} of ${formatKg(billed)} on bill (difference ${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatKg(Math.abs(diff))}) · aluminium ${pct(al, billed)}`,
                    `बिल ${formatKg(billed)} में से ${formatKg(total)} तौला (अंतर ${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatKg(Math.abs(diff))}) · एल्युमिनियम ${pct(al, billed)}`,
                  )}
                  {lot.finishedAt ? ` · ${t('finished by', 'पूरा किया')} ${userName(lot.finishedBy)}` : ''}
                  {lot.checkedAt ? ` · ${t('checked by', 'जाँचा')} ${userName(lot.checkedBy)}` : ''}
                </p>
                {blocks.length > 0 && (
                  <p className="text-sm text-slate-300">
                    {t('Engine blocks', 'इंजन ब्लॉक')}:{' '}
                    {blocks.map((r) => `${r.blocks} × ${blockName(r.key)}`).join(' · ')} ·{' '}
                    {t(`${blocks.reduce((x, r) => x + r.sleeves, 0)} iron sleeves`, `${blocks.reduce((x, r) => x + r.sleeves, 0)} लोहे की स्लीव`)} ·{' '}
                    {sleeveIron == null
                      ? t('sleeve weight not set yet', 'स्लीव का वज़न अभी नहीं डाला')
                      : t(
                          `iron in sleeves ${formatKg(sleeveIron)} (comes out in the furnace; aluminium above is after this)`,
                          `स्लीव का लोहा ${formatKg(sleeveIron)} (भट्टी में निकलता है; ऊपर का एल्युमिनियम इसके बाद का है)`,
                        )}
                  </p>
                )}
                {cost && cost.real != null && (
                  <p className="rounded-lg bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
                    {t(
                      `Real cost ${perKg(cost.real)} of aluminium · bill rate ${perKg(cost.billRate)} · ${extraText(cost.real, cost.billRate)}`,
                      `असली लागत ${perKg(cost.real)} प्रति किलो एल्युमिनियम · बिल रेट ${perKg(cost.billRate)} · ${extraText(cost.real, cost.billRate)}`,
                    )}
                  </p>
                )}
              </div>
            )
          })}
        </section>

        {onRemoveBill && (
          <section className="border-t border-slate-700 pt-3">
            <RemoveControl
              label={t('Remove this bill', 'यह बिल हटाएँ')}
              warning={t(
                'The whole bill disappears from every list and from stock, with all its Inward QC lots. Kept on record with your reason. Only the Admin can do this.',
                'पूरा बिल, उसके सभी इनवर्ड क्यूसी लॉट के साथ, हर सूची और स्टॉक से हट जाएगा। आपके कारण के साथ रिकॉर्ड में रहेगा। यह केवल एडमिन कर सकते हैं।',
              )}
              onRemove={onRemoveBill}
            />
          </section>
        )}
      </div>
    </div>
  )
}
