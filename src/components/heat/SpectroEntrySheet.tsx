import { useMemo, useState } from 'react'
import type { GradeSpecRow } from '../../types/batchPlan'
import type { ReportType } from '../../types/spectro'
import { buildCompositionEntries } from '../../lib/spectroCalc'
import { NumberPadSheet } from './NumberPadSheet'
import { useLanguage } from '../../context/LanguageContext'

const pretty = (el: string) => el.charAt(0).toUpperCase() + el.slice(1).toLowerCase()
const range = (min: number, max: number) => (min > 0 ? `${min}–${max}` : `max ${max}`)

// Supervisor records a Spectro report from the heat screen (owner decision, Dec 2026): Process
// after Melting, Final before Casting. One row per element of the heat's grade; tap a row and
// type the % from the spectro slip. Green = inside the grade range, red = outside.
export function SpectroEntrySheet({
  heatNo,
  gradeCode,
  gradeSpecs,
  defaultType,
  onSave,
  onClose,
}: {
  heatNo: string
  gradeCode: string
  gradeSpecs: GradeSpecRow[]
  defaultType: ReportType
  onSave: (report: { report_type: ReportType; composition: ReturnType<typeof buildCompositionEntries> }) => Promise<void>
  onClose: () => void
}) {
  const { t } = useLanguage()
  const specs = useMemo(() => gradeSpecs.filter((s) => s.active && s.grade_code === gradeCode), [gradeSpecs, gradeCode])
  const [type, setType] = useState<ReportType>(defaultType)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [sel, setSel] = useState(specs[0]?.element ?? '')
  const [saving, setSaving] = useState(false)
  const selSpec = specs.find((s) => s.element === sel)
  const missing = specs.filter((s) => !(vals[s.element] ?? '').trim()).length

  const status = (el: string, min: number, max: number) => {
    const v = Number(vals[el])
    if (!(vals[el] ?? '').trim() || !Number.isFinite(v)) return null
    return v < min || v > max ? 'bad' : 'ok'
  }

  if (specs.length === 0) {
    return (
      <NumberPadSheet
        title={t('Spectro report', 'स्पेक्ट्रो रिपोर्ट')}
        unit="%"
        value=""
        onChange={() => {}}
        onSave={() => {}}
        canSave={false}
        saveLabel={t('Save report', 'रिपोर्ट सेव करें')}
        onClose={onClose}
      >
        <p className="text-sm text-amber-200">
          {t(
            `Grade ${gradeCode} has no element ranges yet. Ask the Plant Manager to add them in Master Admin → Grade Specs.`,
            `ग्रेड ${gradeCode} की तत्व सीमाएँ अभी नहीं हैं। प्लांट मैनेजर से Master Admin → Grade Specs में जुड़वाएँ।`,
          )}
        </p>
      </NumberPadSheet>
    )
  }

  return (
    <NumberPadSheet
      title={`${t('Spectro report', 'स्पेक्ट्रो रिपोर्ट')} · ${heatNo}`}
      subtitle={selSpec ? `${pretty(sel)} · ${t('range', 'सीमा')} ${range(selSpec.min_pct, selSpec.max_pct)} %` : undefined}
      unit="%"
      value={vals[sel] ?? ''}
      onChange={(next) => setVals((prev) => ({ ...prev, [sel]: next }))}
      canSave={missing === 0}
      saving={saving}
      saveLabel={missing > 0 ? t(`Fill ${missing} more`, `${missing} और भरें`) : t('Save report', 'रिपोर्ट सेव करें')}
      onClose={onClose}
      onSave={async () => {
        setSaving(true)
        try {
          await onSave({ report_type: type, composition: buildCompositionEntries(gradeSpecs, gradeCode, vals) })
        } finally {
          setSaving(false)
        }
      }}
    >
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-900/60 p-1">
        {(['process', 'final'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setType(k)}
            className={`min-h-11 rounded-lg text-sm font-bold ${type === k ? 'bg-emerald-500 text-on-accent' : 'text-slate-300'}`}
          >
            {k === 'process' ? t('Process', 'प्रोसेस') : t('Final', 'फाइनल')}
          </button>
        ))}
      </div>
      <div className="max-h-[34vh] space-y-1.5 overflow-y-auto pt-1">
        {specs.map((s) => {
          const st = status(s.element, s.min_pct, s.max_pct)
          return (
            <button
              key={s.element}
              type="button"
              onClick={() => setSel(s.element)}
              className={`grid w-full grid-cols-[3rem_minmax(0,1fr)_4.5rem_1.25rem] items-center gap-2 rounded-xl border bg-slate-800/60 px-3 py-2 text-left ${
                sel === s.element ? 'border-2 border-emerald-500' : 'border-slate-700'
              }`}
            >
              <span className="font-extrabold text-slate-100">{pretty(s.element)}</span>
              <span className="text-xs text-slate-400">{range(s.min_pct, s.max_pct)} %</span>
              <span className="text-right text-lg font-extrabold tabular-nums text-slate-100">
                {(vals[s.element] ?? '') || <span className="text-sm font-semibold text-slate-500">{t('tap', 'दबाएँ')}</span>}
              </span>
              <span className={`text-center font-extrabold ${st === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>
                {st === 'ok' ? '✓' : st === 'bad' ? '✗' : ''}
              </span>
            </button>
          )
        })}
      </div>
    </NumberPadSheet>
  )
}
