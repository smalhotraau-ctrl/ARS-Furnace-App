import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { ROLE_LABELS, type UserRole } from '../../types/auth'
import arsLogo from '../../assets/ars-logo.png'
import { AppSwitch } from '../../components/ui/AppSwitch'
import { DevRoleSwitcher } from '../../components/ui/DevRoleSwitcher'
import { LanguageToggle } from '../../components/ui/LanguageToggle'
import { ThemeToggle } from '../../components/ui/ThemeToggle'
import { useSafeSignOut } from '../../components/ui/useSafeSignOut'
import type { ActiveApp } from '../../rm/lib/rmAccess'

export type MntScreen = 'today' | 'repairs' | 'passes' | 'warranties' | 'machines' | 'indents' | 'stock' | 'reports'

// Top bar of the Maintenance app: same layout as the other two, with its own name and a violet strip.
export function MntNav({ role, screen, openCount, passCount, stockCount, onNavigate, onSwitchApp }: {
  role: UserRole
  screen: MntScreen
  openCount: number
  /** Gate passes waiting for this login. */
  passCount: number
  /** Stock jobs waiting for this login. */
  stockCount: number
  onNavigate: (s: MntScreen) => void
  onSwitchApp?: (app: ActiveApp) => void
}) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const { handleSignOut, signingOut, dialog } = useSafeSignOut()
  const items: { id: MntScreen; label: string }[] = [
    { id: 'today', label: t('Today', 'आज') },
    { id: 'repairs', label: `${t('Repairs', 'मरम्मत')}${openCount > 0 ? ` (${openCount})` : ''}` },
    { id: 'passes', label: `${t('Gate pass', 'गेट पास')}${passCount > 0 ? ` (${passCount})` : ''}` },
    { id: 'warranties', label: t('Warranty', 'वारंटी') },
    { id: 'machines', label: t('Machines', 'मशीनें') },
    { id: 'stock', label: `${t('Stock', 'स्टॉक')}${stockCount > 0 ? ` (${stockCount})` : ''}` },
    { id: 'indents', label: t('Indents', 'इंडेंट') },
    ...(role === 'maintenance' ? [] : [{ id: 'reports' as const, label: t('Reports', 'रिपोर्ट') }]),
  ]
  return (
    <nav className="border-b border-slate-700/80 bg-slate-950/90">
      <div className="h-1 bg-purple-500" aria-hidden />
      <div className="mx-auto max-w-3xl px-4 lg:max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span className="ars-nav-logo-wrap inline-flex shrink-0 items-center"><img src={arsLogo} alt="Auto Recycling Systems" className="h-9 w-auto object-contain sm:h-11" /></span>
            <span className="text-lg font-bold leading-none text-purple-300 sm:text-xl">{t('Maintenance', 'मेंटेनेंस')}</span>
            {onSwitchApp && <AppSwitch active="mnt" onChange={onSwitchApp} />}
            <LanguageToggle />
            <ThemeToggle />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <p className="text-sm font-medium text-slate-200">{t(ROLE_LABELS[role].en, ROLE_LABELS[role].hi)}{user ? ` · ${user.username}` : ''}</p>
            {user && <DevRoleSwitcher user={user} />}
            <button type="button" onClick={() => void handleSignOut()} disabled={signingOut} className="inline-flex min-h-10 items-center rounded-lg border border-slate-600/80 px-3 text-sm font-medium text-slate-300 hover:bg-slate-800/80">
              {signingOut ? t('Uploading…', 'अपलोड हो रहा है…') : t('Sign out', 'साइन आउट')}
            </button>
          </div>
        </div>
        <ul className="-mx-1 flex gap-1 overflow-x-auto px-1">
          {items.map((i) => (
            <li key={i.id}>
              <button type="button" aria-current={screen === i.id ? 'page' : undefined} onClick={() => onNavigate(i.id)} className={`min-h-12 whitespace-nowrap border-b-2 px-3 text-base font-semibold sm:px-4 ${screen === i.id ? 'border-purple-500 text-purple-300' : 'border-transparent text-slate-300'}`}>
                {i.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {dialog}
    </nav>
  )
}
