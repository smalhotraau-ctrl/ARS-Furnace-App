import { AuthProvider, useAuth } from './context/AuthContext'
import { LanguageProvider } from './context/LanguageContext'
import { NavigationProvider, useNavigation } from './context/NavigationContext'
import { ThemeProvider } from './context/ThemeContext'
import { RoleNav } from './components/RoleNav'
import { BatchPlanPage } from './pages/BatchPlanPage'
import { BundlingPage } from './pages/BundlingPage'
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

function AppShell() {
  const { user, loading } = useAuth()
  const { screen: activeScreen, goTo } = useNavigation()

  if (loading) return null
  if (!user) return <LoginScreen />

  function renderScreen() {
    switch (activeScreen) {
      case 'dashboard':
        return <DashboardPage />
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
    }
  }

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 antialiased">
      <RoleNav role={user!.role} activeScreen={activeScreen} onNavigate={(screen) => goTo(screen)} />
      {renderScreen()}
    </div>
  )
}

function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <NavigationProvider>
            <AppShell />
          </NavigationProvider>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  )
}

export default App
