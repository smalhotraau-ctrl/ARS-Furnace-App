import { useLanguage } from '../../context/LanguageContext'
import type { ActiveApp } from '../../rm/lib/rmAccess'

// "Furnace | Raw Material" switch for logins that may open both apps (Owner now, Plant Head at
// go-live). Floor users never see it: each of them belongs to one app only.
export function AppSwitch({ active, onChange }: { active: ActiveApp; onChange: (app: ActiveApp) => void }) {
  const { t } = useLanguage()
  const options: { id: ActiveApp; en: string; hi: string }[] = [
    { id: 'furnace', en: 'Furnace', hi: 'फर्नेस' },
    { id: 'rm', en: 'Raw Material', hi: 'कच्चा माल' },
  ]
  return (
    <div
      role="group"
      aria-label={t('Choose app', 'ऐप चुनें')}
      className="inline-flex rounded-xl border border-slate-600 bg-slate-800 p-0.5"
    >
      {options.map((o) => {
        const selected = o.id === active
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={selected}
            onClick={() => !selected && onChange(o.id)}
            className={`min-h-10 whitespace-nowrap rounded-lg px-3 text-sm font-semibold ${
              selected
                ? o.id === 'rm'
                  ? 'bg-sky-500 text-on-accent'
                  : 'bg-emerald-500 text-on-accent'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            {t(o.en, o.hi)}
          </button>
        )
      })}
    </div>
  )
}
