import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { BLOCK_TYPES, liveWeighments, lotBlocks, setSleeveWeights, type BlockKey, type IqcLot } from '../lib/rmInwardService'
import { ErrorBox, SmallButton, formatKg } from './rmUi'

// Owner only (migration 56): the weight of one iron sleeve, for each block type counted in the lot.
// Stock is not changed (blocks go into the furnace whole); this only corrects the aluminium
// content used for recovery % and real cost on the IQC report.
export function SleeveWeightForm({ lot, blocksKg, onSaved }: { lot: IqcLot; blocksKg: number; onSaved: () => void }) {
  const { t } = useLanguage()
  const rows = lotBlocks(lot)
  const [kg, setKg] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, r.kgPerSleeve == null ? '' : String(r.kgPerSleeve)])),
  )
  const [all, setAll] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sleevesOf = (k: BlockKey) => rows.find((r) => r.key === k)?.sleeves ?? 0
  const filled = rows.every((r) => kg[r.key] !== undefined && kg[r.key].trim() !== '' && Number(kg[r.key]) >= 0)
  const iron = rows.reduce((a, r) => a + (Number(kg[r.key]) >= 0 ? sleevesOf(r.key) * Number(kg[r.key] || 0) : 0), 0)
  const label = (k: BlockKey) => {
    const b = BLOCK_TYPES.find((x) => x.key === k)!
    return t(b.en, b.hi)
  }

  async function save() {
    if (!filled) return setError(t('Enter the kg of one sleeve for every block type.', 'हर ब्लॉक प्रकार के लिए एक स्लीव का किलो डालें।'))
    if (!lot.id) return setError(t('This lot has not reached the server yet.', 'यह लॉट अभी सर्वर तक नहीं पहुँचा।'))
    setBusy(true)
    setError(null)
    try {
      await setSleeveWeights(lot.id, Object.fromEntries(rows.map((r) => [r.key, Number(kg[r.key])])))
      onSaved()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-full space-y-3 rounded-xl border border-amber-500/50 bg-amber-950/30 p-3">
      <p className="text-sm font-semibold text-slate-100">{t('Engine blocks: weight of one iron sleeve', 'इंजन ब्लॉक: एक लोहे की स्लीव का वज़न')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-400">
              <th className="py-1 font-semibold">{t('Block type', 'ब्लॉक प्रकार')}</th>
              <th className="py-1 text-right font-semibold">{t('Blocks', 'ब्लॉक')}</th>
              <th className="py-1 text-right font-semibold">{t('Sleeves', 'स्लीव')}</th>
              <th className="py-1 text-right font-semibold">{t('Kg per sleeve', 'प्रति स्लीव किलो')}</th>
              <th className="py-1 text-right font-semibold">{t('Iron kg', 'लोहा किलो')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-slate-700/60">
                <td className="py-1 text-slate-100">{label(r.key)}</td>
                <td className="py-1 text-right tabular-nums text-slate-200">{r.blocks}</td>
                <td className="py-1 text-right tabular-nums text-slate-200">{r.sleeves}</td>
                <td className="py-1 text-right">
                  <input
                    aria-label={t(`Kg per sleeve: ${label(r.key)}`, `प्रति स्लीव किलो: ${label(r.key)}`)}
                    inputMode="decimal"
                    className="h-10 w-20 rounded-lg border border-slate-600 bg-slate-900 px-2 text-right text-slate-100"
                    value={kg[r.key] ?? ''}
                    onChange={(e) => setKg((k) => ({ ...k, [r.key]: e.target.value }))}
                  />
                </td>
                <td className="py-1 text-right tabular-nums text-slate-200">
                  {kg[r.key]?.trim() ? formatKg(r.sleeves * Number(kg[r.key] || 0)) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
        <label htmlFor={`all-${lot.key}`}>{t('Same for all types:', 'सभी प्रकार के लिए एक:')}</label>
        <input
          id={`all-${lot.key}`}
          inputMode="decimal"
          className="h-10 w-20 rounded-lg border border-slate-600 bg-slate-900 px-2 text-right text-slate-100"
          value={all}
          onChange={(e) => setAll(e.target.value)}
        />
        <span>kg</span>
        <SmallButton disabled={all.trim() === ''} onClick={() => setKg(Object.fromEntries(rows.map((r) => [r.key, all])))}>
          {t('Apply', 'लगाएँ')}
        </SmallButton>
      </div>
      {filled && (
        <p className="text-sm text-slate-200">
          {t(
            `Blocks weighed ${formatKg(blocksKg)} − iron in sleeves ${formatKg(iron)} = aluminium ${formatKg(Math.max(blocksKg - iron, 0))}. Stock stays ${formatKg(blocksKg)}: the iron comes out in the furnace.`,
            `ब्लॉक तौले ${formatKg(blocksKg)} − स्लीव का लोहा ${formatKg(iron)} = एल्युमिनियम ${formatKg(Math.max(blocksKg - iron, 0))}। स्टॉक ${formatKg(blocksKg)} ही रहेगा: लोहा भट्टी में निकलता है।`,
          )}
        </p>
      )}
      {filled && iron > blocksKg && (
        <ErrorBox>{t('The iron works out more than the weighed blocks. Check the sleeve weight.', 'लोहा तौले गए ब्लॉक से ज़्यादा आ रहा है। स्लीव का वज़न जाँचें।')}</ErrorBox>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}
      <SmallButton primary disabled={busy || !filled} onClick={() => void save()}>
        {t('Save sleeve weight', 'स्लीव का वज़न सेव करें')}
      </SmallButton>
    </div>
  )
}

/** Kg of the engine-blocks material in a lot. */
export function lotBlocksKg(lot: IqcLot): number {
  return liveWeighments(lot)
    .filter((w) => w.blockCounts)
    .reduce((a, w) => a + w.kg, 0)
}
