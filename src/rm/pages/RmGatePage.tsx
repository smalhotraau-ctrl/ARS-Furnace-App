import { grnPrefix } from '../lib/rmInwardService'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { compressPhoto } from '../lib/rmPhotoStore'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { BigButton, Card, Chip, ErrorBox, Field, Notice, SmallButton, formatKg, formatTime, inputClass, todayIst } from '../components/rmUi'
import { entryStatus, fetchRmData, gateCorrectBill, loadMasters, saveBill, type EntryStatus, type InwardEntry, type RmServerData } from '../lib/rmInwardService'
import { GateCorrectForm } from '../components/GateCorrectForm'
import { GSTIN_PATTERN, addBilledItem, addParty, cleanGstin, partyLabel, type NewBilledKind } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'

interface LineDraft {
  key: string
  billing: string
  consumableId: string
  kg: string
  rate: string
}

function formatRupees(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

// Step 1 — Gate Entry. Records only what is on the bill: party, bill number, vehicle, and one
// line per billed item. Never shows the IQC material types: sorting is the IQC Supervisor's job.
export function RmGatePage() {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const [masters, setMasters] = useState<CachedMasters | null>(null)
  const [data, setData] = useState<RmServerData>({ entries: [], lots: [] })
  const [view, setView] = useState<'home' | 'form'>('home')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [partyId, setPartyId] = useState('')
  const [billNo, setBillNo] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [lines, setLines] = useState<LineDraft[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<NewBilledKind>('sortable')
  const [busy, setBusy] = useState(false)
  const [partySearch, setPartySearch] = useState('')
  const [partyOpen, setPartyOpen] = useState(false)
  const [partyName, setPartyName] = useState('')
  const [partyGstin, setPartyGstin] = useState('')
  const [partyMsg, setPartyMsg] = useState<string | null>(null)
  const [partyError, setPartyError] = useState<string | null>(null)
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [docs, setDocs] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  // Bill the Gate is correcting (his own, not yet office-checked).
  const [correctingId, setCorrectingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([loadMasters(), fetchRmData(3)])
      setMasters(m)
      setData(d)
      setError(null)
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

  const parties = useMemo(() => masters?.parties.filter((p) => p.active) ?? [], [masters])
  const billedItems = useMemo(() => masters?.billingTypes.filter((b) => b.active && !b.clubbedInto) ?? [], [masters])
  const consumables = useMemo(
    () => masters?.materialTypes.filter((m) => m.active && !m.clubbedInto && m.billingTypeCode === 'CONSUMABLES') ?? [],
    [masters],
  )
  const today = todayIst()
  const todays = data.entries.filter((e) => e.pending || e.entryDate === today)

  if (!user) return null

  const partyNameOf = (id: string) => masters?.parties.find((p) => p.id === id)?.name ?? t('Party', 'पार्टी')
  const billedName = (code: string) => {
    const b = masters?.billingTypes.find((x) => x.code === code)
    return b ? (language === 'hi' ? b.nameHi : b.name) : code
  }
  const typeName = (id: string | null) => masters?.materialTypes.find((m) => m.id === id)?.name ?? ''
  const lineText = (e: InwardEntry) =>
    e.lines
      .map((l) => `${l.billingTypeCode === 'CONSUMABLES' ? typeName(l.consumableTypeId) : billedName(l.billingTypeCode)} ${formatKg(l.kg)}`)
      .join(' + ')

  const newLine = (): LineDraft => ({
    key: crypto.randomUUID(),
    billing: 'AL_SCRAP',
    consumableId: consumables[0]?.id ?? '',
    kg: '',
    rate: '',
  })

  const q = partySearch.trim().toLowerCase()
  const shownParties = q
    ? parties.filter((p) => p.name.toLowerCase().includes(q) || (p.gstin ?? '').toLowerCase().includes(q))
    : parties

  async function addNewParty() {
    const name = partyName.trim()
    const gstin = cleanGstin(partyGstin)
    if (!GSTIN_PATTERN.test(gstin))
      return setPartyError(t('The GST number is not valid. It has 15 characters, like 07ABCDE1234F1Z5.', 'जीएसटी नंबर सही नहीं है। यह 15 अक्षरों का होता है, जैसे 07ABCDE1234F1Z5।'))
    if (!navigator.onLine) return setPartyError(t('Adding a party needs internet. Try again when online.', 'पार्टी जोड़ने के लिए इंटरनेट चाहिए।'))
    setBusy(true)
    setPartyError(null)
    try {
      const res = await addParty(name, gstin)
      if (res.existed && !res.active) {
        setPartyError(
          t(
            `This GST number belongs to ${res.name}, which is switched off. Ask Plant Manager to switch it back on.`,
            `यह जीएसटी नंबर ${res.name} का है, जो बंद है। प्लांट मैनेजर से इसे फिर चालू करने को कहें।`,
          ),
        )
        return
      }
      setMasters(await loadMasters())
      setPartyId(res.id)
      setPartySearch('')
      setPartyOpen(false)
      setPartyName('')
      setPartyGstin('')
      setPartyMsg(
        res.existed
          ? t(`Already in the list as ${res.name}. Selected.`, `पहले से सूची में है: ${res.name}। चुन लिया गया।`)
          : t(`Party added and selected: ${res.name}.`, `पार्टी जोड़ी और चुनी गई: ${res.name}।`),
      )
    } catch (err) {
      setPartyError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  function openForm() {
    setPartyId(parties[0]?.id ?? '')
    setPartySearch('')
    setPartyOpen(parties.length === 0)
    setPartyName('')
    setPartyGstin('')
    setPartyMsg(null)
    setPartyError(null)
    setPhoto(null)
    if (photoUrl) URL.revokeObjectURL(photoUrl)
    setPhotoUrl(null)
    setDocs([])
    setBillNo('')
    setVehicleNo('')
    setLines([newLine()])
    setFormError(null)
    setNotice(null)
    setNewOpen(false)
    setView('form')
  }

  function setLine(key: string, patch: Partial<LineDraft>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  async function addNewItem() {
    const name = newName.trim()
    if (!name) return setFormError(t('Type the name as written on the bill.', 'बिल पर लिखा नाम लिखें।'))
    if (!navigator.onLine) return setFormError(t('A new billed item needs internet. Try again when online.', 'नया बिल आइटम जोड़ने के लिए इंटरनेट चाहिए।'))
    setBusy(true)
    setFormError(null)
    try {
      const value = await addBilledItem(name, newKind)
      const m = await loadMasters()
      setMasters(m)
      const patch: Partial<LineDraft> =
        newKind === 'sortable' ? { billing: value } : { billing: 'CONSUMABLES', consumableId: value }
      setLines((ls) => {
        const last = ls[ls.length - 1]
        if (last && last.kg.trim() === '') return ls.map((l) => (l.key === last.key ? { ...l, ...patch } : l))
        return [...ls, { ...newLine(), ...patch }]
      })
      setNewOpen(false)
      setNewName('')
    } catch (err) {
      setFormError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  async function takePhoto(file: File | undefined) {
    if (!file) return
    setFormError(null)
    try {
      const blob = await compressPhoto(file)
      if (photoUrl) URL.revokeObjectURL(photoUrl)
      setPhoto(blob)
      setPhotoUrl(URL.createObjectURL(blob))
    } catch (err) {
      setFormError(readableError(err, t))
    }
  }

  async function save() {
    if (!partyId) return setFormError(t('Choose the party.', 'पार्टी चुनें।'))
    if (!billNo.trim()) return setFormError(t('Enter the bill number.', 'बिल नंबर डालें।'))
    const out = []
    for (const [i, l] of lines.entries()) {
      const kg = Number(l.kg)
      const rate = l.rate.trim() === '' ? null : Number(l.rate)
      if (!(kg > 0)) return setFormError(t(`Line ${i + 1}: enter the kg on the bill.`, `लाइन ${i + 1}: बिल पर लिखा किलो डालें।`))
      if (rate != null && !(rate >= 0)) return setFormError(t(`Line ${i + 1}: rate must be a number.`, `लाइन ${i + 1}: रेट एक संख्या हो।`))
      if (l.billing === 'CONSUMABLES' && !l.consumableId)
        return setFormError(t(`Line ${i + 1}: choose which consumable.`, `लाइन ${i + 1}: कौन सा सामान, चुनें।`))
      out.push({ billingTypeCode: l.billing, consumableTypeId: l.billing === 'CONSUMABLES' ? l.consumableId : null, kg, ratePerKg: rate })
    }
    if (out.length === 0) return setFormError(t('Add at least one line.', 'कम से कम एक लाइन जोड़ें।'))
    if (!photo) return setFormError(t('Take a photo of the bill first.', 'पहले बिल की फ़ोटो लें।'))
    setSaving(true)
    try {
      await saveBill(user!.id, { partyId, billNo, vehicleNo, lines: out, docsReceived: docs, photo })
    } catch (err) {
      setSaving(false)
      return setFormError(
        t(
          `The phone could not keep the photo, so nothing was saved. Try again. (${readableError(err, t)})`,
          `फ़ोन फ़ोटो नहीं रख सका, इसलिए कुछ सेव नहीं हुआ। फिर कोशिश करें। (${readableError(err, t)})`,
        ),
      )
    }
    setSaving(false)
    const anySortable = out.some((l) => l.billingTypeCode !== 'CONSUMABLES')
    setNotice(
      anySortable
        ? t('Saved. Sent to Inward QC.', 'सेव हो गया। इनवर्ड क्यूसी को भेजा गया।')
        : t('Saved. Added to stock.', 'सेव हो गया। स्टॉक में जुड़ गया।'),
    )
    setView('home')
    void load()
  }

  const totalKg = lines.reduce((a, l) => a + (Number(l.kg) > 0 ? Number(l.kg) : 0), 0)
  const value = lines.reduce((a, l) => a + (Number(l.kg) > 0 && Number(l.rate) > 0 ? Number(l.kg) * Number(l.rate) : 0), 0)

  const chip = (s: EntryStatus) =>
    ({
      upload: <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>,
      waiting: <Chip tone="wait">{t('Waiting for Inward QC', 'इनवर्ड क्यूसी बाकी')}</Chip>,
      in_progress: <Chip tone="info">{t('Inward QC in progress', 'इनवर्ड क्यूसी चल रही')}</Chip>,
      sorted: <Chip tone="done">{t('Sorted', 'छँट गया')}</Chip>,
      stock: <Chip tone="done">{t('In stock', 'स्टॉक में')}</Chip>,
    })[s]

  return (
    <main className={floorWorkerPageClass(user.role)}>
      <div className="mx-auto max-w-md space-y-5">
        {error && <ErrorBox>{error}</ErrorBox>}

        {view === 'home' && (
          <>
            {notice && <Notice>{notice}</Notice>}
            <BigButton onClick={openForm} sub={t('नई गाड़ी एंट्री', 'New truck entry')}>
              {t('New truck entry', 'नई गाड़ी एंट्री')}
            </BigButton>
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-100">
                {t(`Today's trucks (${todays.length})`, `आज की गाड़ियाँ (${todays.length})`)}
              </h2>
              {todays.length === 0 && (
                <p className="text-sm text-slate-400">{t('No trucks entered today yet.', 'आज अभी कोई गाड़ी दर्ज नहीं हुई।')}</p>
              )}
              {todays.map((e) => (
                <div key={e.id} className="space-y-2">
                <Card className="flex items-center justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold text-slate-100">{partyNameOf(e.partyId)}</p>
                    <p className="text-slate-300">{lineText(e)}</p>
                    <p className="text-xs text-slate-400">
                      {grnPrefix(e)}{formatTime(e.enteredAt)} · {t('Bill', 'बिल')} {e.billNo} · {t(`${e.docsReceived.length} documents`, `${e.docsReceived.length} कागज़`)}
                    </p>
                    {!e.pending && (
                      <p className="text-xs font-semibold text-slate-300">
                        {e.verifiedAt ? t('Commercial: verified', 'कमर्शियल: जाँचा गया') : t('Commercial: waiting for check', 'कमर्शियल: जाँच बाकी')}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {chip(entryStatus(e, data.lots))}
                    {!e.pending && !e.verifiedAt && e.enteredBy === user.id && correctingId !== e.id && (
                      <SmallButton onClick={() => setCorrectingId(e.id)}>{t('Correct', 'सुधारें')}</SmallButton>
                    )}
                  </div>
                </Card>
                {correctingId === e.id && (
                  <GateCorrectForm
                    entry={e}
                    parties={[
                      ...parties,
                      ...(masters?.parties.filter((p) => p.id === e.partyId && !p.active) ?? []),
                    ]}
                    lineName={(l) => (l.billingTypeCode === 'CONSUMABLES' ? typeName(l.consumableTypeId) : billedName(l.billingTypeCode))}
                    onCancel={() => setCorrectingId(null)}
                    onSave={async (changes, reason) => {
                      await gateCorrectBill(e.id, changes, reason)
                      setCorrectingId(null)
                      setNotice(t('Corrected. The Commercial will see what you changed.', 'सुधार हो गया। कमर्शियल देखेगा कि क्या बदला।'))
                      await load()
                    }}
                  />
                )}
                </div>
              ))}
            </section>
          </>
        )}

        {view === 'form' && masters && (
          <form
            className="space-y-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              void save()
            }}
          >
            <h2 className="text-lg font-semibold text-slate-100">{t('New truck entry', 'नई गाड़ी एंट्री')}</h2>
            <section className="space-y-2">
              <p className="text-sm font-semibold text-slate-200">{t('Party (bill from)', 'पार्टी (बिल किसका)')}</p>
              {parties.length > 0 && (
                <>
                  <input
                    aria-label={t('Search party by name or GST number', 'नाम या जीएसटी नंबर से पार्टी खोजें')}
                    placeholder={t('Search name or GST number', 'नाम या जीएसटी नंबर खोजें')}
                    className={inputClass}
                    value={partySearch}
                    onChange={(e) => {
                      setPartySearch(e.target.value)
                      const q2 = e.target.value.trim().toLowerCase()
                      const first = parties.find((p) => p.name.toLowerCase().includes(q2) || (p.gstin ?? '').toLowerCase().includes(q2))
                      if (first) setPartyId(first.id)
                    }}
                  />
                  <select
                    aria-label={t('Party', 'पार्टी')}
                    className={inputClass}
                    value={partyId}
                    onChange={(e) => {
                      setPartyId(e.target.value)
                      setPartyMsg(null)
                    }}
                  >
                    {shownParties.length === 0 && <option value="">{t('No party matches the search', 'खोज से कोई पार्टी नहीं मिली')}</option>}
                    {shownParties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {partyLabel(p)}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {partyMsg && <Notice>{partyMsg}</Notice>}
              <SmallButton onClick={() => setPartyOpen((v) => !v)}>{t('+ New party', '+ नई पार्टी')}</SmallButton>
              {partyOpen && (
                <div className="space-y-3 rounded-xl border border-sky-500/40 bg-sky-950/40 p-3">
                  {parties.length === 0 && (
                    <p className="text-sm text-slate-200">{t('No parties in the list yet. Add this one.', 'सूची में अभी कोई पार्टी नहीं। यह पार्टी जोड़ें।')}</p>
                  )}
                  <Field label={t('Party name, as on the bill', 'पार्टी का नाम, जैसा बिल पर है')} htmlFor="g-party-name">
                    <input id="g-party-name" className={inputClass} value={partyName} onChange={(e) => setPartyName(e.target.value)} />
                  </Field>
                  <Field label={t('GST number (15 characters)', 'जीएसटी नंबर (15 अक्षर)')} htmlFor="g-party-gst">
                    <input
                      id="g-party-gst"
                      className={`${inputClass} uppercase`}
                      value={partyGstin}
                      onChange={(e) => setPartyGstin(e.target.value)}
                      placeholder="07ABCDE1234F1Z5"
                    />
                  </Field>
                  <p className="text-xs text-slate-300">
                    {t(
                      'If this GST number is already in the list, that party is selected instead. Nothing is added twice.',
                      'अगर यह जीएसटी नंबर पहले से सूची में है, तो वही पार्टी चुन ली जाएगी। कुछ दोबारा नहीं जुड़ेगा।',
                    )}
                  </p>
                  {partyError && <ErrorBox>{partyError}</ErrorBox>}
                  <SmallButton primary disabled={busy || !partyName.trim() || !partyGstin.trim()} onClick={() => void addNewParty()}>
                    {t('Add party', 'पार्टी जोड़ें')}
                  </SmallButton>
                </div>
              )}
            </section>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Bill number', 'बिल नंबर')} htmlFor="g-bill">
                <input id="g-bill" className={inputClass} value={billNo} onChange={(e) => setBillNo(e.target.value)} />
              </Field>
              <Field label={t('Vehicle number', 'गाड़ी नंबर')} htmlFor="g-veh">
                <input id="g-veh" className={inputClass} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
              </Field>
            </div>

            <section className="space-y-2">
              <p className="text-sm font-semibold text-slate-200">{t('Photo of the bill', 'बिल की फ़ोटो')}</p>
              {photoUrl ? (
                <div className="flex items-center gap-3">
                  <img src={photoUrl} alt={t('Bill photo', 'बिल की फ़ोटो')} className="h-24 w-20 rounded-lg border border-slate-600 object-cover" />
                  <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800">
                    {t('Retake photo', 'फ़ोटो फिर लें')}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void takePhoto(e.target.files?.[0])} />
                  </label>
                </div>
              ) : (
                <label className="flex min-h-14 cursor-pointer items-center justify-center rounded-2xl border-2 border-dashed border-sky-500/60 bg-sky-950/30 px-4 text-base font-semibold text-sky-200">
                  {t('Take photo of the bill', 'बिल की फ़ोटो लें')}
                  <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void takePhoto(e.target.files?.[0])} />
                </label>
              )}
            </section>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-200">
                {t(`Documents received with the bill (${docs.length} ticked)`, `बिल के साथ मिले कागज़ (${docs.length} टिक)`)}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(masters.billDocuments ?? [])
                  .filter((d) => d.active)
                  .map((d) => {
                    const on = docs.includes(d.code)
                    return (
                      <label
                        key={d.code}
                        className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${
                          on ? 'border-emerald-500 bg-emerald-950/40 text-emerald-100' : 'border-slate-600 bg-slate-900 text-slate-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setDocs((ds) => (on ? ds.filter((x) => x !== d.code) : [...ds, d.code]))}
                          className="h-4 w-4 accent-emerald-500"
                        />
                        {language === 'hi' ? d.nameHi : d.name}
                      </label>
                    )
                  })}
              </div>
            </fieldset>

            <p className="text-sm font-semibold text-slate-300">{t('Items on the bill', 'बिल में आइटम')}</p>
            {lines.map((l, i) => (
              <div key={l.key} className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-400">{t(`Line ${i + 1}`, `लाइन ${i + 1}`)}</span>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      className="min-h-9 rounded-lg px-2 text-sm font-semibold text-rose-300"
                    >
                      {t('Remove', 'हटाएँ')}
                    </button>
                  )}
                </div>
                <select
                  aria-label={t(`Billed as, line ${i + 1}`, `बिल में, लाइन ${i + 1}`)}
                  className={inputClass}
                  value={l.billing}
                  onChange={(e) => setLine(l.key, { billing: e.target.value })}
                >
                  {billedItems.map((b) => (
                    <option key={b.code} value={b.code}>
                      {language === 'hi' ? b.nameHi : b.name}
                      {b.approval === 'pending' ? ` (${t('new', 'नया')})` : ''}
                    </option>
                  ))}
                </select>
                {l.billing === 'CONSUMABLES' && (
                  <select
                    aria-label={t(`Which consumable, line ${i + 1}`, `कौन सा सामान, लाइन ${i + 1}`)}
                    className={inputClass}
                    value={l.consumableId}
                    onChange={(e) => setLine(l.key, { consumableId: e.target.value })}
                  >
                    {consumables.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.approval === 'pending' ? ` (${t('new', 'नया')})` : ''}
                      </option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-2 gap-2 text-xs font-semibold text-slate-400">
                  <span>{t('Kg on bill', 'बिल पर किलो')}</span>
                  <span>{t('Rate ₹ per kg', 'रेट ₹ प्रति किलो')}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label={t(`Kg on bill, line ${i + 1}`, `बिल पर किलो, लाइन ${i + 1}`)}
                    placeholder={t('Kg on bill', 'बिल पर किलो')}
                    inputMode="decimal"
                    className={inputClass}
                    value={l.kg}
                    onChange={(e) => setLine(l.key, { kg: e.target.value })}
                  />
                  <input
                    aria-label={t(`Rate per kg, line ${i + 1}`, `रेट प्रति किलो, लाइन ${i + 1}`)}
                    placeholder={t('Rate ₹/kg', 'रेट ₹/किलो')}
                    inputMode="decimal"
                    className={inputClass}
                    value={l.rate}
                    onChange={(e) => setLine(l.key, { rate: e.target.value })}
                  />
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <SmallButton onClick={() => setLines((ls) => [...ls, newLine()])}>{t('+ Add another line', '+ एक और लाइन')}</SmallButton>
              <SmallButton onClick={() => setNewOpen((v) => !v)}>{t('+ New billed item', '+ नया बिल आइटम')}</SmallButton>
            </div>

            {newOpen && (
              <div className="space-y-3 rounded-xl border border-sky-500/40 bg-sky-950/40 p-3">
                <Field label={t('Name, as written on the bill', 'नाम, जैसा बिल पर लिखा है')} htmlFor="g-new-name">
                  <input id="g-new-name" className={inputClass} value={newName} onChange={(e) => setNewName(e.target.value)} />
                </Field>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-semibold text-slate-200">{t('Where does it go?', 'यह कहाँ जाएगा?')}</legend>
                  {(
                    [
                      ['sortable', t('Needs sorting at Inward QC', 'इनवर्ड क्यूसी पर छँटाई होगी')],
                      ['consumable', t('Consumable, straight to stock', 'उपभोग्य, सीधे स्टॉक में')],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="flex min-h-11 items-center gap-3 rounded-xl border border-slate-600 bg-slate-900 px-3 text-sm text-slate-100">
                      <input type="radio" name="g-new-kind" checked={newKind === k} onChange={() => setNewKind(k)} />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <p className="text-xs text-slate-300">
                  {t('You can use it straight away. Plant Manager approves it.', 'आप इसे तुरंत इस्तेमाल कर सकते हैं। प्लांट मैनेजर इसे स्वीकृत करेंगे।')}
                </p>
                <SmallButton primary disabled={busy} onClick={() => void addNewItem()}>
                  {t('Add and use', 'जोड़ें और इस्तेमाल करें')}
                </SmallButton>
              </div>
            )}

            <Card className="space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-300">{t('Total kg on bill', 'बिल पर कुल किलो')}</span>
                <b className="tabular-nums text-slate-100">{formatKg(totalKg)}</b>
              </div>
              {value > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-300">{t('Bill value (kg × rate)', 'बिल मूल्य (किलो × रेट)')}</span>
                  <span className="tabular-nums text-slate-200">{formatRupees(value)}</span>
                </div>
              )}
            </Card>

            {formError && <ErrorBox>{formError}</ErrorBox>}
            <BigButton type="submit" disabled={!partyId || saving} sub={t('सेव करें', 'Save entry')}>
              {t('Save entry', 'सेव करें')}
            </BigButton>
            <div className="text-center">
              <SmallButton onClick={() => setView('home')}>{t('Cancel', 'रद्द करें')}</SmallButton>
            </div>
          </form>
        )}
      </div>
    </main>
  )
}
