import { useEffect, useState, type ReactNode } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { compressPhoto, photoViewUrl } from '../../rm/lib/rmPhotoStore'
import { addMonths, daysBetween, daysLate, passNo, passTitle } from '../lib/passLogic'
import type { GatePass, PassData, Warranty } from '../lib/passTypes'
import { Alert, Button, Chip, formatDay, inputClass, type Accent } from './mntUi'

export function formatDate(day: string, language: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
}
export const formatRs = (n: number) => `₹${n.toLocaleString('en-IN')}`

export function usePassNames(data: PassData | null) {
  const { t } = useLanguage()
  return {
    machine: (code: string | null) => {
      const m = data?.machines.find((x) => x.code === code)
      return m ? t(m.name, m.nameHi) : code
    },
    no: (p: { no: number | null }) => passNo(p) ?? t('Not uploaded yet', 'अभी अपलोड नहीं हुआ'),
  }
}

export function PassChip({ pass, today, gate }: { pass: GatePass; today: string; gate?: boolean }) {
  const { t, language } = useLanguage()
  const late = daysLate(pass, today)
  switch (pass.status) {
    case 'waiting':
      return gate ? <Chip tone="red">{t('Not approved', 'मंज़ूर नहीं')}</Chip> : <Chip tone="amber">{t('Waiting', 'मंज़ूरी बाकी')}</Chip>
    case 'approved':
      return <Chip tone="green">{t('Approved', 'मंज़ूर')}</Chip>
    case 'stopped':
      return <Chip tone="red">{t('Stopped at gate', 'गेट पर रोका')}</Chip>
    case 'rejected':
      return <Chip tone="red">{t('Rejected', 'अस्वीकार')}</Chip>
    case 'cancelled':
      return <Chip tone="grey">{t('Cancelled', 'रद्द')}</Chip>
    case 'out':
      return late > 0 ? <Chip tone="red">{late === 1 ? t('1 day late', '1 दिन देर') : t(`${late} days late`, `${late} दिन देर`)}</Chip> : <Chip tone="violet">{t(`Due ${formatDay(pass.due, language)}`, `${formatDay(pass.due, language)} तक`)}</Chip>
    case 'back':
      return <Chip tone="amber">{t('Came back', 'वापस आया')}</Chip>
    case 'closed':
      return pass.events.some((e) => e.kind === 'checked' && e.repaired === false) ? <Chip tone="red">{t('Not repaired', 'नहीं बना')}</Chip> : <Chip tone="green">{t('Repaired', 'बन गया')}</Chip>
  }
}

export function PassCard({ pass, data, today, gate, onOpen }: { pass: GatePass; data: PassData; today: string; gate?: boolean; onOpen: () => void }) {
  const { t } = useLanguage()
  const names = usePassNames(data)
  const late = daysLate(pass, today) > 0
  const back = pass.items.reduce((n, i) => n + i.back, 0)
  const all = pass.items.reduce((n, i) => n + i.qty, 0)
  return (
    <button type="button" onClick={onOpen} className={`block w-full space-y-1 rounded-2xl border bg-slate-800/60 p-4 text-left hover:bg-slate-800 ${late ? 'border-red-500' : 'border-slate-700'}`}>
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-words text-lg font-bold text-slate-100">{passTitle(pass)}</span>
        <PassChip pass={pass} today={today} gate={gate} />
      </span>
      <span className="block break-words text-slate-200">{pass.vendor}</span>
      {pass.status === 'out' && back > 0 && <span className="block text-sm font-semibold text-amber-300">{t(`${back} of ${all} came back`, `${all} में से ${back} वापस आए`)}</span>}
      <span className="block text-sm text-slate-400">{names.no(pass)}{pass.machine ? ` · ${names.machine(pass.machine)}` : ''}</span>
    </button>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="font-semibold text-slate-200">{label}</span>
      {children}
    </label>
  )
}

/** Yes / No style choice; the picked one is filled. */
export function Pick<T extends string | number | boolean>({ value, options, onPick }: { value: T | null; options: { id: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={String(o.id)} type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id)} className={`min-h-12 min-w-16 flex-1 rounded-xl border px-3 font-semibold ${value === o.id ? 'border-purple-300 bg-purple-950 text-purple-200' : 'border-slate-500 text-slate-100'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function PhotoInput({ label, photo, onPhoto }: { label: string; photo: Blob | null; onPhoto: (b: Blob) => void }) {
  const { t } = useLanguage()
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!photo) return setUrl(null)
    const u = URL.createObjectURL(photo)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo])
  async function take(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      onPhoto(await compressPhoto(file))
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <label className="flex min-h-14 cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-500 px-4 py-2 text-center text-base font-semibold text-slate-100">
        {url && <img src={url} alt={label} className="h-20 w-20 rounded-lg object-cover" />}
        <span>{busy ? t('Preparing photo…', 'फ़ोटो तैयार हो रही है…') : photo ? `${label} ✓ ${t('Tap to retake', 'फिर लेने के लिए दबाएँ')}` : label}</span>
        <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} />
      </label>
      {error && <Alert tone="red">{error}</Alert>}
    </div>
  )
}

/** A saved photo, small; tap to see it full size. */
export function SavedPhoto({ path, label }: { path: string; label: string }) {
  const { t } = useLanguage()
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let live = true
    let made: string | null = null
    void photoViewUrl(path).catch(() => null).then((u) => {
      made = u
      if (live) setUrl(u)
      else if (u?.startsWith('blob:')) URL.revokeObjectURL(u)
    })
    return () => {
      live = false
      if (made?.startsWith('blob:')) URL.revokeObjectURL(made)
    }
  }, [path])
  return (
    <figure className={big ? 'w-full' : 'w-28'}>
      {url ? (
        <button type="button" onClick={() => setBig(!big)} aria-label={big ? t('Make photo small', 'फ़ोटो छोटी करें') : t('See photo full size', 'फ़ोटो बड़ी देखें')} className="block w-full">
          <img src={url} alt={label} className={`w-full rounded-xl border border-slate-600 ${big ? '' : 'h-28 object-cover'}`} />
        </button>
      ) : (
        <div className="flex h-28 items-center justify-center rounded-xl border border-slate-600 p-2 text-center text-xs text-slate-300">
          {url === undefined ? t('Loading…', 'लोड हो रहा है…') : t('Photo not uploaded yet', 'फ़ोटो अभी अपलोड नहीं हुई')}
        </div>
      )}
      <figcaption className="mt-1 text-xs text-slate-400">{label}</figcaption>
    </figure>
  )
}

export function CallLink({ phone }: { phone: string | null }) {
  const { t } = useLanguage()
  if (!phone) return null
  return <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-11 items-center font-semibold underline">{t('Call', 'फ़ोन करें')} {phone}</a>
}

/** Shown wherever money might be spent on a machine that still has a live warranty. */
export function WarrantyNotice({ list }: { list: Warranty[] }) {
  const { t, language } = useLanguage()
  if (list.length === 0) return null
  return (
    <Alert tone="amber">
      <p className="font-bold">{t('Under warranty. Call before paying.', 'वारंटी में है। पैसे देने से पहले फ़ोन करें।')}</p>
      {list.map((w) => (
        <div key={w.key} className="mt-1">
          <p><b>{w.item}</b>: {t(`until ${formatDate(w.ends, language)}`, `${formatDate(w.ends, language)} तक`)} · {w.vendor}{w.covers ? ` · ${w.covers}` : ''}</p>
          <CallLink phone={w.vendorPhone} />
        </div>
      ))}
    </Alert>
  )
}

export interface Term { starts: string; months: string }

/** Start date and months; the end date is worked out. */
export function WarrantyTerm({ term, onTerm }: { term: Term; onTerm: (t: Term) => void }) {
  const { t, language } = useLanguage()
  const months = Number(term.months)
  const ok = termOk(term)
  return (
    <div className="space-y-3">
      <Field label={t('Warranty starts on', 'वारंटी कब से')}>
        <input type="date" value={term.starts} onChange={(e) => onTerm({ ...term, starts: e.target.value })} className={inputClass} />
      </Field>
      <Field label={t('For how many months?', 'कितने महीने की?')}>
        <input inputMode="numeric" value={term.months} onChange={(e) => onTerm({ ...term, months: e.target.value.replace(/\D/g, '').slice(0, 3) })} className={inputClass} />
      </Field>
      <Pick value={term.months} options={['3', '6', '12', '24'].map((m) => ({ id: m, label: m }))} onPick={(m) => onTerm({ ...term, months: m })} />
      {ok && <p className="text-lg font-bold text-slate-100">{t('Warranty ends on', 'वारंटी खत्म')} {formatDate(addMonths(term.starts, months), language)}</p>}
    </div>
  )
}
export const termOk = (term: Term) => term.starts !== '' && Number(term.months) >= 1 && Number(term.months) <= 240

export function WarrantyCard({ w, data, today, onRemove }: { w: Warranty; data: PassData; today: string; onRemove: (w: Warranty, reason: string) => Promise<void> }) {
  const { t, language } = useLanguage()
  const names = usePassNames(data)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const left = daysBetween(today, w.ends)
  return (
    <div className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-lg font-bold text-slate-100">{w.item}</p>
        <Chip tone={left < 0 ? 'grey' : left <= 30 ? 'red' : 'green'}>{left < 0 ? t('Ended', 'खत्म') : left === 0 ? t('Last day', 'आखिरी दिन') : left === 1 ? t('1 day left', '1 दिन बाकी') : t(`${left} days left`, `${left} दिन बाकी`)}</Chip>
      </div>
      <p className="text-slate-200">{t(`Until ${formatDate(w.ends, language)}`, `${formatDate(w.ends, language)} तक`)} · {w.kind === 'new' ? t('New item', 'नया सामान') : t('Repair', 'मरम्मत')}</p>
      <p className="break-words text-slate-300">{w.vendor}{w.machine ? ` · ${names.machine(w.machine)}` : ''}</p>
      {w.covers && <p className="break-words text-sm text-slate-300">{t('Covers', 'शामिल')}: {w.covers}</p>}
      <div className="flex flex-wrap items-center gap-x-5 text-slate-200">
        <CallLink phone={w.vendorPhone} />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 text-sm font-semibold underline">{open ? t('Less', 'कम') : t('More', 'और')}</button>
      </div>
      {open && (
        <div className="space-y-2">
          <p className="text-sm text-slate-400">{t(`Started ${formatDate(w.starts, language)}, ${w.months} months`, `${formatDate(w.starts, language)} से, ${w.months} महीने`)}{w.passNo ? ` · ${passNo({ no: w.passNo, docNo: w.passDocNo })}` : ''} · {t('entered by', 'दर्ज किया')} {w.by}</p>
          {w.photo && <SavedPhoto path={w.photo} label={t('Bill or warranty card', 'बिल या वारंटी कार्ड')} />}
          {!w.pending && (reason == null ? (
            <button type="button" onClick={() => setReason('')} className="min-h-11 text-sm font-semibold text-slate-300 underline">{t('Entered by mistake? Remove', 'गलती से दर्ज? हटाएँ')}</button>
          ) : (
            <div className="space-y-2">
              <Field label={t('Why remove it?', 'क्यों हटाना है?')}><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
              <Button kind="plain" disabled={busy || !reason.trim()} onClick={() => { setBusy(true); void onRemove(w, reason).finally(() => setBusy(false)) }}>{t('Remove warranty', 'वारंटी हटाएँ')}</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function DoneBox({ title, text, onBack, accent = 'mnt', children }: { title: string; text: string; onBack: () => void; accent?: Accent; children?: ReactNode }) {
  const { t } = useLanguage()
  return (
    <div className="mx-auto max-w-lg space-y-4 py-6 text-center">
      <p aria-hidden className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-3xl font-bold text-on-accent">✓</p>
      <h1 role="status" className="text-2xl font-bold text-slate-100">{title}</h1>
      <p className="text-slate-300">{text}</p>
      {children}
      <Button accent={accent} onClick={onBack} className="w-full">{t('Back to the list', 'सूची पर वापस')}</Button>
    </div>
  )
}
