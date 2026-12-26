import type { UserRole } from '../types/auth'
import { ROLE_LABELS } from '../types/auth'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { toConfirm } from '../mnt/lib/mntLogic'
import { useMnt } from '../mnt/lib/useMnt'
import arsLogo from '../assets/ars-logo.png'
import { BilingualText } from './ui/BilingualText'
import { AppSwitch } from './ui/AppSwitch'
import { useSafeSignOut } from './ui/useSafeSignOut'
import type { ActiveApp } from '../rm/lib/rmAccess'
import { DevRoleSwitcher } from './ui/DevRoleSwitcher'
import { LanguageToggle } from './ui/LanguageToggle'
import { ThemeToggle } from './ui/ThemeToggle'

export type AppScreen =
  | 'dashboard'
  | 'batch'
  | 'heat'
  | 'spectro'
  | 'output'
  | 'bundling'
  | 'dispatch'
  | 'pit'
  | 'reports'
  | 'master_admin'
  | 'costing'
  | 'breakdown'
  | 'shifts'
  | 'daily'

interface NavItem {
  id: AppScreen
  en: string
  hi: string
  icon: string
}

interface RoleNavProps {
  role: UserRole
  activeScreen: AppScreen
  onNavigate: (screen: AppScreen) => void
  // Only for logins that may open both apps (Owner now, Plant Head at go-live).
  onSwitchApp?: (app: ActiveApp) => void
}

const NAV_ICONS: Record<AppScreen, string> = {
  dashboard: '🏠',
  batch: '📋',
  heat: '🔥',
  spectro: '🔬',
  output: '⚖️',
  bundling: '📦',
  dispatch: '🚚',
  pit: '🪵',
  reports: '📊',
  master_admin: '⚙️',
  costing: '💰',
  breakdown: '🔧',
  shifts: '🕗',
  daily: '📅',
}

// Pit Furnace is inactive for now: only the Owner sees it (owner decision, Dec 2026).
const NAV_BY_ROLE: Record<UserRole, NavItem[]> = {
  supervisor: [
    { id: 'dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: NAV_ICONS.dashboard },
    { id: 'batch', en: 'Batch Plan', hi: 'बैच योजना', icon: NAV_ICONS.batch },
    { id: 'heat', en: 'Heat & Cycle', hi: 'हीट व साइकिल', icon: NAV_ICONS.heat },
    { id: 'spectro', en: 'Spectro', hi: 'स्पेक्ट्रो', icon: NAV_ICONS.spectro },
    { id: 'output', en: 'Output & Close', hi: 'आउटपुट व समापन', icon: NAV_ICONS.output },
    { id: 'bundling', en: 'Bundling', hi: 'बंडलिंग', icon: NAV_ICONS.bundling },
    { id: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', icon: NAV_ICONS.dispatch },
    { id: 'breakdown', en: 'Breakdown', hi: 'खराबी', icon: NAV_ICONS.breakdown },
    { id: 'reports', en: 'Reports', hi: 'रिपोर्ट', icon: NAV_ICONS.reports },
  ],
  qa: [
    { id: 'dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: NAV_ICONS.dashboard },
    { id: 'batch', en: 'Batch Plan', hi: 'बैच योजना', icon: NAV_ICONS.batch },
    { id: 'heat', en: 'Heat & Cycle', hi: 'हीट व साइकिल', icon: NAV_ICONS.heat },
    { id: 'spectro', en: 'Spectro', hi: 'स्पेक्ट्रो', icon: NAV_ICONS.spectro },
    { id: 'output', en: 'Output & Close', hi: 'आउटपुट व समापन', icon: NAV_ICONS.output },
    { id: 'bundling', en: 'Bundling', hi: 'बंडलिंग', icon: NAV_ICONS.bundling },
    { id: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', icon: NAV_ICONS.dispatch },
    { id: 'breakdown', en: 'Breakdown', hi: 'खराबी', icon: NAV_ICONS.breakdown },
    { id: 'reports', en: 'Reports', hi: 'रिपोर्ट', icon: NAV_ICONS.reports },
  ],
  plant_head: [
    { id: 'dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: NAV_ICONS.dashboard },
    { id: 'batch', en: 'Batch Plan', hi: 'बैच योजना', icon: NAV_ICONS.batch },
    { id: 'heat', en: 'Heat & Cycle', hi: 'हीट व साइकिल', icon: NAV_ICONS.heat },
    { id: 'spectro', en: 'Spectro', hi: 'स्पेक्ट्रो', icon: NAV_ICONS.spectro },
    { id: 'output', en: 'Output & Close', hi: 'आउटपुट व समापन', icon: NAV_ICONS.output },
    { id: 'bundling', en: 'Bundling', hi: 'बंडलिंग', icon: NAV_ICONS.bundling },
    { id: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', icon: NAV_ICONS.dispatch },
    { id: 'reports', en: 'Reports', hi: 'रिपोर्ट', icon: NAV_ICONS.reports },
    { id: 'master_admin', en: 'Master Admin', hi: 'मास्टर एडमिन', icon: NAV_ICONS.master_admin },
    { id: 'costing', en: 'Costing', hi: 'कॉस्टिंग', icon: NAV_ICONS.costing },
  ],
  admin_owner: [
    { id: 'dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: NAV_ICONS.dashboard },
    { id: 'daily', en: 'Daily Report', hi: 'दैनिक रिपोर्ट', icon: NAV_ICONS.daily },
    { id: 'batch', en: 'Batch Plan', hi: 'बैच योजना', icon: NAV_ICONS.batch },
    { id: 'heat', en: 'Heat & Cycle', hi: 'हीट व साइकिल', icon: NAV_ICONS.heat },
    { id: 'spectro', en: 'Spectro', hi: 'स्पेक्ट्रो', icon: NAV_ICONS.spectro },
    { id: 'output', en: 'Output & Close', hi: 'आउटपुट व समापन', icon: NAV_ICONS.output },
    { id: 'bundling', en: 'Bundling', hi: 'बंडलिंग', icon: NAV_ICONS.bundling },
    { id: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', icon: NAV_ICONS.dispatch },
    { id: 'pit', en: 'Pit Furnace', hi: 'पिट', icon: NAV_ICONS.pit },
    { id: 'shifts', en: 'Shifts', hi: 'शिफ्ट', icon: NAV_ICONS.shifts },
    { id: 'reports', en: 'Reports', hi: 'रिपोर्ट', icon: NAV_ICONS.reports },
    { id: 'master_admin', en: 'Master Admin', hi: 'मास्टर एडमिन', icon: NAV_ICONS.master_admin },
    { id: 'costing', en: 'Costing', hi: 'कॉस्टिंग', icon: NAV_ICONS.costing },
  ],
  // Dispatch person: bundling, dispatch and breakdown reports (owner decisions, Dec 2026).
  fg_dispatch: [
    { id: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', icon: NAV_ICONS.dispatch },
    { id: 'bundling', en: 'Bundling', hi: 'बंडलिंग', icon: NAV_ICONS.bundling },
    { id: 'breakdown', en: 'Breakdown', hi: 'खराबी', icon: NAV_ICONS.breakdown },
  ],
  // Raw Material roles use the Raw Material app's own menu (src/rm), never this one.
  rm_gate: [],
  rm_office: [],
  rm_iqc: [],
  // Maintenance uses the Maintenance app's own menu (src/mnt).
  maintenance: [],
}

export function RoleNav({ role, activeScreen, onNavigate, onSwitchApp }: RoleNavProps) {
  const { t } = useLanguage()
  const { user } = useAuth()
  const { handleSignOut, signingOut, dialog } = useSafeSignOut()
  const items = NAV_BY_ROLE[role]
  // Office repairs this person reported and must confirm: the number on the Breakdown tab.
  const { data: mnt } = useMnt(items.some((i) => i.id === 'breakdown'))
  const confirmCount = toConfirm(mnt, user).length

  return (
    <nav className="border-b border-slate-700/80 bg-slate-950/90 backdrop-blur-sm">
      <div className="mx-auto max-w-3xl px-4 lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[90rem]">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex min-h-11 shrink-0 items-center gap-3.5 sm:min-h-12 sm:gap-4">
              <span className="ars-nav-logo-wrap inline-flex shrink-0 items-center">
                <img
                  src={arsLogo}
                  alt="Auto Recycling Systems"
                  className="h-9 w-auto object-contain sm:h-11"
                />
              </span>
              <BilingualText
                en="Furnace"
                hi="फर्नेस"
                className="text-lg font-bold leading-none text-slate-100 sm:text-xl"
              />
            </div>
            <div className="flex items-center gap-2.5 sm:gap-3">
              {onSwitchApp && <AppSwitch active="furnace" onChange={onSwitchApp} />}
              <LanguageToggle />
              <ThemeToggle />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-slate-200">{ROLE_LABELS[role].en}</p>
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

        <div className="-mx-1 overflow-x-auto pb-0.5">
          <ul className="flex min-w-max items-stretch gap-1 px-1 sm:gap-0.5 lg:flex-wrap lg:gap-x-1 xl:flex-nowrap">
            {items.map((item) => {
              const active = activeScreen === item.id
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`relative inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium transition-colors sm:px-4 ${
                      active
                        ? 'text-emerald-400'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span aria-hidden className="text-base leading-none">
                      {item.icon}
                    </span>
                    {t(item.en, item.hi)}{item.id === 'breakdown' && confirmCount > 0 ? ` (${confirmCount})` : ''}
                    {active && (
                      <span
                        className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-emerald-500"
                        aria-hidden
                      />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
      {dialog}
    </nav>
  )
}
