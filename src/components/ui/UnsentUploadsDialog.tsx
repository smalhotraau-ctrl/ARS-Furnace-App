import { createPortal } from 'react-dom'
import { useLanguage } from '../../context/LanguageContext'

// Shown when Sign out finds entries that are still only on this device (see
// src/lib/pendingUploads.ts). Rendered over the whole page via a portal.
export function UnsentUploadsDialog({
  count,
  onStay,
  onSignOutAnyway,
}: {
  count: number
  onStay: () => void
  onSignOutAnyway: () => void
}) {
  const { t } = useLanguage()
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-red-500/50 bg-slate-900 p-5 shadow-xl">
            <p className="text-lg font-bold text-red-300">
              ⚠️ {t(`${count} entries not uploaded yet`, `${count} एंट्री अभी अपलोड नहीं हुईं`)}
            </p>
            <p className="text-sm text-slate-200">
              {navigator.onLine
                ? t(
                    'They are saved only on this device and the server refused them. Ask the developer before signing out, or they may be lost.',
                    'ये केवल इसी डिवाइस पर सेव हैं और सर्वर ने इन्हें अस्वीकार किया। साइन आउट से पहले डेवलपर से पूछें, वरना ये खो सकती हैं।',
                  )
                : t(
                    'They are saved only on this device. Connect to the internet and stay logged in until they upload. If you sign out now, they may be lost.',
                    'ये केवल इसी डिवाइस पर सेव हैं। इंटरनेट से जोड़ें और अपलोड होने तक लॉग इन रहें। अभी साइन आउट करने पर ये खो सकती हैं।',
                  )}
            </p>
            <button
              type="button"
              onClick={onStay}
              className="min-h-12 w-full rounded-xl bg-emerald-500 text-base font-bold text-on-accent"
            >
              {t('Stay logged in', 'लॉग इन रहें')}
            </button>
            <button
              type="button"
              onClick={onSignOutAnyway}
              className="min-h-10 w-full rounded-xl border border-red-500/60 text-sm font-semibold text-red-300"
            >
              {t('Sign out anyway', 'फिर भी साइन आउट करें')}
            </button>
          </div>
        </div>,
    document.body,
  )
}
