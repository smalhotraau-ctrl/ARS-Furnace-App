import { useState } from 'react'
import type { Heat } from '../../types/heat'
import { NumberPadSheet } from './NumberPadSheet'
import { useLanguage } from '../../context/LanguageContext'

// Bottom of the heat screen: how many furnace operators worked on this heat (usually 6-7).
// The Supervisor enters or changes it; it prints on the heat sheet under Man Power / Crew.
export function OperatorsCard({
  heat,
  canEdit,
  remind,
  onSave,
}: {
  heat: Heat
  canEdit: boolean
  /** Cycle complete and still empty: show it as a reminder. */
  remind: boolean
  onSave: (count: number) => Promise<void>
}) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [entry, setEntry] = useState('')
  const [saving, setSaving] = useState(false)
  const count = heat.operator_count ?? null
  const n = Number(entry)
  const valid = entry !== '' && Number.isInteger(n) && n >= 1 && n <= 50

  return (
    <>
      <button
        type="button"
        disabled={!canEdit}
        onClick={() => {
          setEntry(count != null ? String(count) : '')
          setOpen(true)
        }}
        className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left disabled:cursor-default ${
          remind && count == null ? 'border-amber-500/60 bg-amber-950/30' : 'border-slate-700 bg-slate-800/60'
        }`}
      >
        <span>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {t('Furnace operators on this heat', 'इस हीट पर फर्नेस ऑपरेटर')}
          </span>
          <span className="block text-lg font-extrabold text-slate-100">
            {count != null
              ? `👷 ${count}`
              : canEdit
                ? <span className={`text-base font-bold ${remind ? 'text-amber-200' : 'text-slate-300'}`}>{t('+ Add number', '+ संख्या जोड़ें')}</span>
                : '—'}
          </span>
        </span>
        {canEdit && count != null && <span className="text-sm font-semibold text-slate-300">{t('Change', 'बदलें')}</span>}
      </button>

      {open && (
        <NumberPadSheet
          title={t('Furnace operators on this heat', 'इस हीट पर फर्नेस ऑपरेटर')}
          subtitle={t('How many operators / labour worked on this heat?', 'इस हीट पर कितने ऑपरेटर / लेबर ने काम किया?')}
          unit={t('people', 'लोग')}
          value={entry}
          onChange={(next) => setEntry(next.replace('.', ''))}
          canSave={valid}
          saving={saving}
          saveLabel={t('Save', 'सेव करें')}
          onClose={() => setOpen(false)}
          onSave={async () => {
            setSaving(true)
            try {
              await onSave(n)
              setOpen(false)
            } finally {
              setSaving(false)
            }
          }}
        />
      )}
    </>
  )
}
