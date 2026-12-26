import { useEffect, useState } from 'react'
import { AuthProvider, useAuth } from './context/AuthContext'
import { LanguageProvider } from './context/LanguageContext'
import { NavigationProvider, useNavigation } from './context/NavigationContext'
import { ThemeProvider } from './context/ThemeContext'
import { RoleNav } from './components/RoleNav'
import { BatchPlanPage } from './pages/BatchPlanPage'
import { BundlingPage } from './pages/BundlingPage'
import { ShiftsPage } from './pages/ShiftsPage'
import { DailyReportPage } from './pages/DailyReportPage'
import { CostingPage } from './pages/CostingPage'
import { DashboardPage } from './pages/DashboardPage'
import { DispatchPage } from './pages/DispatchPage'
import { HeatChargingPage } from './pages/HeatChargingPage'
import { LoginScreen } from './pages/LoginScreen'
import { MasterAdminPage } from './pages/MasterAdminPage'
import { OutputPage } from './pages/OutputPage'
import { PitFurnacePage } from './pages/PitFurnacePage'
import { ReportsPage } from './pages/ReportsPage'
import { SpectroPage } from './pages/SpectroPage'
import { RmApp } from './rm/RmApp'
import { linkedPassNo } from './mnt/lib/passLogic'
import { syncMntQueue } from './mnt/lib/mntService'
import { MntApp } from './mnt/MntApp'
import { BreakdownPage } from './mnt/pages/BreakdownPage'
import { ScreenErrorBoundary } from './components/ui/ScreenErrorBoundary'
import { UpdateChecker } from './components/ui/UpdateChecker'
import { SessionLimitWatcher } from './components/ui/SessionLimitWatcher'
import { canSwitchApps, loadActiveApp, saveActiveApp, type ActiveApp } from './rm/lib/rmAccess'

function AppShell() {
  const { user, loading } = useAuth()
  const { screen: activeScreen, goTo } = useNavigation()
  // Which app this login is looking at. Floor users are fixed to their own app; only logins that
  // may open both (Owner now, Plant Head at go-live) get the switch. Keyed on role so a test-mode
  // role switch starts from that role's own app.
  const [chosenApp, setChosenApp] = useState<{ role: string; app: ActiveApp } | null>(null)

  const [linkedPass] = useState(linkedPassNo)

  // Any login can report a breakdown: one saved without internet uploads later from any screen.
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    const upload = () => void syncMntQueue().catch(() => undefined)
    upload()
    window.addEventListener('online', upload)
    return () => window.removeEventListener('online', upload)
  }, [userId])

  if (loading) return null
  if (!user) return <LoginScreen />

  const activeApp: ActiveApp =
    chosenApp && chosenApp.role === user.role
      ? chosenApp.app
      : // The code on a printed gate pass opens that pass: in Maintenance for those who may switch apps.
        canSwitchApps(user) && linkedPass
        ? 'mnt'
        : loadActiveApp(user)
  const switchApp = canSwitchApps(user)
    ? (app: ActiveApp) => {
        saveActiveApp(app)
        setChosenApp({ role: user.role, app })
      }
    : undefined

  if (activeApp === 'rm') {
    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 antialiased">
        <ScreenErrorBoundary>
          <RmApp role={user.role} onSwitchApp={switchApp} />
        </ScreenErrorBoundary>
      </div>
    )
  }

  if (activeApp === 'mnt') {
    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 antialiased">
        <ScreenErrorBoundary>
          <MntApp role={user.role} onSwitchApp={switchApp} />
        </ScreenErrorBoundary>
      </div>
    )
  }

  function renderScreen() {
    switch (activeScreen) {
      case 'dashboard':
        // The Dispatch login has no plant dashboard: it opens straight on Dispatch.
        return user!.role === 'fg_dispatch' ? <DispatchPage /> : <DashboardPage />
      case 'batch':
        return <BatchPlanPage />
      case 'heat':
        return <HeatChargingPage />
      case 'spectro':
        return <SpectroPage />
      case 'output':
        return <OutputPage />
      case 'bundling':
        return <BundlingPage />
      case 'dispatch':
        return <DispatchPage />
      case 'pit':
        return <PitFurnacePage />
      case 'reports':
        return <ReportsPage />
      case 'master_admin':
        return <MasterAdminPage />
      case 'costing':
        return <CostingPage />
      case 'shifts':
        return <ShiftsPage />
      case 'daily':
        return <DailyReportPage />
      case 'breakdown':
        return <BreakdownPage />
    }
  }

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 antialiased">
      <RoleNav
        role={user.role}
        activeScreen={activeScreen}
        onNavigate={(screen) => goTo(screen)}
        onSwitchApp={switchApp}
      />
      {/* A new boundary per screen: switching screens clears an earlier failure. */}
      <ScreenErrorBoundary key={activeScreen}>{renderScreen()}</ScreenErrorBoundary>
    </div>
  )
}

function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <UpdateChecker />
        <AuthProvider>
          <SessionLimitWatcher />
          <NavigationProvider>
            <AppShell />
          </NavigationProvider>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  )
}

export default App
