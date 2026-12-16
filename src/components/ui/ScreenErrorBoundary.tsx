import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useLanguage } from '../../context/LanguageContext'

// Safety net for each screen: if something unexpected breaks while drawing a screen, only that
// screen shows a short message with Reload; the menu and every other screen keep working, and
// entries already saved on the phone are untouched (owner request, Dec 2026).
export class ScreenErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Screen failed to draw', error, info.componentStack)
  }

  render() {
    return this.state.failed ? <ScreenFailed /> : this.props.children
  }
}

function ScreenFailed() {
  const { t } = useLanguage()
  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="space-y-3 rounded-2xl border border-amber-500/60 bg-amber-950/30 p-5">
        <p className="text-lg font-bold text-amber-100">{t('This screen did not load properly.', 'यह स्क्रीन ठीक से नहीं खुली।')}</p>
        <p className="text-sm text-slate-300">
          {t(
            'Your saved entries are safe. Tap Reload. If it happens again, send a screenshot to the Owner.',
            'आपकी सेव की गई एंट्री सुरक्षित हैं। Reload दबाएँ। फिर से हो तो मालिक को स्क्रीनशॉट भेजें।',
          )}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-12 rounded-xl bg-emerald-500 px-6 text-base font-bold text-on-accent"
        >
          {t('Reload', 'फिर से लोड करें')}
        </button>
      </div>
    </div>
  )
}
