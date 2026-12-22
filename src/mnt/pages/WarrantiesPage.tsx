import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { dayIst } from '../lib/mntLogic'
import { endsSoon, isLive } from '../lib/passLogic'
import { addWarranty, removeWarranty } from '../lib/passService'
import type { PassData, Warranty } from '../lib/passTypes'
import { Alert, Button, Heading, inputClass } from '../components/mntUi'
import { DoneBox, Field, PhotoInput, Pick, WarrantyCard, WarrantyTerm, termOk, usePassNames, type Term } from '../components/passUi'

// Every live warranty in the factory, those ending within 30 days on top.
export function WarrantiesPage({ data, now, reload }: { data: PassData; now: Date; reload: () => Promise<void> }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const names = usePassNames(data)
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  const [showEnded, setShowEnded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const today = dayIst(now)
  if (adding) return <WarrantyForm data={data} onBack={() => setAdding(false)} />

  const live = data.warranties.filter((w) => isLive(w, today))
  const ended = data.warranties.filter((w) => !isLive(w, today)).reverse()
  const word = search.trim().toLowerCase()
  const found = live.filter((w) => !word || [w.item, w.vendor, w.covers, w.machine, names.machine(w.machine)].some((x) => x?.toLowerCase().includes(word)))
  const groups = [
    { title: t('Ending within 30 days', '30 दिन में खत्म'), list: found.filter((w) => endsSoon(w, today)) },
    { title: t('Later', 'बाद में'), list: found.filter((w) => !endsSoon(w, today)) },
  ]
  async function remove(w: Warranty, reason: string) {
    setError(null)
    try {
      await removeWarranty(w.key, reason)
      await reload()
    } catch (err) {
      setError(readableError(err, t))
    }
  }
  const card = (w: Warranty) => <WarrantyCard key={w.key} w={w} data={data} today={today} onRemove={remove} />
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{live.length === 0 ? t('No live warranty yet', 'अभी कोई वारंटी नहीं') : live.length === 1 ? t('1 live warranty', '1 वारंटी चालू') : t(`${live.length} live warranties`, `${live.length} वारंटी चालू`)}</h1>
      {user?.role === 'maintenance' ? <Button className="w-full" onClick={() => { setAdding(true); window.scrollTo({ top: 0 }) }}>{t('Add a warranty', 'वारंटी जोड़ें')}</Button> : <p className="text-slate-400">{t('Maintenance enters each warranty.', 'हर वारंटी मेंटेनेंस दर्ज करता है।')}</p>}
      {error && <Alert tone="red">{error}</Alert>}
      {live.length > 3 && <Field label={t('Search item, machine or vendor', 'सामान, मशीन या वेंडर खोजें')}><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} className={inputClass} /></Field>}
      {live.length > 0 && found.length === 0 && <p className="text-slate-300">{t('No live warranty matches.', 'कोई वारंटी नहीं मिली।')}</p>}
      {groups.filter((g) => g.list.length > 0).map((g) => (
        <section key={g.title} className="space-y-2">
          <Heading>{g.title} ({g.list.length})</Heading>
          <div className="grid gap-3 lg:grid-cols-2">{g.list.map(card)}</div>
        </section>
      ))}
      {ended.length > 0 && (
        <section className="space-y-2">
          <button type="button" aria-expanded={showEnded} onClick={() => setShowEnded(!showEnded)} className="min-h-11 font-semibold text-slate-200 underline">{showEnded ? t('Hide ended', 'खत्म हुई छिपाएँ') : t(`Show ended, last 90 days (${ended.length})`, `खत्म हुई देखें, 90 दिन (${ended.length})`)}</button>
          {showEnded && <div className="grid gap-3 lg:grid-cols-2">{ended.map(card)}</div>}
        </section>
      )}
    </div>
  )
}

function WarrantyForm({ data, onBack }: { data: PassData; onBack: () => void }) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [machine, setMachine] = useState('')
  const [item, setItem] = useState('')
  const [kind, setKind] = useState<'new' | 'repair' | null>(null)
  const [vendor, setVendor] = useState('')
  const [phone, setPhone] = useState('')
  const [covers, setCovers] = useState('')
  const [term, setTerm] = useState<Term>({ starts: '', months: '' })
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  if (!user) return null
  if (saved) return <DoneBox title={t('Warranty saved', 'वारंटी सेव हो गई')} text={item} onBack={onBack} />
  const missing = !machine ? t('Choose the machine', 'मशीन चुनें') : !item.trim() ? t('Write the item', 'सामान लिखें') : !kind ? t('Say if it is new or repaired', 'नया है या मरम्मत, बताएँ') : !vendor.trim() ? t('Write who gave the warranty', 'वारंटी किसने दी, लिखें') : !termOk(term) ? t('Fill the start date and months', 'शुरू की तारीख और महीने भरें') : null
  async function submit() {
    if (!user || !kind || busy) return
    setBusy(true)
    setError(null)
    try {
      await addWarranty(user, { machine_code: machine === 'none' ? null : machine, item: item.trim(), kind, vendor: vendor.trim(), vendor_phone: phone.trim(), covers: covers.trim(), starts: term.starts, months: Number(term.months) }, photo)
      setSaved(true)
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <button type="button" onClick={onBack} className="min-h-11 font-semibold text-slate-200">‹ {t('Warranties', 'वारंटी')}</button>
      <h1 className="text-2xl font-bold text-slate-100">{t('Add a warranty', 'वारंटी जोड़ें')}</h1>
      <Field label={t('Machine', 'मशीन')}>
        <select value={machine} onChange={(e) => setMachine(e.target.value)} className={inputClass}>
          <option value="">{t('Choose', 'चुनें')}</option>
          {data.machines.map((m) => <option key={m.code} value={m.code}>{t(m.name, m.nameHi)}</option>)}
          <option value="none">{t('Loose spare or other item', 'खुला स्पेयर या दूसरा सामान')}</option>
        </select>
      </Field>
      <Field label={t('Item', 'सामान')}><input value={item} onChange={(e) => setItem(e.target.value)} className={inputClass} placeholder={t('Example: battery, or whole machine', 'जैसे: बैटरी, या पूरी मशीन')} /></Field>
      <div className="space-y-2"><Heading>{t('What is it?', 'क्या है?')}</Heading><Pick value={kind} options={[{ id: 'new', label: t('New', 'नया') }, { id: 'repair', label: t('Repaired', 'मरम्मत') }]} onPick={setKind} /></div>
      <Field label={t('Vendor', 'वेंडर')}>
        <input list="mnt-vendors" value={vendor} onChange={(e) => {
          setVendor(e.target.value)
          const known = data.vendors.find((v) => v.name.toLowerCase() === e.target.value.trim().toLowerCase())
          if (known?.phone) setPhone(known.phone)
        }} className={inputClass} />
      </Field>
      <datalist id="mnt-vendors">{data.vendors.map((v) => <option key={v.name} value={v.name} />)}</datalist>
      <Field label={t('Vendor phone', 'वेंडर का फ़ोन')}><input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} /></Field>
      <WarrantyTerm term={term} onTerm={setTerm} />
      <Field label={t('What is covered?', 'क्या शामिल है?')}><input value={covers} onChange={(e) => setCovers(e.target.value)} className={inputClass} /></Field>
      <PhotoInput label={t('Photo of bill or warranty card, if you have it', 'बिल या वारंटी कार्ड की फ़ोटो, अगर हो')} photo={photo} onPhoto={setPhoto} />
      {error && <Alert tone="red">{error}</Alert>}
      {missing && <p className="text-sm text-slate-300">{missing}</p>}
      <Button disabled={busy || missing != null} className="w-full" onClick={() => void submit()}>{t('Save warranty', 'वारंटी सेव करें')}</Button>
    </div>
  )
}
