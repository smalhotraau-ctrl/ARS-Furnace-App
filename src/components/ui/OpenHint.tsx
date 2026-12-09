import { useLanguage } from '../../context/LanguageContext'

// Small "Open →" cue on dashboard items that take you to the issue.
export function OpenHint({ className = '' }: { className?: string }) {
  const { t } = useLanguage()
  return (
    <span className={`shrink-0 text-sm font-bold underline-offset-2 group-hover:underline ${className}`}>
      {t('Open', 'खोलें')} →
    </span>
  )
}
