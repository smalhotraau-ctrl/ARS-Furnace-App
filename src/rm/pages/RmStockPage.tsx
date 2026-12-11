import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { ErrorBox, Notice, SmallButton, formatKg, inputClass } from '../components/rmUi'
import {
  buildStockRows,
  fetchOpeningStock,
  fetchReceived,
  loadMasters,
  saveOpeningStock,
  type OpeningLine,
  type StockRow,
} from '../lib/rmInwardService'
import { MATERIAL_GROUP_LABELS, materialGroupOf, type MaterialGroup, type MaterialType } from '../lib/rmMastersService'

const GROUPS: MaterialGroup[] = ['aluminium', 'consumable', 'not_aluminium']

// Plant Head / Owner: stock of every material = opening + received. Opening stock is entered
// here once (one figure per material, from purchase records). Issue to furnace and sales come
// in Round 2 and will be subtracted here.
export function RmStockPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [types, setTypes] = useState<MaterialType[]>([])
  const [opening, setOpening] = useState<OpeningLine[] | null>(null)
  const [rows, setRows] = useState<StockRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [m, o, r] = await Promise.all([loadMasters(), fetchOpeningStock(), fetchReceived()])
      setTypes(m.materialTypes)
      setOpening(o)
      setRows(buildStockRows(m.materialTypes, o, r))
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const openingTypes = useMemo(() => types.filter((m) => m.active && !m.clubbedInto), [types])

  if (!user) return null

  const draftLines = openingTypes
    .map((m) => ({ materialTypeId: m.id, kg: Number(draft[m.id] ?? '') }))
    .filter((l) => l.kg > 0)
  const draftBad = openingTypes.some((m) => (draft[m.id] ?? '').trim() !== '' && !(Number(draft[m.id]) >= 0))
  const draftTotal = draftLines.reduce((a, l) => a + l.kg, 0)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await saveOpeningStock(draftLines)
      setNotice(t('Opening stock saved.', 'शुरुआती स्टॉक सेव हो गया।'))
      setConfirming(false)
      await load()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const totalNow = rows.reduce((a, r) => a + r.now, 0)

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Stock now', 'अभी का स्टॉक')}</h1>
        <p className="text-sm text-slate-400">
          {t(
            `In stock = opening + received. Total in stock: ${formatKg(totalNow)}. Issue to furnace and sales are added in the next round.`,
            `स्टॉक = शुरुआती + आया हुआ। कुल स्टॉक: ${formatKg(totalNow)}। भट्टी को देना और बिक्री अगले चरण में जुड़ेंगे।`,
          )}
        </p>
      </header>

      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && !error && <Notice>{notice}</Notice>}

      {opening && opening.length === 0 && (
        <section className="space-y-4 rounded-2xl border border-sky-500/40 bg-sky-950/30 p-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t('Enter opening stock', 'शुरुआती स्टॉक डालें')}</h2>
            <p className="text-sm text-slate-300">
              {t(
                'One figure per material, from your purchase records, as on the day you start. Leave a material empty if there is none. This is saved once.',
                'हर माल का एक आँकड़ा, खरीद रिकॉर्ड से, शुरू करने के दिन का। जो माल नहीं है उसे खाली छोड़ें। यह एक ही बार सेव होता है।',
              )}
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            {GROUPS.map((g) => (
              <div key={g} className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-200">{t(MATERIAL_GROUP_LABELS[g].en, MATERIAL_GROUP_LABELS[g].hi)}</h3>
                {openingTypes
                  .filter((m) => materialGroupOf(m) === g)
                  .map((m) => (
                    <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-2">
                      <label htmlFor={`open-${m.id}`} className="text-sm text-slate-200">
                        {m.name}
                      </label>
                      <input
                        id={`open-${m.id}`}
                        inputMode="decimal"
                        placeholder="kg"
                        className={inputClass}
                        value={draft[m.id] ?? ''}
                        disabled={confirming}
                        onChange={(e) => setDraft((d) => ({ ...d, [m.id]: e.target.value }))}
                      />
                    </div>
                  ))}
              </div>
            ))}
          </div>
          {draftBad && <ErrorBox>{t('Every kg must be a number.', 'हर किलो एक संख्या हो।')}</ErrorBox>}
          {!confirming ? (
            <SmallButton primary disabled={draftLines.length === 0 || draftBad} onClick={() => setConfirming(true)}>
              {t('Save opening stock', 'शुरुआती स्टॉक सेव करें')}
            </SmallButton>
          ) : (
            <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-950/40 p-3">
              <p className="text-sm text-amber-200">
                {t(
                  `${draftLines.length} materials, ${formatKg(draftTotal)} in total. Check the figures: opening stock is saved only once.`,
                  `${draftLines.length} माल, कुल ${formatKg(draftTotal)}। आँकड़े जाँच लें: शुरुआती स्टॉक एक ही बार सेव होता है।`,
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <SmallButton primary disabled={busy} onClick={() => void save()}>
                  {t('Yes, save', 'हाँ, सेव करें')}
                </SmallButton>
                <SmallButton disabled={busy} onClick={() => setConfirming(false)}>
                  {t('Go back and edit', 'वापस जाकर बदलें')}
                </SmallButton>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-700">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-400">
              <th className="px-4 py-3 font-semibold">{t('Material', 'माल')}</th>
              <th className="px-4 py-3 text-right font-semibold">{t('Opening', 'शुरुआती')}</th>
              <th className="px-4 py-3 text-right font-semibold">{t('Received', 'आया')}</th>
              <th className="px-4 py-3 text-right font-semibold">{t('In stock', 'स्टॉक में')}</th>
            </tr>
          </thead>
          <tbody>
            {GROUPS.map((g) => {
              const list = rows.filter((r) => materialGroupOf(r.type) === g)
              if (list.length === 0) return null
              const sub = list.reduce((a, r) => a + r.now, 0)
              return [
                <tr key={`${g}-h`} className="bg-sky-950/60">
                  <td colSpan={3} className="px-4 py-2 text-xs font-bold text-sky-200">
                    {t(MATERIAL_GROUP_LABELS[g].en, MATERIAL_GROUP_LABELS[g].hi)}
                  </td>
                  <td className="px-4 py-2 text-right text-xs font-bold tabular-nums text-sky-200">{formatKg(sub)}</td>
                </tr>,
                ...list.map((r) => (
                  <tr key={r.type.id} className="border-t border-slate-700/70">
                    <td className="px-4 py-2 text-slate-100">
                      {r.type.name}
                      {r.type.approval === 'pending' && <span className="ml-2 text-xs text-amber-300">{t('(new)', '(नया)')}</span>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{r.opening ? formatKg(r.opening) : '—'}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{r.received ? `+ ${formatKg(r.received)}` : '—'}</td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums text-slate-100">{formatKg(r.now)}</td>
                  </tr>
                )),
              ]
            })}
          </tbody>
        </table>
      </div>
    </main>
  )
}
