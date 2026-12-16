import { useEffect, useState } from 'react'
import { CURRENT_BUILD, fetchLiveBuild, updateTo } from '../../lib/appVersion'
import { useLanguage } from '../../context/LanguageContext'

const RECHECK_AFTER_MS = 15 * 60 * 1000

// Checks for a newer live version when the app opens and when it comes back to the screen after
// 15 minutes or more; if one is live, shows a short notice and updates (see lib/appVersion).
export function UpdateChecker() {
  const { t } = useLanguage()
  const [updating, setUpdating] = useState(false)

  useEffect(() => {
    let lastCheck = 0
    async function check() {
      lastCheck = Date.now()
      const live = await fetchLiveBuild()
      if (!live || live === CURRENT_BUILD) return
      setUpdating(true)
      const started = await updateTo(live)
      if (!started) setUpdating(false)
    }
    void check()
    function onVisible() {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck >= RECHECK_AFTER_MS) void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (!updating) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-6" role="status">
      <div className="rounded-2xl bg-slate-900 px-6 py-5 text-center shadow-2xl">
        <p className="text-lg font-bold text-slate-100">{t('Updating to the latest version…', 'नए संस्करण पर अपडेट हो रहा है…')}</p>
        <p className="mt-1 text-sm text-slate-400">{t('Your saved entries are kept.', 'आपकी सेव की गई एंट्री सुरक्षित हैं।')}</p>
      </div>
    </div>
  )
}
