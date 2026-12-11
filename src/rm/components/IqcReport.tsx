import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../../context/LanguageContext'
import type { InwardEntry, IqcLot } from '../lib/rmInwardService'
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
  billingName: string
  types: MaterialType[]
  sorterName: string
  checkerName: string | null
  lotsSortedThatDay: number | null
  onClose: () => void
}

// The printed IQC report, stapled to the purchase bill. Always printed light, like paper,
// whatever the screen theme. Designed to feel like a finished job: lot number, a big
// "aluminium recovered" ring, the sorter's name and the Plant Head's CHECKED stamp.
export function IqcReport({ lot, entry, partyName, billingName, types, sorterName, checkerName, lotsSortedThatDay, onClose }: Props) {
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
  let ai = 0
  let oi = 0
  const rows = [...lot.lines]
    .sort((a, b) => Number(isAl(b.materialTypeId)) - Number(isAl(a.materialTypeId)) || b.kg - a.kg)
    .map((l) => ({
      ...l,
      name: typeOf(l.materialTypeId)?.name ?? t('Material', 'माल'),
      group: typeOf(l.materialTypeId) ? materialGroupOf(typeOf(l.materialTypeId)!) : 'aluminium',
      colour: isAl(l.materialTypeId) ? AL_COLOURS[ai++ % AL_COLOURS.length] : OTHER_COLOURS[oi++ % OTHER_COLOURS.length],
    }))
  const total = rows.reduce((a, r) => a + r.kg, 0)
  const al = rows.filter((r) => r.group === 'aluminium').reduce((a, r) => a + r.kg, 0)
  const diff = total - entry.billKg
  const share = entry.billKg > 0 ? Math.min(al / entry.billKg, 1) : 0
  const C = 2 * Math.PI * 50

  return createPortal(
    <div
      className="rm-print-root fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 px-3 py-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-label={t('IQC report', 'आईक्यूसी रिपोर्ट')} className="rm-paper w-full max-w-[794px] overflow-hidden rounded-md bg-white text-[#0f172a] shadow-2xl">
        <div className="flex flex-wrap justify-between gap-4 bg-[linear-gradient(120deg,#075985,#0284c7_60%,#38bdf8)] px-7 py-5 text-white">
          <div>
            <h2 className="text-2xl font-bold leading-tight">{t('Inward Quality Check Report', 'आवक गुणवत्ता जांच रिपोर्ट')}</h2>
            <p className="text-sm opacity-90">{t('ARS · Raw Material · attach with the purchase bill', 'एआरएस · कच्चा माल · खरीद बिल के साथ लगाएँ')}</p>
          </div>
          <div className="text-right">
            <span className="text-sm">{t('IQC lot', 'आईक्यूसी लॉट')}</span>
            <b className="block text-3xl font-extrabold tracking-wide">
              {t('No.', 'नं.')} {lot.lotNo ?? '—'}
            </b>
          </div>
        </div>

        <div className="px-7 py-5">
          <div className="mb-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              [t('Party', 'पार्टी'), partyName],
              [t('Bill number', 'बिल नंबर'), entry.billNo],
              [t('Vehicle', 'गाड़ी'), entry.vehicleNo ?? '—'],
              [t('Billed as', 'बिल में'), billingName],
              [t('Date', 'तारीख'), formatDate(lot.sortedAt)],
              [t('Kg on bill', 'बिल पर किलो'), formatKg(entry.billKg)],
              [t('Kg sorted', 'छँटा किलो'), formatKg(total)],
              [t('Difference', 'अंतर'), `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatKg(Math.abs(diff))}`],
            ].map(([k, v]) => (
              <div key={k}>
                <span className="block text-[#64748b]">{k}</span>
                <b className="text-[15px]">{v}</b>
              </div>
            ))}
          </div>

          <div className="mb-5 grid items-center gap-5 rounded-2xl border border-[#bae6fd] bg-[#f0f9ff] p-4 sm:grid-cols-[auto_minmax(0,1fr)]">
            <svg viewBox="0 0 120 120" className="h-[120px] w-[120px]" role="img" aria-label={pct(al, entry.billKg)}>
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
                {pct(al, entry.billKg)}
              </text>
            </svg>
            <div>
              <h3 className="text-xl font-bold">
                {t(`${formatKg(al)} of aluminium recovered`, `${formatKg(al)} एल्युमिनियम निकला`)}
              </h3>
              <p className="text-sm text-[#334155]">
                {t(
                  `${pct(al, entry.billKg)} of the billed weight. Lot ${lot.lotNo ?? ''} is sorted and in stock.`,
                  `बिल के वज़न का ${pct(al, entry.billKg)}। लॉट ${lot.lotNo ?? ''} छँट गया और स्टॉक में है।`,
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
                  </td>
                  <td className="border-b border-[#e2e8f0] py-2">{t(MATERIAL_GROUP_LABELS[r.group].en, MATERIAL_GROUP_LABELS[r.group].hi)}</td>
                  <td className="border-b border-[#e2e8f0] py-2 text-right tabular-nums">{formatKg(r.kg)}</td>
                  <td className="border-b border-[#e2e8f0] py-2 text-right tabular-nums">{pct(r.kg, entry.billKg)}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="py-2">{t('Total sorted', 'कुल छँटा')}</td>
                <td />
                <td className="py-2 text-right tabular-nums">{formatKg(total)}</td>
                <td className="py-2 text-right tabular-nums">{pct(total, entry.billKg)}</td>
              </tr>
            </tbody>
          </table>

          <div className="mt-6 grid grid-cols-2 gap-6 text-sm text-[#475569]">
            <div className="border-t border-[#cbd5e1] pt-2">
              <b className="block text-[15px] text-[#0f172a]">{sorterName}</b>
              {t('IQC Supervisor', 'आईक्यूसी सुपरवाइज़र')} · {t('sorted at', 'छँटाई')} {formatTime(lot.sortedAt)}
              {lotsSortedThatDay != null && lotsSortedThatDay > 0 && (
                <>
                  <br />
                  {t(`Lots sorted that day: ${lotsSortedThatDay}`, `उस दिन छँटे लॉट: ${lotsSortedThatDay}`)}
                </>
              )}
            </div>
            <div className="border-t border-[#cbd5e1] pt-2">
              <b className="block text-[15px] text-[#0f172a]">{checkerName ?? t('Plant Head', 'प्लांट प्रमुख')}</b>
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
