import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { BigButton, Card, Chip, ErrorBox, Field, Notice, SmallButton, formatKg, formatTime, inputClass, todayIst } from '../components/rmUi'
import { fetchRecentInward, isConsumableEntry, loadMasters, saveInwardEntry, type InwardEntry } from '../lib/rmInwardService'
import type { CachedMasters } from '../lib/rmOfflineStore'

// Step 1 — Gate Entry. Records only what is on the bill. Never shows the IQC material types:
// sorting is the IQC Supervisor's job. Consumables name their item and go straight into stock.
export function RmGatePage() {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const [masters, setMasters] = useState<CachedMasters | null>(null)
  const [entries, setEntries] = useState<InwardEntry[]>([])
  const [view, setView] = useState<'home' | 'form'>('home')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [partyId, setPartyId] = useState('')
  const [billNo, setBillNo] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [billing, setBilling] = useState('AL_SCRAP')
  const [consumableId, setConsumableId] = useState('')
  const [billKg, setBillKg] = useState('')
  const [rate, setRate] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [m, e] = await Promise.all([loadMasters(), fetchRecentInward(3)])
      setMasters(m)
      setEntries(e)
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
  const consumables = useMemo(
    () => masters?.materialTypes.filter((m) => m.active && !m.clubbedInto && m.billingTypeCode === 'CONSUMABLES') ?? [],
    [masters],
  )
  const today = todayIst()
  const todays = entries.filter((e) => e.pending || e.entryDate === today)

  if (!user) return null

  const partyName = (id: string) => masters?.parties.find((p) => p.id === id)?.name ?? t('Party', 'पार्टी')
  const billingName = (code: string) => {
    const b = masters?.billingTypes.find((x) => x.code === code)
    return b ? (language === 'hi' ? b.nameHi : b.name) : code
  }
  const typeName = (id: string | null) => masters?.materialTypes.find((m) => m.id === id)?.name ?? ''

  function openForm() {
    setPartyId(parties[0]?.id ?? '')
    setBillNo('')
    setVehicleNo('')
    setBilling('AL_SCRAP')
    setConsumableId(consumables[0]?.id ?? '')
    setBillKg('')
    setRate('')
    setFormError(null)
    setNotice(null)
    setView('form')
  }

  function save() {
    const kg = Number(billKg)
    const r = rate.trim() === '' ? null : Number(rate)
    if (!partyId) return setFormError(t('Choose the party.', 'पार्टी चुनें।'))
    if (!billNo.trim()) return setFormError(t('Enter the bill number.', 'बिल नंबर डालें।'))
    if (billing === 'CONSUMABLES' && !consumableId) return setFormError(t('Choose which consumable.', 'कौन सा सामान, चुनें।'))
    if (!(kg > 0)) return setFormError(t('Enter the kg on the bill.', 'बिल पर लिखा किलो डालें।'))
    if (r != null && !(r >= 0)) return setFormError(t('Rate must be a number.', 'रेट एक संख्या होनी चाहिए।'))
    saveInwardEntry(user!.id, {
      partyId,
      billNo,
      vehicleNo,
      billingTypeCode: billing,
      consumableTypeId: billing === 'CONSUMABLES' ? consumableId : null,
      billKg: kg,
      ratePerKg: r,
    })
    setNotice(
      billing === 'CONSUMABLES'
        ? t('Saved. Added to stock.', 'सेव हो गया। स्टॉक में जुड़ गया।')
        : t('Saved. Sent to IQC.', 'सेव हो गया। आईक्यूसी को भेजा गया।'),
    )
    setView('home')
    void load()
  }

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
                <Card key={e.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold text-slate-100">{partyName(e.partyId)}</p>
                    <p className="text-slate-300">
                      {billingName(e.billingTypeCode)}
                      {isConsumableEntry(e) ? ` · ${typeName(e.consumableTypeId)}` : ''} · {formatKg(e.billKg)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatTime(e.enteredAt)} · {t('Bill', 'बिल')} {e.billNo}
                    </p>
                  </div>
                  {e.pending ? (
                    <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>
                  ) : isConsumableEntry(e) || e.lot ? (
                    <Chip tone="done">{t('In stock', 'स्टॉक में')}</Chip>
                  ) : (
                    <Chip tone="wait">{t('Waiting for IQC', 'आईक्यूसी बाकी')}</Chip>
                  )}
                </Card>
              ))}
            </section>
          </>
        )}

        {view === 'form' && masters && (
          <form
            className="space-y-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              save()
            }}
          >
            <h2 className="text-lg font-semibold text-slate-100">{t('New truck entry', 'नई गाड़ी एंट्री')}</h2>
            {parties.length === 0 ? (
              <ErrorBox>
                {t(
                  'No parties in the list yet. Ask Plant Head to add them under Lists.',
                  'सूची में अभी कोई पार्टी नहीं है। प्लांट प्रमुख से सूची में जोड़ने को कहें।',
                )}
              </ErrorBox>
            ) : (
              <Field label={t('Party (bill from)', 'पार्टी (बिल किसका)')} htmlFor="g-party">
                <select id="g-party" className={inputClass} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Bill number', 'बिल नंबर')} htmlFor="g-bill">
                <input id="g-bill" className={inputClass} value={billNo} onChange={(e) => setBillNo(e.target.value)} />
              </Field>
              <Field label={t('Vehicle number', 'गाड़ी नंबर')} htmlFor="g-veh">
                <input id="g-veh" className={inputClass} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
              </Field>
            </div>
            <Field label={t('Billed as (from the bill)', 'बिल में क्या लिखा है')} htmlFor="g-billing">
              <select id="g-billing" className={inputClass} value={billing} onChange={(e) => setBilling(e.target.value)}>
                {masters.billingTypes.map((b) => (
                  <option key={b.code} value={b.code}>
                    {language === 'hi' ? b.nameHi : b.name}
                  </option>
                ))}
              </select>
            </Field>
            {billing === 'CONSUMABLES' && (
              <Field label={t('Which consumable', 'कौन सा सामान')} htmlFor="g-cons">
                <select id="g-cons" className={inputClass} value={consumableId} onChange={(e) => setConsumableId(e.target.value)}>
                  {consumables.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Kg on bill', 'बिल पर किलो')} htmlFor="g-kg">
                <input id="g-kg" inputMode="decimal" className={inputClass} value={billKg} onChange={(e) => setBillKg(e.target.value)} />
              </Field>
              <Field label={t('Rate ₹ per kg', 'रेट ₹ प्रति किलो')} htmlFor="g-rate">
                <input id="g-rate" inputMode="decimal" className={inputClass} value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
            </div>
            <p className="text-sm text-slate-400">
              {billing === 'CONSUMABLES'
                ? t('Consumables go straight into stock. No IQC needed.', 'उपभोग्य सामान सीधे स्टॉक में जाता है। आईक्यूसी नहीं चाहिए।')
                : t('Goes to the IQC Supervisor for sorting.', 'छँटाई के लिए आईक्यूसी सुपरवाइज़र को जाएगा।')}
            </p>
            {formError && <ErrorBox>{formError}</ErrorBox>}
            <BigButton type="submit" disabled={parties.length === 0} sub={t('सेव करें', 'Save entry')}>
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
