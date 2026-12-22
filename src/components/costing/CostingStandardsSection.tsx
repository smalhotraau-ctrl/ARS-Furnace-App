import { useEffect, useState } from 'react'
import type { CostingStandards } from '../../lib/costingSheetService'
import { CostingNumber } from './CostingInputs'
import { useLanguage } from '../../context/LanguageContext'

type Field = Exclude<keyof CostingStandards, 'updated_at'>

// Plant-wide costing standards (blue in the Excel). Pre-fill each new Batch Costing Sheet;
// changing them here never alters a sheet that was already saved.
export function CostingStandardsSection({
  standards,
  onSave,
}: {
  standards: CostingStandards
  onSave: (next: CostingStandards) => Promise<void>
}) {
  const { t } = useLanguage()
  const [form, setForm] = useState(standards)
  const [saving, setSaving] = useState(false)
  useEffect(() => setForm(standards), [standards])

  const groups: Array<{ title: string; fields: Array<[Field, string]> }> = [
    {
      title: t('Process cost — standard ₹ per kg of output', 'प्रक्रिया लागत — मानक ₹ प्रति किलो आउटपुट'),
      fields: [
        ['manpower_per_kg', t('Manpower', 'मैनपावर')],
        ['consumables_per_kg', t('Consumables', 'उपभोग्य')],
        ['electrical_per_kg', t('Electrical', 'बिजली')],
        ['transport_per_kg', t('Transport', 'परिवहन')],
      ],
    },
    {
      title: t('Targets — ₹ per kg of output', 'लक्ष्य — ₹ प्रति किलो आउटपुट'),
      fields: [
        ['fuel_target_per_kg', t('Fuel', 'ईंधन')],
        ['manpower_target_per_kg', t('Manpower', 'मैनपावर')],
        ['consumables_target_per_kg', t('Consumables', 'उपभोग्य')],
        ['electrical_target_per_kg', t('Electrical', 'बिजली')],
        ['transport_target_per_kg', t('Transport', 'परिवहन')],
      ],
    },
    {
      title: t('Fuel rates', 'ईंधन दरें'),
      fields: [
        ['lshs_rate_per_litre', t('LSHS ₹ per litre', 'LSHS ₹ प्रति लीटर')],
        ['png_rate_per_scm', t('PNG ₹ per SCM', 'PNG ₹ प्रति SCM')],
      ],
    },
    {
      title: t('Sale value credited to cost', 'लागत में घटाया बिक्री मूल्य'),
      fields: [
        ['good_dross_credit_per_kg', t('Good dross ₹/kg', 'अच्छा ड्रॉस ₹/kg')],
        ['mix_dross_credit_per_kg', t('Mix / MGR dross ₹/kg', 'मिक्स / MGR ड्रॉस ₹/kg')],
        ['iron_credit_per_kg', t('Iron ₹/kg', 'आयरन ₹/kg')],
      ],
    },
    {
      title: t('Admin alert', 'एडमिन अलर्ट'),
      fields: [['output_variance_alert_pct', t('Alert when output % differs from expected by more than (%)', 'आउटपुट % अपेक्षित से इतने % से अधिक अलग हो तो अलर्ट')]],
    },
  ]

  async function save() {
    setSaving(true)
    try {
      await onSave(form)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{t('Costing standards', 'कॉस्टिंग मानक')}</h2>
        <p className="text-sm text-slate-400">
          {t(
            'These pre-fill every new batch sheet. The Plant Manager can still change them inside a sheet for that batch only.',
            'ये हर नई बैच शीट में पहले से भरते हैं। प्लांट मैनेजर शीट में केवल उस बैच के लिए बदल सकते हैं।',
          )}
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title} className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/50 p-4">
            <h3 className="font-semibold text-slate-100">{g.title}</h3>
            {g.fields.map(([field, label]) => (
              <label key={field} className="flex items-center justify-between gap-3 text-sm text-slate-200">
                <span>{label}</span>
                <CostingNumber
                  tone="blue"
                  ariaLabel={label}
                  value={form[field] as number | null}
                  onChange={(v) => setForm((f) => ({ ...f, [field]: v }))}
                />
              </label>
            ))}
          </div>
        ))}
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className="min-h-12 rounded-xl bg-emerald-500 px-6 text-base font-bold text-on-accent disabled:opacity-50"
      >
        {saving ? t('Saving…', 'सेव हो रहा है…') : t('Save standards', 'मानक सेव करें')}
      </button>
    </section>
  )
}
