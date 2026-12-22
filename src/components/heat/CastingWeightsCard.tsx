import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { BilingualText } from '../ui/BilingualText'
import { totalsOf, type CastingKind, type CastingWeighment } from '../../lib/castingService'

const LAST_TARE_KEY = 'furnace:last_trolley_tare'
const fmt = (n: number) => Math.round(n).toLocaleString('en-IN')

interface CastingWeightsCardProps {
  rows: CastingWeighment[]
  /** Supervisor while the heat is open. */
  canEdit: boolean
  onAdd: (kind: CastingKind, grossKg: number, tareKg: number) => Promise<void>
  onRemove: (row: CastingWeighment) => Promise<void>
}

// Casting weights (owner decision, Dec 2026): each conveyor batch is weighed on the small scale
// before it goes onto the packing floor. Gross and the empty trolley(s) are both entered every
// time (trolleys vary, ~150-200 kg each); net = gross - empty. Totals pre-fill the output.
export function CastingWeightsCard({ rows, canEdit, onAdd, onRemove }: CastingWeightsCardProps) {
  const { t } = useLanguage()
  const [kind, setKind] = useState<CastingKind>('ingot')
  const [gross, setGross] = useState('')
  const [tare, setTare] = useState(() => localStorage.getItem(LAST_TARE_KEY) ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const totals = totalsOf(rows)

  const g = Number(gross)
  const tr = Number(tare)
  const filled = gross.trim() !== '' && tare.trim() !== ''
  const valid = filled && g > 0 && tr >= 0 && g > tr
  const tareOdd = tare.trim() !== '' && (tr < 100 || tr > 450)

  async function add() {
    if (!valid || busy) return
    setBusy(true)
    try {
      await onAdd(kind, g, tr)
      localStorage.setItem(LAST_TARE_KEY, tare)
      setGross('')
    } finally {
      setBusy(false)
    }
  }

  const inputClass =
    'min-h-14 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 text-right text-2xl font-bold tabular-nums text-slate-100'

  return (
    <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <BilingualText as="h3" en="Casting weights (small scale)" hi="कास्टिंग वज़न (छोटा कांटा)" className="text-lg font-bold" />
        <span className="text-sm text-slate-400">
          {totals.batches} {totals.batches === 1 ? t('batch', 'बैच') : t('batches', 'बैच')}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-slate-900/60 p-3">
          <p className="text-xs text-slate-400">{t('Ingots (net)', 'इंगट (नेट)')}</p>
          <p className="text-2xl font-extrabold tabular-nums text-emerald-300">{fmt(totals.ingot)} kg</p>
        </div>
        <div className="rounded-xl bg-slate-900/60 p-3">
          <p className="text-xs text-slate-400">{t('Reject / SLO (net)', 'रिजेक्ट / SLO (नेट)')}</p>
          <p className="text-2xl font-extrabold tabular-nums text-slate-100">{fmt(totals.reject)} kg</p>
        </div>
      </div>

      {canEdit && (
        <div className="space-y-3 rounded-xl border border-slate-700 p-3">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('Batch type', 'बैच प्रकार')}>
            {(['ingot', 'reject'] as CastingKind[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`min-h-12 rounded-xl text-base font-bold ${
                  kind === k ? 'bg-emerald-500 text-on-accent' : 'border border-slate-600 text-slate-300'
                }`}
              >
                {k === 'ingot' ? t('Ingots', 'इंगट') : t('Reject / SLO', 'रिजेक्ट / SLO')}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-slate-300">{t('Gross kg', 'कुल किलो')}</span>
              <input
                inputMode="decimal"
                value={gross}
                onChange={(e) => setGross(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('Gross kg on the scale', 'कांटे पर कुल किलो')}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-slate-300">{t('Empty trolley kg', 'खाली ट्रॉली किलो')}</span>
              <input
                inputMode="decimal"
                value={tare}
                onChange={(e) => setTare(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('Empty trolley kg', 'खाली ट्रॉली किलो')}
                className={inputClass}
              />
            </label>
          </div>
          {filled && !valid && (
            <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-3 py-2 text-sm text-red-200">
              {t('Gross must be more than the empty trolley.', 'कुल वज़न खाली ट्रॉली से ज़्यादा होना चाहिए।')}
            </p>
          )}
          {tareOdd && (
            <p className="rounded-xl bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
              {t(
                'Check the empty trolley weight: usually 150–400 kg (1 or 2 trolleys).',
                'खाली ट्रॉली वज़न जाँचें: आमतौर पर 150–400 किलो (1 या 2 ट्रॉली)।',
              )}
            </p>
          )}
          <button
            type="button"
            disabled={!valid || busy}
            onClick={() => void add()}
            className="min-h-14 w-full rounded-xl bg-emerald-500 text-lg font-bold text-on-accent disabled:opacity-50"
          >
            {valid
              ? t(`Add batch · net ${fmt(g - tr)} kg`, `बैच जोड़ें · नेट ${fmt(g - tr)} किलो`)
              : t('Add batch', 'बैच जोड़ें')}
          </button>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="divide-y divide-slate-700 text-sm">
          {[...rows].reverse().map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 py-2">
              <span className="text-slate-300">
                {new Date(r.recorded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ·{' '}
                {r.kind === 'ingot' ? t('Ingots', 'इंगट') : t('Reject', 'रिजेक्ट')} · {fmt(r.gross_kg)} − {fmt(r.tare_kg)} ={' '}
                <b className="text-slate-100">{fmt(r.net_kg)} kg</b>
                {r._pending && <span className="ml-1 text-xs text-amber-300">({t('to upload', 'अपलोड बाकी')})</span>}
              </span>
              {canEdit && (
                <button
                  type="button"
                  onClick={async () => {
                    if (confirmRemove !== r.id) return setConfirmRemove(r.id)
                    setConfirmRemove(null)
                    await onRemove(r)
                  }}
                  className={`min-h-10 shrink-0 rounded-lg px-3 text-xs font-semibold ${
                    confirmRemove === r.id ? 'bg-red-500 text-white' : 'text-red-300'
                  }`}
                >
                  {confirmRemove === r.id ? t('Tap again to remove', 'हटाने के लिए फिर दबाएँ') : t('Remove', 'हटाएँ')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
