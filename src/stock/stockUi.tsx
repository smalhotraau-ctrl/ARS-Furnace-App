import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { readableError } from '../lib/errorMessage'
import { Alert, Button, Chip, formatDay, formatWhen, inputClass, useNames } from '../mnt/components/mntUi'
import { SavedPhoto } from '../mnt/components/passUi'
import { dayIst } from '../mnt/lib/mntLogic'
import type { MntData } from '../mnt/lib/mntTypes'
import { fmtQty, gap, parseQty } from './stockLogic'
import { takeBack } from './stockService'
import type { Decision, StockEvent, StockItem } from './stockTypes'

export function BackLink({ onBack }: { onBack: () => void }) {
  const { t } = useLanguage()
  return <button type="button" onClick={onBack} className="min-h-11 font-semibold text-purple-300">‹ {t('Stock', 'स्टॉक')}</button>
}

export function useItemName() {
  const { t } = useLanguage()
  return (i: StockItem) => t(i.name, i.nameHi)
}

export function useDecisionLabel() {
  const { t } = useLanguage()
  return (d: Decision) => ({
    used: t('Used, but not written', 'इस्तेमाल हुआ, लिखा नहीं'),
    damaged: t('Spilled or damaged', 'गिरा या खराब हुआ'),
    recount: t('Count again', 'फिर गिनें'),
    loss: t('Recorded as loss', 'नुकसान दर्ज'),
  })[d]
}

export function NumberInput({ value, onChange, label, unit }: { value: string; onChange: (v: string) => void; label: string; unit?: string }) {
  return (
    <span className="flex items-center gap-2">
      <input className={inputClass} inputMode="decimal" value={value} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      {unit && <span className="shrink-0 font-semibold text-slate-200">{unit}</span>}
    </span>
  )
}

/** One line of the stock book. An issue can be taken back; the line itself never changes. */
export function Movement({ event: e, mnt, showItem }: { event: StockEvent; mnt: MntData | null; showItem?: boolean }) {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const names = useNames(mnt)
  const decision = useDecisionLabel()
  const [open, setOpen] = useState(false)
  const [qty, setQty] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const left = (e.qty ?? 0) - (e.back ?? 0)
  const amount = e.qty == null ? `${fmtQty(e.boughtQty ?? 0)} ${e.boughtUnit ?? ''}` : `${fmtQty(e.qty)} ${e.unit}`
  const place = e.machine ? names.machine(e.machine) : ''
  const diff = gap(e)
  const used = e.tank && e.expected != null && e.qty != null ? e.expected - e.qty : null

  const title = {
    issue: t(`Given out: ${amount}`, `दिया: ${amount}`),
    came_back: t(`Came back unused: ${amount}`, `बचा वापस आया: ${amount}`),
    mistake: t(`Mistake corrected: ${amount}`, `गलती ठीक की: ${amount}`),
    receipt: t(`Received at the gate: ${amount}`, `गेट पर आया: ${amount}`),
    count: e.tank ? t(`Tank reading: ${amount}`, `टैंक रीडिंग: ${amount}`) : t(`Counted: ${amount}`, `गिना: ${amount}`),
  }[e.kind]
  const detail = [
    e.kind === 'issue' || e.kind === 'came_back' || e.kind === 'mistake' ? [place, e.ticketNo, e.takenBy].filter(Boolean).join(' · ') : '',
    e.kind === 'receipt' ? [e.docNo, e.boughtUnit && e.qty != null && e.boughtUnit !== e.unit ? `${fmtQty(e.boughtQty ?? 0)} ${e.boughtUnit}` : ''].filter(Boolean).join(' · ') : '',
  ].filter(Boolean).join(' · ')

  function submit(kind: 'came_back' | 'mistake') {
    setError(null)
    const n = kind === 'mistake' ? left : parseQty(qty)
    if (n == null || n <= 0) return setError(t('Write how much came back.', 'कितना वापस आया लिखें।'))
    if (n > left) return setError(t(`Only ${fmtQty(left)} ${e.unit} can come back.`, `सिर्फ़ ${fmtQty(left)} ${e.unit} वापस आ सकता है।`))
    setBusy(true)
    try {
      takeBack(user!, e, kind, n)
      setOpen(false)
      setQty('')
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }

  return (
    <li className="space-y-1 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words font-bold text-slate-100">{showItem ? `${e.name} · ` : ''}{title}</p>
        {e.pending && <Chip tone="grey">{t('Not uploaded yet', 'अभी अपलोड नहीं हुआ')}</Chip>}
      </div>
      {detail && <p className="break-words text-slate-200">{detail}</p>}
      {used != null && (used >= 0 ? <p className="text-slate-200">{t(`Used since the last reading: ${fmtQty(used)} ${e.unit}`, `पिछली रीडिंग से खपत: ${fmtQty(used)} ${e.unit}`)}</p>
        : <p className="text-amber-200">{t(`${fmtQty(-used)} ${e.unit} more than possible: check the reading, or a tanker is not entered at the gate.`, `${fmtQty(-used)} ${e.unit} ज़्यादा: रीडिंग जाँचें, या टैंकर गेट पर दर्ज नहीं।`)}</p>)}
      {diff != null && diff !== 0 && (diff < 0
        ? <p className="text-red-300">{t(`Should have been ${fmtQty(e.expected ?? 0)}: ${fmtQty(-diff)} ${e.unit} short`, `होना चाहिए था ${fmtQty(e.expected ?? 0)}: ${fmtQty(-diff)} ${e.unit} कम`)}{e.decision ? ` · ${decision(e.decision)}` : ''}</p>
        : <p className="text-amber-200">{t(`Should have been ${fmtQty(e.expected ?? 0)}: ${fmtQty(diff)} ${e.unit} more`, `होना चाहिए था ${fmtQty(e.expected ?? 0)}: ${fmtQty(diff)} ${e.unit} ज़्यादा`)}</p>)}
      {e.replaced && <p className="text-sm text-slate-300">{t('Counted again later: that count stands.', 'बाद में फिर गिना: वही गिनती मान्य है।')}</p>}
      {e.kind === 'receipt' && e.qty == null && <p className="text-amber-200">{t('Not added to stock yet: the units have to be matched first.', 'अभी स्टॉक में नहीं जुड़ा: पहले यूनिट मिलानी है।')}</p>}
      {e.kind === 'issue' && (e.back ?? 0) > 0 && <p className="text-sm text-slate-300">{t(`Taken back: ${fmtQty(e.back ?? 0)} ${e.unit}`, `वापस लिया: ${fmtQty(e.back ?? 0)} ${e.unit}`)}</p>}
      <p className="text-sm text-slate-400">{e.night ? t(`Night of ${formatDay(dayIst(e.at), language)}, by Security · entered by`, `${formatDay(dayIst(e.at), language)} की रात, सिक्योरिटी ने दिया · दर्ज किया`) : `${formatWhen(e.at, language)} ·`} {e.by}</p>
      {e.photo && <SavedPhoto path={e.photo} label={t('Photo of the reading', 'रीडिंग की फ़ोटो')} />}
      {e.kind === 'issue' && left > 0 && !open && <button type="button" className="min-h-11 text-sm font-semibold text-slate-200 underline" onClick={() => setOpen(true)}>{t('Came back or wrong entry', 'वापस आया या गलत एंट्री')}</button>}
      {open && (
        <div className="space-y-2 border-t border-slate-700 pt-2">
          <NumberInput label={t('How much came back unused?', 'कितना बचा वापस आया?')} value={qty} onChange={setQty} unit={e.unit} />
          {error && <Alert tone="red">{error}</Alert>}
          <Button kind="plain" className="w-full" disabled={busy} onClick={() => submit('came_back')}>{t('This much came back unused', 'इतना बचा वापस आया')}</Button>
          <Button kind="plain" className="w-full" disabled={busy} onClick={() => submit('mistake')}>{t('Wrong entry: cancel all of it', 'गलत एंट्री: पूरी रद्द करें')}</Button>
          <button type="button" className="min-h-11 text-sm font-semibold text-slate-300 underline" onClick={() => setOpen(false)}>{t('Close', 'बंद करें')}</button>
        </div>
      )}
    </li>
  )
}
