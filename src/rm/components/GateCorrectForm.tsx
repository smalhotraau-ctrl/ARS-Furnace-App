import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import type { InwardEntry, OfficeChanges } from '../lib/rmInwardService'
import { partyLabel } from '../lib/rmMastersService'
import { ErrorBox, Field, SmallButton, formatKg, inputClass } from './rmUi'

interface GateCorrectFormProps {
  entry: InwardEntry
  parties: Array<{ id: string; name: string; gstin: string | null }>
  lineName: (line: InwardEntry['lines'][number]) => string
  onSave: (changes: OfficeChanges, reason: string) => Promise<void>
  onCancel: () => void
}

// The Gate corrects his own bill (until the Office has checked it). Only changed fields are sent;
// each is logged old -> new with the reason, and the Office sees it when checking the bill.
export function GateCorrectForm({ entry, parties, lineName, onSave, onCancel }: GateCorrectFormProps) {
  const { t } = useLanguage()
  const [partyId, setPartyId] = useState(entry.partyId)
  const [billNo, setBillNo] = useState(entry.billNo)
  const [vehicleNo, setVehicleNo] = useState(entry.vehicleNo ?? '')
  const [lines, setLines] = useState(
    entry.lines.map((l) => ({ id: l.id, kg: String(l.kg), rate: l.ratePerKg == null ? '' : String(l.ratePerKg) })),
  )
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function buildChanges(): OfficeChanges | string {
    const changes: OfficeChanges = {}
    if (partyId !== entry.partyId) changes.party_id = partyId
    if (billNo.trim() !== entry.billNo) changes.bill_no = billNo.trim()
    if ((vehicleNo.trim() || null) !== (entry.vehicleNo || null)) changes.vehicle_no = vehicleNo.trim()
    const lineChanges: NonNullable<OfficeChanges['lines']> = []
    for (const draft of lines) {
      const original = entry.lines.find((l) => l.id === draft.id)!
      const kg = Number(draft.kg)
      if (!(kg > 0)) return t('Kg must be more than 0.', 'किलो 0 से ज़्यादा होना चाहिए।')
      const rate = draft.rate.trim() === '' ? null : Number(draft.rate)
      if (rate != null && !(rate >= 0)) return t('Rate cannot be negative.', 'रेट माइनस नहीं हो सकता।')
      const change: NonNullable<OfficeChanges['lines']>[number] = { id: draft.id }
      if (kg !== original.kg) change.kg = kg
      if (rate !== original.ratePerKg) change.rate_per_kg = rate
      if (Object.keys(change).length > 1) lineChanges.push(change)
    }
    if (lineChanges.length) changes.lines = lineChanges
    if (Object.keys(changes).length === 0) return t('Nothing was changed.', 'कुछ नहीं बदला।')
    if (!reason.trim()) return t('Write a short reason, e.g. "typed wrong kg".', 'छोटा कारण लिखें, जैसे "किलो गलत लिखा"।')
    return changes
  }

  async function save() {
    const built = buildChanges()
    if (typeof built === 'string') return setError(built)
    if (!navigator.onLine) return setError(t('Correcting a bill needs internet. Try again when online.', 'बिल सुधारने के लिए इंटरनेट चाहिए।'))
    setBusy(true)
    setError(null)
    try {
      await onSave(built, reason.trim())
    } catch (err) {
      setError(readableError(err, t))
    }
    setBusy(false)
  }

  return (
    <div className="space-y-3 rounded-2xl border-2 border-sky-500/60 bg-slate-900/60 p-4">
      <h3 className="text-base font-semibold text-slate-100">{t('Correct this bill', 'यह बिल सुधारें')}</h3>
      <p className="text-xs text-slate-400">
        {t(
          'Change only what is wrong. The Commercial will see what you changed and why.',
          'सिर्फ़ जो गलत है वही बदलें। कमर्शियल देखेगा कि क्या और क्यों बदला।',
        )}
      </p>
      <Field label={t('Party', 'पार्टी')} htmlFor={`gc-party-${entry.id}`}>
        <select id={`gc-party-${entry.id}`} className={inputClass} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {partyLabel(p)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('Bill number', 'बिल नंबर')} htmlFor={`gc-bill-${entry.id}`}>
        <input id={`gc-bill-${entry.id}`} className={inputClass} value={billNo} onChange={(e) => setBillNo(e.target.value)} />
      </Field>
      <Field label={t('Vehicle number', 'गाड़ी नंबर')} htmlFor={`gc-veh-${entry.id}`}>
        <input id={`gc-veh-${entry.id}`} className={inputClass} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} />
      </Field>
      {lines.map((draft, i) => {
        const original = entry.lines[i]
        return (
          <div key={draft.id} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-700 p-3">
            <p className="col-span-2 text-sm font-semibold text-slate-200">
              {t('Line', 'लाइन')} {original.lineNo} · {lineName(original)}{' '}
              <span className="font-normal text-slate-400">({t('was', 'पहले')} {formatKg(original.kg)})</span>
            </p>
            <Field label={t('Kg', 'किलो')} htmlFor={`gc-kg-${draft.id}`}>
              <input
                id={`gc-kg-${draft.id}`}
                inputMode="decimal"
                className={inputClass}
                value={draft.kg}
                onChange={(e) => setLines((prev) => prev.map((x) => (x.id === draft.id ? { ...x, kg: e.target.value } : x)))}
              />
            </Field>
            <Field label={t('Rate ₹/kg', 'रेट ₹/किलो')} htmlFor={`gc-rate-${draft.id}`}>
              <input
                id={`gc-rate-${draft.id}`}
                inputMode="decimal"
                className={inputClass}
                value={draft.rate}
                onChange={(e) => setLines((prev) => prev.map((x) => (x.id === draft.id ? { ...x, rate: e.target.value } : x)))}
              />
            </Field>
          </div>
        )
      })}
      <Field label={t('Why? (required)', 'क्यों? (ज़रूरी)')} htmlFor={`gc-reason-${entry.id}`}>
        <input
          id={`gc-reason-${entry.id}`}
          className={inputClass}
          value={reason}
          placeholder={t('e.g. typed wrong kg', 'जैसे किलो गलत लिखा')}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="flex gap-2">
        <SmallButton onClick={onCancel} disabled={busy}>
          {t('Cancel', 'रद्द करें')}
        </SmallButton>
        <SmallButton primary onClick={() => void save()} disabled={busy}>
          {busy ? t('Saving…', 'सेव हो रहा है…') : t('Save correction', 'सुधार सेव करें')}
        </SmallButton>
      </div>
    </div>
  )
}
