import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { ROLE_LABELS, type UserRole } from '../../types/auth'
import arsLogo from '../../assets/ars-logo.png'
import { AppSwitch } from '../../components/ui/AppSwitch'
import { DevRoleSwitcher } from '../../components/ui/DevRoleSwitcher'
import { LanguageToggle } from '../../components/ui/LanguageToggle'
import { ThemeToggle } from '../../components/ui/ThemeToggle'
import { useSafeSignOut } from '../../components/ui/useSafeSignOut'
import type { ActiveApp } from '../lib/rmAccess'

export type RmScreen = 'today' | 'gate' | 'gatepass' | 'iqc' | 'check' | 'indents' | 'breakdown' | 'stock' | 'lists' | 'logins'

interface RmNavItem {
  id: RmScreen
  en: string
  hi: string
  roles: UserRole[]
}

const OFFICE: UserRole[] = ['plant_head', 'admin_owner']

// One job per person: Gate Entry sees only the gate screens, IQC Supervisor only IQC. Everyone can report a breakdown.
// Plant Head and Owner see everything, starting on Today.
const RM_NAV: RmNavItem[] = [
  { id: 'today', en: 'Today', hi: 'आज', roles: OFFICE },
  {
    id: 'gate',
    en: 'Gate entry',
    hi: 'गेट एंट्री',
    roles: ['rm_gate', ...OFFICE],
  },
  // Items going out for repair (Maintenance gate passes). Plant Head and Owner use the Maintenance app.
  { id: 'gatepass', en: 'Gate pass', hi: 'गेट पास', roles: ['rm_gate'] },
  { id: 'iqc', en: 'Inward QC', hi: 'इनवर्ड क्यूसी', roles: ['rm_iqc', ...OFFICE] },
  { id: 'check', en: 'Commercial check', hi: 'कमर्शियल जाँच', roles: ['rm_office', ...OFFICE] },
  // Purchase requests (migration 65): Commercial orders, Security & Gate receives the goods.
  { id: 'indents', en: 'Indents', hi: 'इंडेंट', roles: ['rm_office', 'rm_gate', ...OFFICE] },
  // Tickets to Maintenance. Plant Head and Owner use the Maintenance app.
  { id: 'breakdown', en: 'Breakdown', hi: 'खराबी', roles: ['rm_gate', 'rm_iqc', 'rm_office'] },
  { id: 'stock', en: 'Stock', hi: 'स्टॉक', roles: OFFICE },
  { id: 'lists', en: 'Lists', hi: 'सूचियाँ', roles: OFFICE },
  { id: 'logins', en: 'Logins', hi: 'लॉगिन', roles: OFFICE },
]

export function rmScreensFor(role: UserRole): RmScreen[] {
  return RM_NAV.filter((item) => item.roles.includes(role)).map((item) => item.id)
}

interface RmNavProps {
  role: UserRole
  activeScreen: RmScreen
  /** Gate passes approved to go out. */
  passCount?: number
  /** Office repairs this person reported and must confirm. */
  confirmCount?: number
  onNavigate: (screen: RmScreen) => void
  onSwitchApp?: (app: ActiveApp) => void
}

// Top bar of the Raw Material app. Same layout as the Furnace bar, but its own name and a sky-blue
// strip, so nobody mistakes one app's numbers for the other's.
export function RmNav({ role, activeScreen, passCount = 0, confirmCount = 0, onNavigate, onSwitchApp }: RmNavProps) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const { handleSignOut, signingOut, dialog } = useSafeSignOut()

  return (
    <nav className="border-b border-slate-700/80 bg-slate-950/90 backdrop-blur-sm">
      <div className="h-1 bg-sky-500" aria-hidden />
      <div className="mx-auto max-w-3xl px-4 lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[90rem]">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex min-h-11 shrink-0 items-center gap-3.5 sm:min-h-12 sm:gap-4">
              <span className="ars-nav-logo-wrap inline-flex shrink-0 items-center">
                <img src={arsLogo} alt="Auto Recycling Systems" className="h-9 w-auto object-contain sm:h-11" />
              </span>
              <span className="text-lg font-bold leading-none text-sky-300 sm:text-xl">
                {t('Raw Material', 'कच्चा माल')}
              </span>
            </div>
            <div className="flex items-center gap-2.5 sm:gap-3">
              {onSwitchApp && <AppSwitch active="rm" onChange={onSwitchApp} />}
              <LanguageToggle />
              <ThemeToggle />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="text-right">
              <p className="text-sm font-medium text-slate-200">
                {ROLE_LABELS[role].en}
                {user ? ` · ${user.username}` : ''}
              </p>
              <p className="text-xs text-slate-400">{ROLE_LABELS[role].hi}</p>
            </div>
            {user && <DevRoleSwitcher user={user} />}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="inline-flex min-h-10 items-center rounded-lg border border-slate-600/80 px-3 text-sm font-medium text-slate-300 hover:bg-slate-800/80"
            >
              {signingOut ? t('Uploading…', 'अपलोड हो रहा है…') : t('Sign out', 'साइन आउट')}
            </button>
          </div>
        </div>

        {rmScreensFor(role).length > 1 && (
          <div className="-mx-1 overflow-x-auto pb-0.5">
            <ul className="flex min-w-max items-stretch gap-1 px-1">
              {RM_NAV.filter((item) => rmScreensFor(role).includes(item.id)).map((item) => {
                const active = activeScreen === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`relative inline-flex min-h-11 items-center whitespace-nowrap px-3 py-2 text-sm font-medium sm:px-4 ${
                        active ? 'text-sky-300' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t(item.en, item.hi)}{item.id === 'gatepass' && passCount > 0 ? ` (${passCount})` : item.id === 'breakdown' && confirmCount > 0 ? ` (${confirmCount})` : ''}
                      {active && (
                        <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-sky-500" aria-hidden />
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
      {dialog}
    </nav>
  )
}
