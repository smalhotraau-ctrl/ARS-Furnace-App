import { BilingualText } from '../ui/BilingualText'
import { useLanguage } from '../../context/LanguageContext'
import { OpenHint } from '../ui/OpenHint'

export interface SpectroException {
  heat_id: string
  heat_no: string
  grade_code: string
  status: string
  has_process: boolean
}

// Plant Head / Owner only: heats that reached casting (or closed) without a Final Spectro
// report. A reminder, never a block (owner decision, Dec 2026).
export function SpectroExceptionsPanel({
  items,
  onOpen,
}: {
  items: SpectroException[]
  onOpen?: (item: SpectroException) => void
}) {
  const { t } = useLanguage()
  if (items.length === 0) return null

  return (
    <section className="space-y-3 rounded-2xl border-2 border-red-500 bg-red-950/30 p-5">
      <div className="flex items-center justify-between gap-3">
        <BilingualText
          as="h2"
          en="Spectro Exceptions"
          hi="स्पेक्ट्रो अपवाद"
          className="text-lg font-bold text-red-200"
        />
        <span className="inline-flex items-center rounded-full bg-red-500 px-3 py-1 text-sm font-extrabold text-white">
          {items.length} {items.length === 1 ? t('heat', 'हीट') : t('heats', 'हीट')}
        </span>
      </div>
      <p className="text-sm text-red-200">
        {t(
          'No Final Spectro report before casting (last 30 days). The heat was not stopped.',
          'कास्टिंग से पहले फाइनल स्पेक्ट्रो रिपोर्ट नहीं (पिछले 30 दिन)। हीट रोकी नहीं गई।',
        )}
      </p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.heat_id}>
            <button
              type="button"
              disabled={!onOpen}
              onClick={() => onOpen?.(item)}
              className="group flex w-full items-start justify-between gap-3 rounded-xl border border-red-500/50 bg-red-950/40 px-4 py-3 text-left text-red-200 hover:bg-red-950/60 disabled:cursor-default"
            >
              <div>
                <p className="font-bold text-red-100">
                  {item.heat_no} · {item.grade_code} · {item.status}
                </p>
                <p className="text-sm text-red-200">
                  {t('No Final report', 'फाइनल रिपोर्ट नहीं')}
                  {' · '}
                  {item.has_process
                    ? t('Process report recorded', 'प्रोसेस रिपोर्ट दर्ज')
                    : t('No Process report either', 'प्रोसेस रिपोर्ट भी नहीं')}
                </p>
              </div>
              {onOpen && <OpenHint />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
