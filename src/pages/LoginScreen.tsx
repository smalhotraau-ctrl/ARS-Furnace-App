import { useEffect, useRef, useState } from 'react'
import { INACTIVE_LOGIN_MESSAGE, INVALID_LOGIN_MESSAGE, useAuth } from '../context/AuthContext'
import { LanguageToggle } from '../components/ui/LanguageToggle'
import { ThemeToggle } from '../components/ui/ThemeToggle'
import { useLanguage } from '../context/LanguageContext'
import { useTheme } from '../context/ThemeContext'
import { FLOOR_SIGN_IN_HOURS, wasSignedOutForTime } from '../lib/sessionLimit'
import arsLogo from '../assets/ars-logo-tight.png'
import arsLogoWhite from '../assets/ars-logo-white.png'

function loginErrorCopy(message: string): { en: string; hi: string } {
  if (message === INACTIVE_LOGIN_MESSAGE) {
    return {
      en: 'User profile not found or inactive.',
      hi: 'यूज़र प्रोफ़ाइल नहीं मिली या निष्क्रिय है।',
    }
  }
  if (message === INVALID_LOGIN_MESSAGE) {
    return {
      en: 'Wrong username or PIN.',
      hi: 'गलत उपयोगकर्ता नाम या पिन।',
    }
  }
  return { en: message, hi: message }
}

const PIN_LENGTH = 6
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'] as const

// "Recycle loop" sign-in (owner choice, Dec 2026): one sign-in for Furnace and Raw Material staff,
// ARS logo in a turning recycle ring, PIN entered on big keys (gloved hands). The PIN is never in
// a password box, so phones do not offer to save it: people keep typing, and remembering, it.
export function LoginScreen() {
  const { t } = useLanguage()
  const { theme } = useTheme()
  const { signIn } = useAuth()
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [timedOut] = useState(wasSignedOutForTime)
  const usernameRef = useRef<HTMLInputElement>(null)

  const canSubmit = username.trim().length > 0 && pin.length === PIN_LENGTH

  function press(key: (typeof KEYS)[number] | string) {
    if (submitting) return
    setError(null)
    setPin((prev) => {
      if (key === 'C') return ''
      if (key === '⌫') return prev.slice(0, -1)
      if (!/^\d$/.test(key) || prev.length >= PIN_LENGTH) return prev
      return prev + key
    })
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (!canSubmit || submitting) return
    setSubmitting(true)
    setError(null)
    const message = await signIn(username.trim(), pin)
    if (message) {
      setError(message)
      setPin('')
    }
    setSubmitting(false)
  }

  // Desktop: digits typed on the keyboard go into the PIN once the username box is left.
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (document.activeElement === usernameRef.current) return
      if (/^\d$/.test(ev.key)) press(ev.key)
      else if (ev.key === 'Backspace') press('⌫')
      else if (ev.key === 'Enter') void handleSubmit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const errorCopy = error ? loginErrorCopy(error) : null

  return (
    <main className="ars-login flex min-h-screen flex-col items-center justify-start gap-4 px-4 py-6 lg:flex-row lg:justify-center lg:gap-16">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="ars-login-ring">
          <img src={theme === 'dark' ? arsLogoWhite : arsLogo} alt="ARS" className="relative z-10 w-20 lg:w-24" />
        </div>
        <h1 className="ars-login-title text-2xl font-extrabold lg:text-3xl">ARS Operations</h1>
        <p className="ars-login-mute max-w-xs text-sm">
          {t('Welcome back. Sign in for your shift.', 'स्वागत है। अपनी शिफ्ट के लिए साइन इन करें।')}
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="ars-login-card w-full max-w-sm space-y-4 rounded-3xl p-5">
        <div className="flex items-center justify-end gap-2">
          <LanguageToggle />
          <ThemeToggle />
        </div>

        {timedOut && (
          <p className="rounded-xl border border-sky-500/40 bg-sky-950/40 px-4 py-3 text-sm text-sky-100" role="status">
            {t(
              'Your sign-in has ended (sign-in lasts one shift). Please sign in again with your PIN.',
              'आपका साइन-इन समाप्त हो गया (साइन-इन एक शिफ्ट तक रहता है)। कृपया अपने पिन से फिर साइन इन करें।',
            )}
          </p>
        )}

        <label className="block space-y-1.5">
          <span className="text-base font-bold">{t('Username', 'उपयोगकर्ता नाम')}</span>
          <input
            ref={usernameRef}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value)
              setError(null)
            }}
            placeholder={t('e.g. ramesh', 'जैसे ramesh')}
            className="ars-login-input min-h-14 w-full rounded-xl px-4 text-lg lowercase"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-base font-bold">{t('PIN (6 digits)', 'पिन (6 अंक)')}</span>
          <div
            className="grid grid-cols-6 gap-2"
            role="img"
            aria-label={t(`PIN: ${pin.length} of ${PIN_LENGTH} digits entered`, `पिन: ${PIN_LENGTH} में से ${pin.length} अंक डाले`)}
          >
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <div
                key={i}
                className={`ars-login-box grid h-[52px] place-items-center rounded-xl text-2xl ${i < pin.length ? 'is-filled' : ''} ${
                  i === pin.length ? 'is-current' : ''
                }`}
              >
                {i < pin.length ? '●' : ''}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => press(k)}
              disabled={submitting}
              aria-label={k === '⌫' ? t('Delete last digit', 'आखिरी अंक मिटाएँ') : k === 'C' ? t('Clear PIN', 'पिन साफ़ करें') : k}
              className="ars-login-key min-h-14 rounded-2xl text-2xl font-bold"
            >
              {k}
            </button>
          ))}
        </div>

        {errorCopy && (
          <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-red-200" role="alert">
            {t(errorCopy.en, errorCopy.hi)}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit || submitting}
          className="ars-login-go min-h-14 w-full rounded-2xl text-lg font-extrabold disabled:opacity-50"
        >
          {submitting ? t('Signing in…', 'साइन इन हो रहा है…') : t('Sign in', 'साइन इन')}
        </button>

        <p className="ars-login-mute text-sm">
          {t(
            `Forgot your PIN? Ask the Admin to reset it. Floor sign-ins end after ${FLOOR_SIGN_IN_HOURS} hours.`,
            `पिन भूल गए? एडमिन से रीसेट करवाएँ। फ्लोर साइन-इन ${FLOOR_SIGN_IN_HOURS} घंटे बाद समाप्त होता है।`,
          )}
        </p>
      </form>
    </main>
  )
}
