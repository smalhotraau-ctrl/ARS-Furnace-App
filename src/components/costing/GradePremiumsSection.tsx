import { useEffect, useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { CostingNumber, money } from './CostingInputs'

// Premium over the current scrap rate, one per grade. The Owner sets it; every new costing
// sheet for that grade uses it (selling price = current rate + premium). Plant Head sees it and
// can request a different premium on a sheet, which the Owner approves.
export function GradePremiumsSection({
  grades,
  premiums,
  canEdit,
  onSave,
}: {
  grades: string[]
  premiums: Map<string, number>
  canEdit: boolean
  onSave: (changes: Array<{ grade: string; premium: number | null }>) => Promise<void>
}) {
  const { t } = useLanguage()
  const [form, setForm] = useState<Record<string, number | null>>({})
  const [saving, setSaving] = useState(false)
  useEffect(() => setForm(Object.fromEntries(grades.map((g) => [g, premiums.get(g) ?? null]))), [grades, premiums])

  const changes = grades
    .filter((g) => (form[g] ?? null) !== (premiums.get(g) ?? null))
    .map((g) => ({ grade: g, premium: form[g] ?? null }))

  return (
    <section className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900/50 p-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{t('Premium by grade', 'ग्रेड वार प्रीमियम')}</h2>
        <p className="text-sm text-slate-400">
          {canEdit
            ? t(
                '₹/kg over the day’s scrap rate. Every new costing sheet for the grade uses it. Plant Manager can request a different premium on a sheet; you approve it.',
                'दिन के स्क्रैप भाव से ऊपर ₹/kg। उस ग्रेड की हर नई शीट में लगेगा। प्लांट मैनेजर किसी शीट पर अलग प्रीमियम माँग सकते हैं; आप स्वीकृत करें।',
              )
            : t(
                'Set by the Admin. To use a different premium on a sheet, open the sheet and request it.',
                'एडमिन तय करते हैं। किसी शीट पर अलग प्रीमियम के लिए शीट खोलकर अनुरोध करें।',
              )}
        </p>
      </div>
      {grades.length === 0 ? (
        <p className="text-sm text-slate-400">{t('No grades yet.', 'अभी कोई ग्रेड नहीं।')}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {grades.map((g) => (
            <li key={g} className="flex items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3">
              <span className="font-bold text-slate-100">{g}</span>
              {canEdit ? (
                <CostingNumber
                  tone="blue"
                  width="w-24"
                  ariaLabel={`Premium for ${g}`}
                  value={form[g] ?? null}
                  onChange={(v) => setForm((prev) => ({ ...prev, [g]: v }))}
                />
              ) : (
                <span className={premiums.has(g) ? 'font-semibold text-slate-100' : 'text-sm text-amber-300'}>
                  {premiums.has(g) ? money(premiums.get(g)) : t('Not set', 'तय नहीं')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <button
          type="button"
          disabled={saving || changes.length === 0}
          onClick={async () => {
            setSaving(true)
            try {
              await onSave(changes)
            } finally {
              setSaving(false)
            }
          }}
          className="min-h-11 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-on-accent disabled:opacity-50"
        >
          {saving ? t('Saving…', 'सेव हो रहा है…') : t('Save premiums', 'प्रीमियम सेव करें')}
        </button>
      )}
    </section>
  )
}
