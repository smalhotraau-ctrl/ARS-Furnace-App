import { useState } from 'react'
import type { BatchPlan } from '../../types/batchPlan'
import type { FurnaceOption } from '../../types/batchPlan'
import { BilingualText } from '../ui/BilingualText'
import { useLanguage } from '../../context/LanguageContext'
import { Chip } from './NumberPadSheet'
import { heatNoFromNumber } from '../../lib/heatNumber'

interface StartHeatFormProps {
  furnaces: FurnaceOption[]
  batchPlans: BatchPlan[]
  gradeCodes: string[]
  // furnace code → heat no of the heat still running on it (only one active heat per furnace)
  busyFurnaces: Map<string, string>
  disabled?: boolean
  /** Furnace picked already (e.g. tapped on the dashboard). */
  initialFurnace?: string
  /** Next automatic heat number for a furnace, shown for the Supervisor to confirm or change. */
  suggestHeatNo: (furnaceCode: string) => Promise<string | null>
  onStart: (values: {
    furnace_code: string
    grade_code: string
    batch_plan_id: string | null
    customer: string | null
    fuel_reading: number | null
    emergency: boolean
    heat_no?: string | null
  }) => Promise<{ error?: string }>
}

export function StartHeatForm({
  furnaces,
  batchPlans,
  gradeCodes,
  busyFurnaces,
  disabled = false,
  initialFurnace = '',
  suggestHeatNo,
  onStart,
}: StartHeatFormProps) {
  const { t } = useLanguage()
  const [furnaceCode, setFurnaceCode] = useState(initialFurnace)
  const [batchPlanId, setBatchPlanId] = useState('')
  const [gradeCode, setGradeCode] = useState('')
  const [customer, setCustomer] = useState('')
  const [showCustomer, setShowCustomer] = useState(false)
  const [showEmergency, setShowEmergency] = useState(false)
  const [emergencyAck, setEmergencyAck] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  // Confirm step: suggested heat number, editable before the heat starts.
  // value = only the number part; the prefix (furnace, month, year) is fixed, e.g. CL26-.
  const [confirmNo, setConfirmNo] = useState<{ suggested: string; prefix: string; value: string } | null>(null)
  const typedNo = confirmNo ? heatNoFromNumber(confirmNo.prefix, confirmNo.value) : null

  const filteredPlans = batchPlans.filter((p) => gradeCode && p.grade_code === gradeCode)

  function handlePlanChange(planId: string) {
    setBatchPlanId(planId)
    const plan = batchPlans.find((p) => p.id === planId)
    if (plan) setGradeCode(plan.grade_code)
  }

  function handleGradeChange(nextGrade: string) {
    setGradeCode(nextGrade)
    setConfirmNo(null)
    const plan = batchPlans.find((p) => p.id === batchPlanId)
    if (plan && nextGrade && plan.grade_code !== nextGrade) setBatchPlanId('')
  }

  // First tap on Start: show the suggested number so the Supervisor can match it to the heat sheet.
  async function askHeatNo() {
    if (!furnaceCode || !gradeCode) {
      setError(t('Furnace and grade are required.', 'फर्नेस और ग्रेड चुनें।'))
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const suggested = await suggestHeatNo(furnaceCode)
      if (!suggested) setError(t('Furnace has no heat code letter configured.', 'इस फर्नेस का हीट कोड अक्षर सेट नहीं है।'))
      else {
        const prefix = suggested.slice(0, suggested.lastIndexOf('-') + 1)
        setConfirmNo({ suggested, prefix, value: suggested.slice(prefix.length) })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not get the next heat number.', 'अगला हीट नंबर नहीं मिला।'))
    }
    setSubmitting(false)
  }

  async function handleSubmit(emergency: boolean) {
    if (!furnaceCode || !gradeCode) {
      setError('Furnace and grade are required.')
      return
    }
    if (emergency && !emergencyAck) {
      setError('Acknowledge emergency start to continue.')
      return
    }

    setSubmitting(true)
    setError(null)
    const result = await onStart({
      furnace_code: furnaceCode,
      grade_code: gradeCode,
      batch_plan_id: batchPlanId || null,
      customer: customer.trim() || null,
      fuel_reading: null,
      emergency,
      heat_no: emergency ? null : typedNo,
    })
    if (result.error) {
      const taken = result.error.match(/^Heat number (.+) is already used/)
      setError(taken ? t(result.error, `हीट नंबर ${taken[1]} पहले से किसी और हीट का है।`) : result.error)
    } else {
      setConfirmNo(null)
      setFurnaceCode('')
      setBatchPlanId('')
      setGradeCode('')
      setCustomer('')
      setShowCustomer(false)
      setShowEmergency(false)
      setEmergencyAck(false)
    }
    setSubmitting(false)
  }

  const online = navigator.onLine

  return (
    <section className="space-y-4 rounded-2xl border border-slate-700 bg-slate-800/60 p-5">
      <BilingualText
        as="h2"
        en="Start New Heat"
        hi="नई हीट शुरू करें"
        className="text-xl font-bold text-slate-100"
      />
      <p className="text-sm text-slate-400">
        {t('You confirm the heat number after tapping Start.', 'स्टार्ट दबाने के बाद हीट नंबर की पुष्टि करें।')}
      </p>

      <div className="space-y-2">
        <BilingualText as="p" en="Furnace" hi="फर्नेस" className="font-semibold" />
        <div className="grid grid-cols-3 gap-2">
          {furnaces.map((f) => {
            const busyWith = busyFurnaces.get(f.code)
            const selected = furnaceCode === f.code
            return (
              <button
                key={f.code}
                type="button"
                disabled={disabled || Boolean(busyWith)}
                onClick={() => {
                  setFurnaceCode(f.code)
                  setConfirmNo(null)
                }}
                className={`flex min-h-[72px] flex-col items-center justify-center rounded-2xl border-2 px-1 ${
                  busyWith
                    ? 'cursor-not-allowed border-slate-800 bg-slate-900 text-slate-500'
                    : selected
                      ? 'border-emerald-500 bg-emerald-500 text-on-accent'
                      : 'border-slate-600 bg-slate-800 text-slate-100'
                }`}
              >
                <span className="text-lg font-extrabold">{f.code}</span>
                <span className="text-xs">{busyWith ? `${t('Busy', 'व्यस्त')} · ${busyWith}` : t('Free', 'खाली')}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-2">
        <BilingualText as="p" en="Grade" hi="ग्रेड" className="font-semibold" />
        <div className="flex flex-wrap gap-2">
          {[...gradeCodes, ...(gradeCode && !gradeCodes.includes(gradeCode) ? [gradeCode] : [])].map((code) => (
            <Chip key={code} selected={gradeCode === code} onClick={() => handleGradeChange(code)}>
              {code}
            </Chip>
          ))}
        </div>
      </div>

      {gradeCode && (
        <div className="space-y-2">
          <BilingualText as="p" en="Batch plan (optional)" hi="बैच योजना (वैकल्पिक)" className="font-semibold" />
          <div className="flex flex-wrap gap-2">
            <Chip selected={!batchPlanId} onClick={() => setBatchPlanId('')}>
              {t('No plan', 'कोई योजना नहीं')}
            </Chip>
            {filteredPlans.map((p) => (
              <Chip key={p.id} selected={batchPlanId === p.id} onClick={() => handlePlanChange(p.id)}>
                {t('Plan', 'योजना')} · {new Date(p.plan_date).toLocaleDateString([], { day: 'numeric', month: 'short' })}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {showCustomer ? (
        <label className="block space-y-2">
          <BilingualText as="span" en="Customer (optional)" hi="ग्राहक (वैकल्पिक)" className="font-semibold" />
          <input
            value={customer}
            disabled={disabled}
            onChange={(e) => setCustomer(e.target.value)}
            className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-4 text-lg"
          />
        </label>
      ) : (
        <button type="button" onClick={() => setShowCustomer(true)} className="min-h-11 self-start text-left text-sm font-semibold text-sky-300">
          + {t('Add customer (optional)', 'ग्राहक जोड़ें (वैकल्पिक)')}
        </button>
      )}

      <p className="rounded-xl bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
        {t('Fuel used is entered when the heat finishes (Fuel button on the heat).', 'ईंधन हीट खत्म होने पर डालें (हीट पर ईंधन बटन)।')}
      </p>

      {error && (
        <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-red-200">{error}</p>
      )}

      {online && confirmNo ? (
        <div className="space-y-3 rounded-2xl border-2 border-emerald-500/60 bg-slate-900/60 p-4">
          <BilingualText as="p" en="Heat number" hi="हीट नंबर" className="font-semibold" />
          <div className="flex items-center gap-2">
            <span className="text-2xl font-extrabold tracking-wide text-emerald-300">{confirmNo.prefix}</span>
            <input
              value={confirmNo.value}
              disabled={submitting}
              inputMode="numeric"
              maxLength={3}
              onChange={(e) => {
                setConfirmNo({ ...confirmNo, value: e.target.value.replace(/\D/g, '').slice(0, 3) })
                setError(null)
              }}
              aria-label={t('Heat number (only the number part)', 'हीट नंबर (सिर्फ़ नंबर)')}
              className="min-h-14 w-28 rounded-xl border border-slate-600 bg-slate-800 px-4 text-2xl font-extrabold tracking-wide text-emerald-300"
            />
          </div>
          <p className="text-sm text-slate-300">
            {t(
              'Check the number matches your heat sheet. Change only the number if needed.',
              'देखें कि नंबर आपकी हीट शीट से मिलता है। ज़रूरत हो तो सिर्फ़ नंबर बदलें।',
            )}
          </p>
          {typedNo && typedNo !== confirmNo.suggested && (
            <p className="rounded-xl bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
              {t(
                `Changed from ${confirmNo.suggested}. Plant Manager will see this change.`,
                `${confirmNo.suggested} से बदला गया। प्लांट मैनेजर यह बदलाव देखेंगे।`,
              )}
            </p>
          )}
          <button
            type="button"
            disabled={disabled || submitting || !typedNo}
            onClick={() => void handleSubmit(false)}
            className="min-h-14 w-full rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent disabled:opacity-50"
          >
            {typedNo ? t(`Start heat ${typedNo}`, `हीट ${typedNo} शुरू करें`) : t('Enter the heat number', 'हीट नंबर डालें')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => setConfirmNo(null)}
            className="min-h-11 w-full text-sm font-semibold text-slate-400 underline underline-offset-4"
          >
            {t('Back', 'वापस')}
          </button>
        </div>
      ) : online ? (
        <button
          type="button"
          disabled={disabled || submitting}
          onClick={() => void askHeatNo()}
          className="min-h-14 w-full rounded-xl bg-emerald-500 text-lg font-semibold text-on-accent disabled:opacity-50"
        >
          {t('Start Heat', 'हीट शुरू करें')}
        </button>
      ) : (
        <div className="space-y-3">
          {!showEmergency ? (
            <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-amber-200">
              {t('Connection required to start a heat', 'कनेक्शन आवश्यक')}
            </p>
          ) : null}
          {!showEmergency ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setShowEmergency(true)}
              className="min-h-14 w-full rounded-xl border border-amber-500/50 bg-amber-950/40 text-lg font-semibold text-amber-200"
            >
              Emergency Start — No Connection
            </button>
          ) : (
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-950/20 p-4">
              <BilingualText
                en="Emergency offline start uses a placeholder code until sync."
                hi="आपातकालीन ऑफलाइन शुरुआत में placeholder कोड लगेगा।"
                className="text-sm text-amber-100"
              />
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={emergencyAck}
                  onChange={(e) => setEmergencyAck(e.target.checked)}
                  className="mt-1 h-5 w-5"
                />
                <BilingualText
                  en="I acknowledge emergency start without connection"
                  hi="मैं बिना कनेक्शन आपातकालीन शुरुआत स्वीकार करता/करती हूँ"
                  className="text-sm"
                />
              </label>
              <button
                type="button"
                disabled={disabled || submitting || !emergencyAck}
                onClick={() => void handleSubmit(true)}
                className="min-h-14 w-full rounded-xl bg-amber-500 text-lg font-semibold text-on-accent disabled:opacity-50"
              >
                {t('Confirm Emergency Start', 'पुष्टि करें')}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
