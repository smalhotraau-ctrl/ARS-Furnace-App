import { lotRef } from '../lib/rmInwardService'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../../context/LanguageContext'
import { BLOCK_TYPES, liveWeighments, lotBilledKg, lotBlocks, lotSleeveIron, type InwardEntry, type IqcLot } from '../lib/rmInwardService'
import { MATERIAL_GROUP_LABELS, materialGroupOf, type MaterialType } from '../lib/rmMastersService'
import { formatDate, formatKg, formatTime } from './rmUi'

const AL_COLOURS = ['#0284c7', '#0ea5e9', '#38bdf8', '#0369a1', '#7dd3fc', '#075985']
const OTHER_COLOURS = ['#f97316', '#a8a29e', '#78716c', '#fb923c']

function pct(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—'
}

interface Props {
  lot: IqcLot
  entry: InwardEntry
  partyName: string
  partyGstin?: string | null
  billingName: (code: string) => string
  types: MaterialType[]
  userName: (id: string | null) => string
  lotsFinishedThatDay: number | null
  /** Documents that came with the bill, as ticked at the gate (and corrected by the office). */
  documents?: { name: string; received: boolean }[]
  onClose: () => void
}

// The printed IQC report, stapled to the purchase bill. Always printed light, like paper,
// whatever the screen theme. Designed to feel like a finished job: lot number, a big
// "aluminium recovered" ring, the sorter's name and the Plant Manager's CHECKED stamp.
export function IqcReport({ lot, entry, partyName, partyGstin, billingName, types, userName, lotsFinishedThatDay, documents, onClose }: Props) {
  const { t } = useLanguage()

  useEffect(() => {
    document.body.classList.add('rm-printing')
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('rm-printing')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const typeOf = (id: string) => types.find((m) => m.id === id)
  const isAl = (id: string) => {
    const m = typeOf(id)
    return m ? materialGroupOf(m) === 'aluminium' : false
  }
  const ws = liveWeighments(lot)
  const perType = new Map<string, { kg: number; n: number }>()
  for (const w of ws) {
    const p = perType.get(w.materialTypeId) ?? { kg: 0, n: 0 }
    perType.set(w.materialTypeId, { kg: p.kg + w.kg, n: p.n + 1 })
  }
  let ai = 0
  let oi = 0
  const rows = [...perType]
    .map(([id, p]) => ({ materialTypeId: id, kg: p.kg, n: p.n }))
    .sort((a, b) => Number(isAl(b.materialTypeId)) - Number(isAl(a.materialTypeId)) || b.kg - a.kg)
    .map((l) => ({
      ...l,
      name: typeOf(l.materialTypeId)?.name ?? t('Material', 'माल'),
      group: typeOf(l.materialTypeId) ? materialGroupOf(typeOf(l.materialTypeId)!) : 'aluminium',
      colour: isAl(l.materialTypeId) ? AL_COLOURS[ai++ % AL_COLOURS.length] : OTHER_COLOURS[oi++ % OTHER_COLOURS.length],
    }))
  const billedLines = entry.lines.filter((l) => lot.lineIds.includes(l.id))
  const billed = lotBilledKg(lot, entry)
  const total = rows.reduce((a, r) => a + r.kg, 0)
  const alWeighed = rows.filter((r) => r.group === 'aluminium').reduce((a, r) => a + r.kg, 0)
  // Engine blocks: the iron sleeves stay in stock (they come out in the furnace) but are not aluminium.
  const blocks = lotBlocks(lot)
  const sleeveIron = lotSleeveIron(lot) ?? 0
  const al = Math.max(alWeighed - sleeveIron, 0)
  const blockName = (k: string) => {
    const b = BLOCK_TYPES.find((x) => x.key === k)
    return b ? t(b.en, b.hi) : k
  }
  const diff = total - billed
  const share = billed > 0 ? Math.min(al / billed, 1) : 0
  const when = lot.finishedAt ?? lot.openedAt
  const C = 2 * Math.PI * 50

  return createPortal(
    <div
      className="rm-print-root fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 px-3 py-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-label={t('Inward QC report', 'इनवर्ड क्यूसी रिपोर्ट')} className="rm-paper w-full max-w-[794px] overflow-hidden rounded-md bg-white text-[#0f172a] shadow-2xl">
        <div className="flex flex-wrap justify-between gap-4 bg-[linear-gradient(120deg,#075985,#0284c7_60%,#38bdf8)] px-7 py-5 text-white">
          <div>
            <h2 className="text-2xl font-bold leading-tight">{t('Inward Quality Check Report', 'आवक गुणवत्ता जांच रिपोर्ट')}</h2>
            <p className="text-sm opacity-90">{t('ARS · Raw Material · attach with the purchase bill', 'एआरएस · कच्चा माल · खरीद बिल के साथ लगाएँ')}</p>
          </div>
          <div className="text-right">
            <span className="text-sm">{t('Inward QC lot', 'इनवर्ड क्यूसी लॉट')}</span>
            <b className="block text-3xl font-extrabold tracking-wide">
              {t('No.', 'नं.')} {lotRef(lot) || '—'}
            </b>
          </div>
        </div>

        <div className="px-7 py-5">
          <div className="mb-3 rounded-xl border border-[#e2e8f0] px-4 py-2 text-sm">
            <span className="text-[#64748b]">{t('Billed on this lot', 'इस लॉट में बिल')}: </span>
            <b>{billedLines.map((l) => `${billingName(l.billingTypeCode)} ${formatKg(l.kg)}`).join(' + ')}</b>
          </div>
          <div className="mb-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              [t('Party', 'पार्टी'), partyGstin ? `${partyName} · GST ${partyGstin}` : partyName],
              ...(entry.grnNo ? [[t('GRN number', 'जीआरएन नंबर'), entry.grnNo]] : []),
              [t('Bill number', 'बिल नंबर'), entry.billNo],
              [t('Vehicle', 'गाड़ी'), entry.vehicleNo ?? '—'],
              [t('Date', 'तारीख'), formatDate(when)],
              [t('Kg on bill', 'बिल पर किलो'), formatKg(billed)],
              [t('Kg weighed', 'तौला किलो'), formatKg(total)],
              [t('Difference', 'अंतर'), `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatKg(Math.abs(diff))}`],
            ].map(([k, v]) => (
              <div key={k}>
                <span className="block text-[#64748b]">{k}</span>
                <b className="text-[15px]">{v}</b>
              </div>
            ))}
          </div>

          <div className="mb-5 grid items-center gap-5 rounded-2xl border border-[#bae6fd] bg-[#f0f9ff] p-4 sm:grid-cols-[auto_minmax(0,1fr)]">
            <svg viewBox="0 0 120 120" className="h-[120px] w-[120px]" role="img" aria-label={pct(al, billed)}>
              <circle cx="60" cy="60" r="50" fill="none" stroke="#e2e8f0" strokeWidth="14" />
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="#0284c7"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={`${(C * share).toFixed(1)} ${C.toFixed(1)}`}
                transform="rotate(-90 60 60)"
              />
              <text x="60" y="66" textAnchor="middle" fontSize="22" fontWeight="800" fill="#0f172a">
                {pct(al, billed)}
              </text>
            </svg>
            <div>
              <h3 className="text-xl font-bold">
                {t(`${formatKg(al)} of aluminium recovered`, `${formatKg(al)} एल्युमिनियम निकला`)}
              </h3>
              <p className="text-sm text-[#334155]">
                {t(
                  `${pct(al, billed)} of the billed weight. Lot ${lotRef(lot)} is sorted and in stock.`,
                  `बिल के वज़न का ${pct(al, billed)}। लॉट ${lotRef(lot)} छँट गया और स्टॉक में है।`,
                )}
              </p>
              <div className="mt-3 flex h-[18px] overflow-hidden rounded-full bg-[#e2e8f0]">
                {rows.map((r) => (
                  <span key={r.materialTypeId} style={{ width: `${total ? (r.kg / total) * 100 : 0}%`, background: r.colour }} />
                ))}
              </div>
              <p className="mt-1 text-xs text-[#64748b]">{t('Each colour is one material, sized by its kg.', 'हर रंग एक माल है, उसके किलो के हिसाब से।')}</p>
            </div>
          </div>

          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-[#64748b]">
                <th className="border-b border-[#e2e8f0] py-2 font-semibold">{t('Material', 'माल')}</th>
                <th className="border-b border-[#e2e8f0] py-2 font-semibold">{t('Group', 'समूह')}</th>
                <th className="border-b border-[#e2e8f0] py-2 text-right font-semibold">{t('Kg', 'किलो')}</th>
                <th className="border-b border-[#e2e8f0] py-2 text-right font-semibold">{t('% of bill', 'बिल का %')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.materialTypeId}>
                  <td className="border-b border-[#e2e8f0] py-2">
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: r.colour }} />
                    {r.name}
                    {r.n > 1 && <span className="text-[#64748b]"> ({t(`${r.n} weighments`, `${r.n} बार तौला`)})</span>}
                  </td>
                  <td className="border-b border-[#e2e8f0] py-2">{t(MATERIAL_GROUP_LABELS[r.group].en, MATERIAL_GROUP_LABELS[r.group].hi)}</td>
                  <td className="border-b border-[#e2e8f0] py-2 text-right tabular-nums">{formatKg(r.kg)}</td>
                  <td className="border-b border-[#e2e8f0] py-2 text-right tabular-nums">{pct(r.kg, billed)}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="py-2">{t('Total weighed', 'कुल तौला')}</td>
                <td />
                <td className="py-2 text-right tabular-nums">{formatKg(total)}</td>
                <td className="py-2 text-right tabular-nums">{pct(total, billed)}</td>
              </tr>
            </tbody>
          </table>

          {blocks.length > 0 && (
            <div className="mt-4 rounded-lg border border-[#e2e8f0] p-3 text-sm">
              <p className="mb-1 font-semibold text-[#334155]">{t('Engine blocks: iron sleeves', 'इंजन ब्लॉक: लोहे की स्लीव')}</p>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="text-left text-xs text-[#64748b]">
                    <th className="py-1 font-semibold">{t('Block type', 'ब्लॉक प्रकार')}</th>
                    <th className="py-1 text-right font-semibold">{t('Blocks', 'ब्लॉक')}</th>
                    <th className="py-1 text-right font-semibold">{t('Sleeves', 'स्लीव')}</th>
                    <th className="py-1 text-right font-semibold">{t('Kg per sleeve', 'प्रति स्लीव किलो')}</th>
                    <th className="py-1 text-right font-semibold">{t('Iron kg', 'लोहा किलो')}</th>
                  </tr>
                </thead>
                <tbody>
                  {blocks.map((r) => (
                    <tr key={r.key} className="border-t border-[#e2e8f0]">
                      <td className="py-1">{blockName(r.key)}</td>
                      <td className="py-1 text-right tabular-nums">{r.blocks}</td>
                      <td className="py-1 text-right tabular-nums">{r.sleeves}</td>
                      <td className="py-1 text-right tabular-nums">{r.kgPerSleeve == null ? '—' : formatKg(r.kgPerSleeve)}</td>
                      <td className="py-1 text-right tabular-nums">{r.ironKg == null ? '—' : formatKg(r.ironKg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-[#475569]">
                {t(
                  `Aluminium weighed ${formatKg(alWeighed)} − iron in sleeves ${formatKg(sleeveIron)} = aluminium ${formatKg(al)}. The blocks go into the furnace whole; the iron comes out there.`,
                  `तौला एल्युमिनियम ${formatKg(alWeighed)} − स्लीव का लोहा ${formatKg(sleeveIron)} = एल्युमिनियम ${formatKg(al)}। ब्लॉक पूरे भट्टी में जाते हैं; लोहा वहीं निकलता है।`,
                )}
              </p>
            </div>
          )}

          {documents && documents.length > 0 && (
            <div className="mt-4 text-xs">
              <p className="mb-1 font-semibold text-[#334155]">
                {t(
                  `Documents received with the bill (${documents.filter((d) => d.received).length} of ${documents.length})`,
                  `बिल के साथ मिले कागज़ (${documents.length} में से ${documents.filter((d) => d.received).length})`,
                )}
              </p>
              <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 sm:grid-cols-3">
                {documents.map((d) => (
                  <p key={d.name} className={d.received ? 'text-[#065f46]' : 'text-[#9f1239]'}>
                    <span className="inline-block w-4 font-bold">{d.received ? '✓' : '✗'}</span>
                    {d.name}
                  </p>
                ))}
              </div>
            </div>
          )}

          <details className="mt-4 text-xs text-[#475569]" open>
            <summary className="cursor-pointer font-semibold text-[#334155]">
              {t(`Weighments (${ws.length})`, `वज़न (${ws.length})`)}
            </summary>
            <div className="mt-1 columns-2 gap-6">
              {ws.map((w) => (
                <p key={w.key} className="break-inside-avoid tabular-nums">
                  {formatTime(w.createdAt)} · {typeOf(w.materialTypeId)?.name ?? ''} · {formatKg(w.kg)} · {userName(w.createdBy)}
                </p>
              ))}
            </div>
          </details>

          <div className="mt-6 grid grid-cols-2 gap-6 text-sm text-[#475569]">
            <div className="border-t border-[#cbd5e1] pt-2">
              <b className="block text-[15px] text-[#0f172a]">{userName(lot.finishedBy ?? lot.openedBy)}</b>
              {t('Inward QC', 'इनवर्ड क्यूसी')}
              {lot.finishedAt ? ` · ${t('finished at', 'पूरा')} ${formatTime(lot.finishedAt)}` : ''}
              {lotsFinishedThatDay != null && lotsFinishedThatDay > 0 && (
                <>
                  <br />
                  {t(`Lots finished that day: ${lotsFinishedThatDay}`, `उस दिन पूरे लॉट: ${lotsFinishedThatDay}`)}
                </>
              )}
            </div>
            <div className="border-t border-[#cbd5e1] pt-2">
              <b className="block text-[15px] text-[#0f172a]">{lot.checkedBy ? userName(lot.checkedBy) : t('Plant Manager', 'प्लांट मैनेजर')}</b>
              {t('Checked by', 'जाँचकर्ता')}
              {lot.checkedAt ? ` · ${formatDate(lot.checkedAt)}` : ''}
              <br />
              {lot.checkedAt && (
                <span className="mt-1 inline-block -rotate-6 rounded-lg border-[3px] border-[#059669] px-3 py-1 font-extrabold text-[#059669]">
                  {t('CHECKED', 'जाँचा गया')}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="rm-print-actions flex flex-wrap items-center justify-between gap-3 border-t border-[#e2e8f0] bg-[#f8fafc] px-7 py-3">
          <span className="text-sm text-[#64748b]">{t('Prints on one A4 page.', 'एक A4 पेज पर प्रिंट होता है।')}</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-[#cbd5e1] bg-white px-4 text-sm font-semibold text-[#0f172a]">
              {t('Close', 'बंद करें')}
            </button>
            <button type="button" onClick={() => window.print()} className="min-h-11 rounded-xl bg-[#0284c7] px-5 text-sm font-semibold text-white">
              {t('Print', 'प्रिंट करें')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
