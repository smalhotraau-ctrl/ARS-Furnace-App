import { lotRef, grnPrefix } from '../lib/rmInwardService'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { BigButton, Card, Chip, ErrorBox, Field, Notice, SmallButton, dayIst, formatDate, formatKg, formatTime, inputClass, todayIst } from '../components/rmUi'
import {
  BLOCK_TYPES,
  addWeighment,
  lotBlocks,
  type BlockCounts,
  type BlockKey,
  cancelWeighment,
  fetchRmData,
  finishLot,
  isLotFinished,
  liveWeighments,
  loadMasters,
  lotBilledKg,
  openLot,
  sortableTypes,
  takeDroppedLots,
  takeRemovedNotices,
  unsortedLines,
  type InwardEntry,
  type InwardLine,
  type IqcLot,
  type RmServerData,
} from '../lib/rmInwardService'
import { addMaterialTypeFromIqc, materialGroupOf, type MaterialType } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'

type View = { kind: 'home' } | { kind: 'choose'; entryId: string } | { kind: 'lot'; lotKey: string }

// Step 2 — IQC Supervisor. Bills waiting for sorting; each is sorted all together or line by
// line. A lot is weighed in as many weighments as needed (saved one by one, can be continued
// later) and closed with "Finish Inward QC", which sends it to Plant Head.
export function RmIqcPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [masters, setMasters] = useState<CachedMasters | null>(null)
  const [data, setData] = useState<RmServerData>({ entries: [], lots: [] })
  const [view, setView] = useState<View>({ kind: 'home' })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [typeId, setTypeId] = useState('')
  const [kg, setKg] = useState('')
  const [blocks, setBlocks] = useState<BlockCounts>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newGroup, setNewGroup] = useState<'aluminium' | 'not_aluminium'>('aluminium')
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([loadMasters(), fetchRmData(30)])
      setMasters(m)
      setData(d)
      const removed = takeRemovedNotices().length > 0
      setError(
        removed
          ? t(
              'The Admin removed an Inward QC lot that still had unsent entries on this phone. Those entries were dropped.',
              'एडमिन ने एक इनवर्ड क्यूसी लॉट हटा दिया जिसकी कुछ एंट्री इस फ़ोन पर अपलोड बाकी थीं। वे एंट्री हटा दी गईं।',
            )
          : takeDroppedLots().length > 0
          ? t(
              'Another Inward QC had already started sorting a bill line you also opened. Their lot was kept; your weighments on it were not saved.',
              'एक बिल लाइन की छँटाई दूसरे प्रोडक्शन सुपरवाइज़र ने पहले शुरू कर दी थी। उनका लॉट रखा गया; उस पर आपके वज़न सेव नहीं हुए।',
            )
          : null,
      )
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [t])

  useEffect(() => {
    void load()
    const onOnline = () => void load()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [load])

  const types = useMemo(() => sortableTypes(masters?.materialTypes ?? []), [masters])
  const aluminium = types.filter((m) => materialGroupOf(m) === 'aluminium')
  const notAluminium = types.filter((m) => materialGroupOf(m) === 'not_aluminium')

  if (!user) return null

  const entryOf = (id: string) => data.entries.find((e) => e.id === id)
  const partyName = (id: string) => masters?.parties.find((p) => p.id === id)?.name ?? t('Party', 'पार्टी')
  const billedName = (code: string) => masters?.billingTypes.find((b) => b.code === code)?.name ?? code
  const typeName = (id: string) => masters?.materialTypes.find((m) => m.id === id)?.name ?? ''
  const linesText = (ls: InwardLine[]) => ls.map((l) => `${billedName(l.billingTypeCode)} ${formatKg(l.kg)}`).join(' + ')
  const lotLines = (lot: IqcLot) => entryOf(lot.inwardEntryId)?.lines.filter((l) => lot.lineIds.includes(l.id)) ?? []
  const weighed = (lot: IqcLot) => liveWeighments(lot).reduce((a, w) => a + w.kg, 0)
  const lotTitle = (lot: IqcLot) => (lotRef(lot) || t('New lot', 'नया लॉट'))

  const waiting = data.entries
    .filter((e) => !e.pending && unsortedLines(e, data.lots).length > 0)
    .sort((a, b) => a.enteredAt.localeCompare(b.enteredAt))
  const open = data.lots.filter((l) => !isLotFinished(l))
  // Bills are listed oldest first (sort in the order trucks came in), under a heading per day.
  const dayLabel = (iso: string) => {
    const d = dayIst(iso)
    const yesterday = dayIst(new Date(Date.now() - 86400000).toISOString())
    const n = waiting.filter((e) => dayIst(e.enteredAt) === d).length
    const name = d === todayIst() ? t('Today', 'आज') : d === yesterday ? t('Yesterday', 'कल') : formatDate(iso)
    return d === todayIst() || d === yesterday ? `${name} · ${formatDate(iso)} (${n})` : `${name} (${n})`
  }
  const today = todayIst()
  const finishedToday = data.lots.filter((l) => l.finishPending || (l.finishedAt && dayIst(l.finishedAt) === today))

  function goLot(lotKey: string) {
    setView({ kind: 'lot', lotKey })
    setTypeId(aluminium[0]?.id ?? '')
    setKg('')
    setFormError(null)
    setNotice(null)
    setNewOpen(false)
    setConfirmFinish(false)
  }

  function startLot(entry: InwardEntry, lines: InwardLine[]) {
    const key = openLot(
      user!.id,
      entry.id,
      lines.map((l) => l.id),
    )
    goLot(key)
    void load()
  }

  function pickEntry(e: InwardEntry) {
    const un = unsortedLines(e, data.lots)
    setNotice(null)
    if (un.length === 1) startLot(e, un)
    else setView({ kind: 'choose', entryId: e.id })
  }

  async function addNewType() {
    const name = newName.trim()
    if (!name) return setFormError(t('Type the name of the new material.', 'नए माल का नाम लिखें।'))
    if (!navigator.onLine) return setFormError(t('A new material type needs internet. Try again when online.', 'नया माल जोड़ने के लिए इंटरनेट चाहिए।'))
    setBusy(true)
    setFormError(null)
    try {
      const id = await addMaterialTypeFromIqc(name, newGroup)
      setMasters(await loadMasters())
      setTypeId(id)
      setNewOpen(false)
      setNewName('')
    } catch (err) {
      setFormError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  function saveWeighment(lot: IqcLot) {
    const n = Number(kg)
    if (!typeId) return setFormError(t('Choose the material.', 'माल चुनें।'))
    if (!(n > 0)) return setFormError(t('Enter the kg from the scale.', 'काँटे का किलो डालें।'))
    const isBlocks = masters?.materialTypes.find((m) => m.id === typeId)?.ironSleeves === true
    const counted = Object.fromEntries(Object.entries(blocks).filter(([, v]) => (v ?? 0) > 0)) as BlockCounts
    if (isBlocks && Object.keys(counted).length === 0)
      return setFormError(t('Count the blocks in this weighment.', 'इस वज़न में ब्लॉक गिनें।'))
    addWeighment(user!.id, lot.key, typeId, n, isBlocks ? counted : undefined)
    setKg('')
    setBlocks({})
    setFormError(null)
    setNotice(t(`Saved: ${typeName(typeId)} ${formatKg(n)}.`, `सेव हुआ: ${typeName(typeId)} ${formatKg(n)}।`))
    void load()
  }

  const typeOptions = (list: MaterialType[]) =>
    list.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
        {m.approval === 'pending' ? ` (${t('new', 'नया')})` : ''}
      </option>
    ))

  // ----------------------------------------------------------------- choose
  if (view.kind === 'choose') {
    const e = entryOf(view.entryId)
    const un = e ? unsortedLines(e, data.lots) : []
    return (
      <main className={floorWorkerPageClass(user.role)}>
        <div className="mx-auto max-w-md space-y-5">
          {e && (
            <>
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {grnPrefix(e)}{partyName(e.partyId)} · {t('Bill', 'बिल')} {e.billNo} · {formatDate(e.enteredAt)} {formatTime(e.enteredAt)}
                </h2>
                <p className="text-sm text-slate-400">{t('How will this bill be sorted?', 'यह बिल कैसे छाँटा जाएगा?')}</p>
              </div>
              <BigButton onClick={() => startLot(e, un)} sub={linesText(un)}>
                {t('Sort all together (one report)', 'सब एक साथ छाँटें (एक रिपोर्ट)')}
              </BigButton>
              <section className="space-y-2">
                <h3 className="text-base font-semibold text-slate-100">{t('Or sort line by line', 'या लाइन-दर-लाइन छाँटें')}</h3>
                <p className="text-xs text-slate-400">{t('Each line gets its own lot and report.', 'हर लाइन का अपना लॉट और रिपोर्ट।')}</p>
                {un.map((l) => (
                  <Card key={l.id} className="flex items-center justify-between gap-3">
                    <p className="text-sm text-slate-100">
                      {billedName(l.billingTypeCode)} · {formatKg(l.kg)}
                    </p>
                    <SmallButton onClick={() => startLot(e, [l])}>{t('Sort this line', 'यह लाइन छाँटें')}</SmallButton>
                  </Card>
                ))}
              </section>
            </>
          )}
          <div className="text-center">
            <SmallButton onClick={() => setView({ kind: 'home' })}>{t('Back', 'वापस')}</SmallButton>
          </div>
        </div>
      </main>
    )
  }

  // ----------------------------------------------------------------- lot
  if (view.kind === 'lot') {
    const lot = data.lots.find((l) => l.key === view.lotKey)
    const e = lot ? entryOf(lot.inwardEntryId) : undefined
    if (!lot || !e) {
      return (
        <main className={floorWorkerPageClass(user.role)}>
          <div className="mx-auto max-w-md space-y-5">
            <p className="text-sm text-slate-400">
              {t('This lot is not available. It may have been removed by the Admin.', 'यह लॉट उपलब्ध नहीं है। हो सकता है एडमिन ने इसे हटा दिया हो।')}
            </p>
            <SmallButton onClick={() => setView({ kind: 'home' })}>{t('Back', 'वापस')}</SmallButton>
          </div>
        </main>
      )
    }
    const finished = isLotFinished(lot)
    const billed = lotBilledKg(lot, e)
    const total = weighed(lot)
    const diff = total - billed
    const perType = new Map<string, { kg: number; n: number }>()
    for (const w of liveWeighments(lot)) {
      const s = perType.get(w.materialTypeId) ?? { kg: 0, n: 0 }
      perType.set(w.materialTypeId, { kg: s.kg + w.kg, n: s.n + 1 })
    }
    const canCancel = (createdBy: string) => createdBy === user.id || user.role === 'plant_head' || user.role === 'admin_owner'

    return (
      <main className={floorWorkerPageClass(user.role)}>
        <div className="mx-auto max-w-md space-y-5">
          {error && <ErrorBox>{error}</ErrorBox>}
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              {lotTitle(lot)} · {partyName(e.partyId)}
            </h2>
            <p className="text-sm text-slate-400">
              {t('Bill', 'बिल')} {e.billNo} · {formatDate(e.enteredAt)}{e.vehicleNo ? ` · ${e.vehicleNo}` : ''} · {linesText(lotLines(lot))}
            </p>
          </div>

          {notice && <Notice>{notice}</Notice>}

          {!finished && (
            <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/40 p-3">
              <p className="text-sm font-semibold text-slate-200">{t('Add a weighment', 'वज़न जोड़ें')}</p>
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
                <select aria-label={t('Material', 'माल')} className={inputClass} value={typeId} onChange={(ev) => setTypeId(ev.target.value)}>
                  <optgroup label={t('Aluminium', 'एल्युमिनियम')}>{typeOptions(aluminium)}</optgroup>
                  <optgroup label={t('Not aluminium', 'एल्युमिनियम नहीं')}>{typeOptions(notAluminium)}</optgroup>
                </select>
                <input
                  aria-label={t('Kg from the scale', 'काँटे का किलो')}
                  inputMode="decimal"
                  placeholder="kg"
                  className={inputClass}
                  value={kg}
                  onChange={(ev) => setKg(ev.target.value)}
                />
              </div>
              {masters?.materialTypes.find((m) => m.id === typeId)?.ironSleeves && (
                <div className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-950/30 p-3">
                  <p className="text-sm font-semibold text-slate-100">{t('How many blocks in this weighment?', 'इस वज़न में कितने ब्लॉक?')}</p>
                  {BLOCK_TYPES.map((b) => (
                    <div key={b.key} className="flex items-center justify-between gap-2 border-t border-slate-700/60 py-1 first:border-t-0">
                      <span className="text-sm text-slate-200">{t(b.en, b.hi)}</span>
                      <span className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={t(`One less: ${b.en}`, `एक कम: ${b.hi}`)}
                          onClick={() => setBlocks((c) => ({ ...c, [b.key]: Math.max(0, (c[b.key] ?? 0) - 1) }))}
                          className="h-11 w-11 rounded-lg border border-slate-600 text-xl font-bold text-slate-100"
                        >
                          −
                        </button>
                        <input
                          aria-label={t(`Count: ${b.en}`, `गिनती: ${b.hi}`)}
                          inputMode="numeric"
                          className="h-11 w-14 rounded-lg border border-slate-600 bg-slate-900 text-center text-lg font-bold tabular-nums text-slate-100"
                          value={blocks[b.key] ?? 0}
                          onChange={(ev) => {
                            const v = Math.max(0, Math.floor(Number(ev.target.value) || 0))
                            setBlocks((c) => ({ ...c, [b.key as BlockKey]: v }))
                          }}
                        />
                        <button
                          type="button"
                          aria-label={t(`One more: ${b.en}`, `एक और: ${b.hi}`)}
                          onClick={() => setBlocks((c) => ({ ...c, [b.key]: (c[b.key] ?? 0) + 1 }))}
                          className="h-11 w-11 rounded-lg border border-slate-600 text-xl font-bold text-slate-100"
                        >
                          +
                        </button>
                      </span>
                    </div>
                  ))}
                  <p className="pt-1 text-xs text-slate-300">
                    {(() => {
                      const nb = BLOCK_TYPES.reduce((a, b) => a + (blocks[b.key] ?? 0), 0)
                      const ns = BLOCK_TYPES.reduce((a, b) => a + (blocks[b.key] ?? 0) * b.sleeves, 0)
                      return t(`${nb} blocks/kits · ${ns} iron sleeves. The Admin enters the sleeve weight later.`, `${nb} ब्लॉक/किट · ${ns} लोहे की स्लीव। स्लीव का वज़न बाद में एडमिन डालेंगे।`)
                    })()}
                  </p>
                </div>
              )}
              {formError && <ErrorBox>{formError}</ErrorBox>}
              <BigButton onClick={() => saveWeighment(lot)} sub={t('वज़न सेव करें', 'Save weighment')}>
                {t('Save weighment', 'वज़न सेव करें')}
              </BigButton>
              <SmallButton onClick={() => setNewOpen((v) => !v)}>{t('+ New material type', '+ नया माल प्रकार')}</SmallButton>
              {newOpen && (
                <div className="space-y-3 rounded-xl border border-sky-500/40 bg-sky-950/40 p-3">
                  <Field label={t('Name of the new material', 'नए माल का नाम')} htmlFor="iqc-new-name">
                    <input id="iqc-new-name" className={inputClass} value={newName} onChange={(ev) => setNewName(ev.target.value)} />
                  </Field>
                  <Field label={t('Group', 'समूह')} htmlFor="iqc-new-group">
                    <select
                      id="iqc-new-group"
                      className={inputClass}
                      value={newGroup}
                      onChange={(ev) => setNewGroup(ev.target.value === 'not_aluminium' ? 'not_aluminium' : 'aluminium')}
                    >
                      <option value="aluminium">{t('Aluminium', 'एल्युमिनियम')}</option>
                      <option value="not_aluminium">{t('Not aluminium', 'एल्युमिनियम नहीं')}</option>
                    </select>
                  </Field>
                  <p className="text-xs text-slate-300">{t('You can use it straight away. Plant Manager approves it.', 'आप इसे तुरंत इस्तेमाल कर सकते हैं। प्लांट मैनेजर इसे स्वीकृत करेंगे।')}</p>
                  <SmallButton primary disabled={busy} onClick={() => void addNewType()}>
                    {t('Add and use', 'जोड़ें और इस्तेमाल करें')}
                  </SmallButton>
                </div>
              )}
            </section>
          )}

          <Card className="space-y-1 text-sm">
            {[...perType].map(([id, s]) => (
              <div key={id} className="flex justify-between gap-3">
                <span className="text-slate-300">
                  {typeName(id)}
                  {s.n > 1 ? ` (${t(`${s.n} weighments`, `${s.n} बार तौला`)})` : ''}
                </span>
                <span className="tabular-nums text-slate-100">{formatKg(s.kg)}</span>
              </div>
            ))}
            {lotBlocks(lot).length > 0 && (
              <p className="text-xs text-amber-300">
                {lotBlocks(lot)
                  .map((b) => `${b.blocks} × ${t(BLOCK_TYPES.find((x) => x.key === b.key)!.en, BLOCK_TYPES.find((x) => x.key === b.key)!.hi)}`)
                  .join(' · ')}{' '}
                · {t(`${lotBlocks(lot).reduce((a, b) => a + b.sleeves, 0)} sleeves`, `${lotBlocks(lot).reduce((a, b) => a + b.sleeves, 0)} स्लीव`)}
              </p>
            )}
            <div className="mt-1 flex justify-between border-t border-slate-700 pt-1">
              <span className="text-slate-300">{t('Weighed so far', 'अब तक तौला')}</span>
              <b className="tabular-nums text-slate-100">{formatKg(total)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-300">{t('On bill', 'बिल पर')}</span>
              <span className="tabular-nums text-slate-200">{formatKg(billed)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-300">{t('Difference', 'अंतर')}</span>
              <span className="tabular-nums text-slate-200">
                {diff > 0 ? '+' : diff < 0 ? '−' : ''}
                {formatKg(Math.abs(diff))}
              </span>
            </div>
          </Card>

          <section className="space-y-2">
            <h3 className="text-base font-semibold text-slate-100">
              {t(`Weighments (${liveWeighments(lot).length})`, `वज़न (${liveWeighments(lot).length})`)}
            </h3>
            {lot.weighments.length === 0 && <p className="text-sm text-slate-400">{t('No weighments yet.', 'अभी कोई वज़न नहीं।')}</p>}
            {[...lot.weighments].reverse().map((w) => (
              <Card key={w.key} className="flex items-center justify-between gap-3">
                <div className={`text-sm ${w.cancelled ? 'text-slate-500 line-through' : 'text-slate-100'}`}>
                  {typeName(w.materialTypeId)} · <span className="tabular-nums">{formatKg(w.kg)}</span>
                  {w.blockCounts && (
                    <span className="block text-xs text-amber-300 no-underline">
                      {BLOCK_TYPES.filter((b) => (w.blockCounts?.[b.key] ?? 0) > 0)
                        .map((b) => `${w.blockCounts?.[b.key]} × ${t(b.en, b.hi)}`)
                        .join(' · ')}
                    </span>
                  )}
                  <span className="block text-xs text-slate-400 no-underline">
                    {formatTime(w.createdAt)}
                    {w.createdBy === user.id ? ` · ${t('you', 'आप')}` : ''}
                    {w.cancelled ? ` · ${t('cancelled', 'रद्द')}` : ''}
                  </span>
                </div>
                {w.pending && !w.cancelled && <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>}
                {!finished && !w.cancelled && canCancel(w.createdBy) && (
                  <button
                    type="button"
                    onClick={() => {
                      cancelWeighment(w.key)
                      setNotice(t('Weighment cancelled.', 'वज़न रद्द किया।'))
                      void load()
                    }}
                    className="min-h-10 shrink-0 rounded-lg border border-rose-500/50 px-3 text-sm font-semibold text-rose-300"
                  >
                    {t('Cancel', 'रद्द करें')}
                  </button>
                )}
              </Card>
            ))}
          </section>

          {!finished && liveWeighments(lot).length > 0 && !confirmFinish && (
            <BigButton onClick={() => setConfirmFinish(true)} sub={t('इनवर्ड क्यूसी पूरी करें', 'Finish Inward QC')}>
              {t('Finish Inward QC', 'इनवर्ड क्यूसी पूरी करें')}
            </BigButton>
          )}
          {!finished && confirmFinish && (
            <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-950/40 p-3">
              <p className="text-sm text-amber-200">
                {t(
                  `Finish ${lotTitle(lot)}? ${formatKg(total)} weighed. No more weighments can be added after this.`,
                  `${lotTitle(lot)} पूरा करें? ${formatKg(total)} तौला गया। इसके बाद और वज़न नहीं जुड़ेंगे।`,
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <SmallButton
                  primary
                  onClick={() => {
                    finishLot(lot.key)
                    setView({ kind: 'home' })
                    setNotice(t('Inward QC finished. Sent to Plant Manager for checking.', 'इनवर्ड क्यूसी पूरी। जाँच के लिए प्लांट मैनेजर को भेजी गई।'))
                    void load()
                  }}
                >
                  {t('Yes, finish', 'हाँ, पूरी करें')}
                </SmallButton>
                <SmallButton onClick={() => setConfirmFinish(false)}>{t('Not yet', 'अभी नहीं')}</SmallButton>
              </div>
            </div>
          )}
          {finished && <Notice>{t('This lot is finished and with Plant Manager.', 'यह लॉट पूरा है और प्लांट मैनेजर के पास है।')}</Notice>}

          <div className="text-center">
            <SmallButton
              onClick={() => {
                setView({ kind: 'home' })
                setNotice(null)
              }}
            >
              {t('Back to list', 'सूची पर वापस')}
            </SmallButton>
          </div>
        </div>
      </main>
    )
  }

  // ----------------------------------------------------------------- home
  return (
    <main className={floorWorkerPageClass(user.role)}>
      <div className="mx-auto max-w-md space-y-5">
        {error && <ErrorBox>{error}</ErrorBox>}
        {notice && <Notice>{notice}</Notice>}

        {open.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-100">{t(`In progress (${open.length})`, `चल रही (${open.length})`)}</h2>
            {open.map((lot) => {
              const e = entryOf(lot.inwardEntryId)
              return (
                <button
                  key={lot.key}
                  type="button"
                  onClick={() => goLot(lot.key)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-sky-500/50 bg-slate-800/60 px-4 py-3 text-left hover:border-sky-400"
                >
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold text-slate-100">
                      {lotTitle(lot)} · {e ? partyName(e.partyId) : ''}
                    </p>
                    <p className="text-slate-300">{linesText(lotLines(lot))}</p>
                    <p className="text-xs text-slate-400">
                      {t('Weighed so far', 'अब तक तौला')} {formatKg(weighed(lot))} · {liveWeighments(lot).length === 1 ? t('1 weighment', '1 बार') : t(`${liveWeighments(lot).length} weighments`, `${liveWeighments(lot).length} बार`)}
                    </p>
                  </div>
                  <Chip tone="info">{t('Continue', 'जारी रखें')}</Chip>
                </button>
              )
            })}
          </section>
        )}

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-slate-100">{t(`Waiting for Inward QC (${waiting.length})`, `इनवर्ड क्यूसी बाकी (${waiting.length})`)}</h2>
          {waiting.length === 0 && (
            <p className="text-sm text-slate-400">{t('Nothing waiting. New trucks appear here after Gate Entry.', 'कुछ बाकी नहीं। गेट एंट्री के बाद नई गाड़ियाँ यहाँ दिखेंगी।')}</p>
          )}
          {waiting.map((e, i) => (
            <div key={e.id} className="space-y-2">
            {(i === 0 || dayIst(waiting[i - 1].enteredAt) !== dayIst(e.enteredAt)) && (
              <h3 className="pt-2 text-sm font-semibold text-sky-300">{dayLabel(e.enteredAt)}</h3>
            )}
            <button
              type="button"
              onClick={() => pickEntry(e)}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-left hover:border-sky-500"
            >
              <div className="min-w-0 text-sm">
                <p className="text-base font-semibold text-slate-100">{partyName(e.partyId)}</p>
                <p className="text-slate-300">{linesText(unsortedLines(e, data.lots))}</p>
                <p className="text-xs text-slate-400">
                  <span className="font-semibold text-slate-200">{formatDate(e.enteredAt)}</span> {formatTime(e.enteredAt)}
                  {e.vehicleNo ? ` · ${e.vehicleNo}` : ''} · {grnPrefix(e)}{t('Bill', 'बिल')} {e.billNo}
                </p>
              </div>
              <Chip tone="wait">{t('Sort now', 'छाँटें')}</Chip>
            </button>
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-100">{t(`Finished today (${finishedToday.length})`, `आज पूरे (${finishedToday.length})`)}</h2>
          {finishedToday.map((lot) => {
            const e = entryOf(lot.inwardEntryId)
            return (
              <Card key={lot.key} className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-100">
                    {lotTitle(lot)} · {e ? partyName(e.partyId) : ''}
                  </p>
                  <p className="text-xs text-slate-400">
                    {[...new Set(liveWeighments(lot).map((w) => w.materialTypeId))].map((id) => typeName(id)).join(' · ')} · {formatKg(weighed(lot))}
                  </p>
                </div>
                {lot.finishPending ? (
                  <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>
                ) : lot.checkedAt ? (
                  <Chip tone="done">{t('Checked', 'जाँचा गया')}</Chip>
                ) : (
                  <Chip tone="info">{t('With Plant Manager', 'प्लांट मैनेजर के पास')}</Chip>
                )}
              </Card>
            )
          })}
        </section>
      </div>
    </main>
  )
}
