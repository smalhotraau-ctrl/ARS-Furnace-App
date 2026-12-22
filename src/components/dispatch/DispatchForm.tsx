import { useState } from 'react'
import { weighbridgeVariance, type DispatchLineDraft } from '../../types/dispatch'
import { BilingualText } from '../ui/BilingualText'
import { useLanguage } from '../../context/LanguageContext'
import { DispatchLineEditor, type HeatStockOption } from './DispatchLineEditor'

interface DispatchFormProps {
  options: HeatStockOption[]
  onSubmit: (values: {
    party_name: string
    invoice_no: string
    dispatch_date: string
    vehicle_no: string | null
    weighbridge_gross_kg: number
    weighbridge_tare_kg: number
    lines: DispatchLineDraft[]
  }) => Promise<void>
  onCancel?: () => void
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

// Supervisor, QA, and Plant Head can all create dispatch entries — widened from v1's
// supervisor-only design (03g §2, 03b).
export function DispatchForm({ options, onSubmit, onCancel }: DispatchFormProps) {
  const { t } = useLanguage()
  const [step, setStep] = useState(0)
  const [partyName, setPartyName] = useState('')
  const [invoiceNo, setInvoiceNo] = useState('')
  const [dispatchDate, setDispatchDate] = useState(todayIsoDate())
  const [lines, setLines] = useState<DispatchLineDraft[]>([])
  const [vehicleNo, setVehicleNo] = useState('')
  const [wbGross, setWbGross] = useState('')
  const [wbTare, setWbTare] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const stepOneValid = Boolean(partyName.trim() && invoiceNo.trim() && dispatchDate)
  const stepTwoValid = lines.length > 0
  const bookedKg = lines.reduce((sum, l) => sum + l.kg_dispatched, 0)
  const gross = Number(wbGross)
  const tare = Number(wbTare)
  const wbValid = wbGross.trim() !== '' && wbTare.trim() !== '' && gross > 0 && tare >= 0 && gross > tare
  const variance = wbValid
    ? weighbridgeVariance({ kg_dispatched: bookedKg, weighbridge_gross_kg: gross, weighbridge_tare_kg: tare })
    : null

  async function handleSave() {
    if (!stepOneValid || !stepTwoValid || !wbValid) return
    setSubmitting(true)
    try {
      await onSubmit({
        party_name: partyName.trim(),
        invoice_no: invoiceNo.trim(),
        dispatch_date: dispatchDate,
        vehicle_no: vehicleNo.trim().toUpperCase() || null,
        weighbridge_gross_kg: gross,
        weighbridge_tare_kg: tare,
        lines,
      })
      setVehicleNo('')
      setWbGross('')
      setWbTare('')
      setPartyName('')
      setInvoiceNo('')
      setDispatchDate(todayIsoDate())
      setLines([])
      setStep(0)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="space-y-5 rounded-2xl border border-slate-700 bg-slate-800/60 p-5">
      <BilingualText as="h2" en="New Dispatch" hi="नई डिस्पैच" className="text-xl font-bold text-slate-100" />

      <div className="flex gap-2">
        {[0, 1, 2].map((index) => (
          <div key={index} className={`h-2 flex-1 rounded-full ${step >= index ? 'bg-emerald-500' : 'bg-slate-700'}`} />
        ))}
      </div>

      {step === 0 && (
        <div className="space-y-4">
          <label className="block space-y-2">
            <BilingualText as="span" en="Party name *" hi="पार्टी का नाम" className="font-semibold text-slate-100" />
            <input
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
            />
          </label>
          <label className="block space-y-2">
            <BilingualText as="span" en="Invoice no *" hi="इनवॉइस नंबर" className="font-semibold text-slate-100" />
            <input
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
              className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
            />
          </label>
          <label className="block space-y-2">
            <BilingualText as="span" en="Vehicle no" hi="गाड़ी नंबर" className="font-semibold text-slate-100" />
            <input
              value={vehicleNo}
              onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
              placeholder="HR55AB1234"
              className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
            />
          </label>
          <label className="block space-y-2">
            <BilingualText as="span" en="Dispatch date *" hi="डिस्पैच तारीख" className="font-semibold text-slate-100" />
            <input
              type="date"
              value={dispatchDate}
              onChange={(e) => setDispatchDate(e.target.value)}
              className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
            />
          </label>
          <div className="flex gap-3">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="min-h-14 flex-1 rounded-xl border border-slate-600 text-lg font-semibold text-slate-100"
              >
                {t('Cancel', 'रद्द')}
              </button>
            )}
            <button
              type="button"
              disabled={!stepOneValid}
              onClick={() => setStep(1)}
              className="min-h-14 flex-1 rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent disabled:opacity-50"
            >
              {t('Next', 'आगे')}
            </button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-5">
          <DispatchLineEditor lines={lines} options={options} onChange={setLines} />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(0)}
              className="min-h-14 flex-1 rounded-xl border border-slate-600 text-lg font-semibold text-slate-100"
            >
              {t('Back', 'पीछे')}
            </button>
            <button
              type="button"
              disabled={!stepTwoValid}
              onClick={() => setStep(2)}
              className="min-h-14 flex-1 rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent disabled:opacity-50"
            >
              {t('Next: weighbridge', 'आगे: धर्म-कांटा')}
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <BilingualText as="h3" en="Big weighbridge (truck)" hi="बड़ा धर्म-कांटा (ट्रक)" className="text-lg font-bold text-slate-100" />
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-2">
              <BilingualText as="span" en="Gross kg *" hi="कुल वज़न किलो" className="font-semibold text-slate-100" />
              <input
                inputMode="decimal"
                value={wbGross}
                onChange={(e) => setWbGross(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('Weighbridge gross kg', 'धर्म-कांटा कुल किलो')}
                className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
              />
            </label>
            <label className="block space-y-2">
              <BilingualText as="span" en="Empty truck kg *" hi="खाली ट्रक किलो" className="font-semibold text-slate-100" />
              <input
                inputMode="decimal"
                value={wbTare}
                onChange={(e) => setWbTare(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('Weighbridge empty truck kg', 'धर्म-कांटा खाली ट्रक किलो')}
                className="w-full min-h-14 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg text-slate-100"
              />
            </label>
          </div>
          {wbGross.trim() !== '' && wbTare.trim() !== '' && !wbValid && (
            <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-red-200">
              {t('Gross must be more than the empty truck.', 'कुल वज़न खाली ट्रक से ज़्यादा होना चाहिए।')}
            </p>
          )}
          {variance && (
            <div className="rounded-xl border border-slate-600 bg-slate-900/60 p-4 text-slate-100">
              <p>
                {t('Weighbridge net', 'धर्म-कांटा नेट')}: <b>{variance.net.toLocaleString('en-IN')} kg</b> ·{' '}
                {t('Booked from heats', 'हीट से बुक')}: <b>{bookedKg.toLocaleString('en-IN')} kg</b>
              </p>
              <p className={Math.abs(variance.pct) > 0.5 ? 'font-bold text-amber-300' : 'text-emerald-300'}>
                {t('Difference', 'अंतर')}: {variance.diffKg > 0 ? '+' : ''}
                {variance.diffKg.toLocaleString('en-IN')} kg ({variance.pct > 0 ? '+' : ''}
                {variance.pct.toFixed(2)}%)
                {Math.abs(variance.pct) > 0.5
                  ? ` · ${t('Plant Manager and Admin will see this.', 'प्लांट मैनेजर और एडमिन देखेंगे।')}`
                  : ''}
              </p>
            </div>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-14 flex-1 rounded-xl border border-slate-600 text-lg font-semibold text-slate-100"
            >
              {t('Back', 'पीछे')}
            </button>
            <button
              type="button"
              disabled={!stepTwoValid || !wbValid || submitting}
              onClick={() => void handleSave()}
              className="min-h-14 flex-1 rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent disabled:opacity-50"
            >
              {t('Save Dispatch', 'डिस्पैच सहेजें')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
