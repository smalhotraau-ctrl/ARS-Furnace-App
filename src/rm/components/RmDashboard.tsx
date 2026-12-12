import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import {
  entryStatus,
  isLotFinished,
  liveWeighments,
  lotBilledKg,
  unsortedLines,
  type EntryStatus,
  type InwardEntry,
  type IqcLot,
} from '../lib/rmInwardService'
import { materialGroupOf, partyLabel } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'
import { Chip, SmallButton, dayIst, formatDate, formatKg, formatTime, todayIst } from './rmUi'

// The clickable boxes at the top of the Raw Material "Today" screen (Plant Head / Owner).
// Every box opens its own list underneath; every row in a list opens the full bill.

type Tile = 'trucks' | 'waiting' | 'weighing' | 'finished' | 'received' | 'suppliers'

interface Props {
  masters: CachedMasters
  entries: InwardEntry[]
  lots: IqcLot[]
  userName: (id: string | null) => string
  busy: boolean
  onCheckAndPrint: (lot: IqcLot) => void
  onPrint: (lot: IqcLot) => void
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—'
}

/** "1 lot" / "3 lots" */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function rupees(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

export function RmDashboard({ masters, entries, lots, userName, busy, onCheckAndPrint, onPrint }: Props) {
  const { t } = useLanguage()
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
  const alKg = (lot: IqcLot) => liveWeighments(lot).filter((w) => isAl(w.materialTypeId)).reduce((a, w) => a + w.kg, 0)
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
    const m = new Map<string, { lots: IqcLot[]; billed: number; al: number; weighed: number }>()
    for (const l of lots) {
      if (!l.finishedAt) continue
      const e = entries.find((x) => x.id === l.inwardEntryId)
      if (!e) continue
      const s = m.get(e.partyId) ?? { lots: [], billed: 0, al: 0, weighed: 0 }
      s.lots.push(l)
      s.billed += lotBilledKg(l, e)
      s.al += liveWeighments(l)
        .filter((w) => {
          const mt = masters.materialTypes.find((x) => x.id === w.materialTypeId)
          return mt ? materialGroupOf(mt) === 'aluminium' : false
        })
        .reduce((a, w) => a + w.kg, 0)
      s.weighed += liveWeighments(l).reduce((a, w) => a + w.kg, 0)
      m.set(e.partyId, s)
    }
    return [...m].map(([partyId, s]) => ({ partyId, ...s })).sort((a, b) => b.billed - a.billed)
  }, [lots, entries, masters])
  const supBilled = suppliers.reduce((a, s) => a + s.billed, 0)
  const supAl = suppliers.reduce((a, s) => a + s.al, 0)

  const tiles: { id: Tile; step: string; label: string; value: string; sub: string }[] = [
    {
      id: 'trucks',
      step: t('1 · Gate Entry', '1 · गेट एंट्री'),
      label: t('Trucks today', 'आज की गाड़ियाँ'),
      value: String(todays.length),
      sub: t(`${formatKg(todaysKg)} on bills`, `बिल पर ${formatKg(todaysKg)}`),
    },
    {
      id: 'waiting',
      step: t('2 · IQC', '2 · आईक्यूसी'),
      label: t('Bills waiting for IQC', 'आईक्यूसी बाकी बिल'),
      value: String(waiting.length),
      sub: waiting[0] ? t(`Oldest waiting ${since(waiting[0].enteredAt)}`, `सबसे पुराना ${since(waiting[0].enteredAt)} से`) : t('None waiting', 'कोई बाकी नहीं'),
    },
    {
      id: 'weighing',
      step: t('2 · IQC', '2 · आईक्यूसी'),
      label: t('Lots being weighed', 'तौले जा रहे लॉट'),
      value: String(weighing.length),
      sub: t(`${formatKg(weighingKg)} weighed so far`, `अब तक ${formatKg(weighingKg)} तौला`),
    },
    {
      id: 'finished',
      step: t('3 · Plant Head', '3 · प्लांट प्रमुख'),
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
  ]

  const chip = (s: EntryStatus) =>
    ({
      upload: <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>,
      waiting: <Chip tone="wait">{t('Waiting for IQC', 'आईक्यूसी बाकी')}</Chip>,
      in_progress: <Chip tone="info">{t('IQC in progress', 'आईक्यूसी चल रही')}</Chip>,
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
    lot.finishedAt && !lot.checkedAt ? (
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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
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
                  {partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo}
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
            {waiting.length === 0 && empty('Nothing waiting for IQC.', 'आईक्यूसी के लिए कुछ बाकी नहीं।')}
            {waiting.map((e) => (
              <Row
                key={e.id}
                onClick={() => setOpenEntryId(e.id)}
                right={<Chip tone="wait">{t(`Waiting ${since(e.enteredAt)}`, `${since(e.enteredAt)} से`)}</Chip>}
              >
                <p className="font-semibold text-slate-100">
                  {partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo}
                </p>
                <p className="text-slate-300">{lineText(e, unsortedLines(e, lots).map((l) => l.id))}</p>
                <p className="text-xs text-slate-400">
                  {t('Arrived', 'आई')} {formatTime(e.enteredAt)}
                  {e.entryDate !== today ? ` · ${formatDate(e.enteredAt)}` : ''}
                </p>
              </Row>
            ))}
            {waiting.length > 0 && (
              <p className="text-xs text-slate-400">{t('Oldest first. The IQC Supervisor sorts these on the IQC phone.', 'सबसे पुराना पहले। आईक्यूसी सुपरवाइज़र इन्हें आईक्यूसी फ़ोन पर छाँटते हैं।')}</p>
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
                    {l.lotNo != null ? `${t('Lot', 'लॉट')} ${l.lotNo} · ` : ''}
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
                      {t('Lot', 'लॉट')} {l.lotNo} · {e ? partyName(e.partyId) : ''}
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
                          ? t(count(r.n, 'IQC weighment', 'IQC weighments'), `${r.n} बार आईक्यूसी पर तौला`)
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
                                {t('Lot', 'लॉट')} {l.lotNo} · {l.finishedAt ? formatDate(l.finishedAt) : ''} · {t('Bill', 'बिल')} {e?.billNo}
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
      </div>

      {openEntry && (
        <BillDetail
          entry={openEntry}
          lots={lots.filter((l) => l.inwardEntryId === openEntry.id)}
          partyText={party(openEntry.partyId) ? partyLabel(party(openEntry.partyId)!) : t('Party', 'पार्टी')}
          billedName={billedName}
          typeName={typeName}
          isAl={isAl}
          userName={userName}
          status={chip(entryStatus(openEntry, lots))}
          lotChip={lotChip}
          lotAction={lotAction}
          onClose={() => setOpenEntryId(null)}
        />
      )}
    </section>
  )
}

function BillDetail({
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
  onClose: () => void
}) {
  const { t } = useLanguage()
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
              {t('Bill', 'बिल')} {entry.billNo}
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

        <section className="space-y-3">
          <h3 className="text-base font-semibold text-slate-100">{t('IQC', 'आईक्यूसी')}</h3>
          {lots.length === 0 && (
            <p className="text-sm text-slate-400">
              {entry.lines.every((l) => l.billingTypeCode === 'CONSUMABLES')
                ? t('Consumables only: went straight into stock, no IQC.', 'केवल उपभोग्य सामान: सीधे स्टॉक में गया, आईक्यूसी नहीं।')
                : t('Not started yet. Waiting for the IQC Supervisor.', 'अभी शुरू नहीं हुई। आईक्यूसी सुपरवाइज़र का इंतज़ार।')}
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
            const al = ws.filter((w) => isAl(w.materialTypeId)).reduce((a, w) => a + w.kg, 0)
            const diff = total - billed
            return (
              <div key={lot.key} className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-100">
                    {lot.lotNo != null ? `${t('Lot', 'लॉट')} ${lot.lotNo}` : t('New lot', 'नया लॉट')} ·{' '}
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
              </div>
            )
          })}
        </section>
      </div>
    </div>
  )
}
