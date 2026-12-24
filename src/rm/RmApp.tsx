import { useState } from 'react'
import type { UserRole } from '../types/auth'
import { RmNav, rmScreensFor, type RmScreen } from './components/RmNav'
import type { ActiveApp } from './lib/rmAccess'
import { linkedPassNo, needsRole } from '../mnt/lib/passLogic'
import { toConfirm } from '../mnt/lib/mntLogic'
import { useMnt, usePasses } from '../mnt/lib/useMnt'
import { BreakdownPage } from '../mnt/pages/BreakdownPage'
import { GatePassTab } from '../mnt/pages/GatePassTab'
import { RmGatePage } from './pages/RmGatePage'
import { RmIqcPage } from './pages/RmIqcPage'
import { RmListsPage } from './pages/RmListsPage'
import { RmOfficePage } from './pages/RmOfficePage'
import { RmLoginsPage } from './pages/RmLoginsPage'
import { RmStockPage } from './pages/RmStockPage'
import { RmTodayPage } from './pages/RmTodayPage'
import { IndentsPage } from '../ind/IndentsPage'
import { useAuth } from '../context/AuthContext'
import { useStock } from '../stock/stockService'
import { floorWorkerPageClass } from '../lib/pageLayout'

// The Raw Material app's shell. Lives beside the Furnace app in the same code, but only renders
// src/rm screens, which read only the "material" database schema (logins are the shared
// exception: one login list for both apps, each app showing only its own roles). Two agreed links
// to Maintenance (owner decisions, Dec 2026): the Gate Entry login handles its gate passes, and every
// login can report a breakdown.
export function RmApp({ role, onSwitchApp }: { role: UserRole; onSwitchApp?: (app: ActiveApp) => void }) {
  const allowed = rmScreensFor(role)
  const [chosen, setChosen] = useState<RmScreen>(() => (allowed.includes('gatepass') && linkedPassNo() ? 'gatepass' : (allowed[0] ?? 'lists')))
  const screen = allowed.includes(chosen) ? chosen : (allowed[0] ?? 'lists')
  const passes = usePasses(allowed.includes('gatepass'))
  const passCount = passes.data?.passes.filter((p) => needsRole(p, role)).length ?? 0
  const { user } = useAuth()
  const { data: mnt } = useMnt(allowed.includes('breakdown'))
  return (
    <>
      <RmNav role={role} activeScreen={screen} passCount={passCount} confirmCount={toConfirm(mnt, user).length} onNavigate={setChosen} onSwitchApp={onSwitchApp} />
      {screen === 'today' && <RmTodayPage />}
      {screen === 'gate' && <RmGatePage />}
      {screen === 'gatepass' && <GatePassTab passes={passes} />}
      {screen === 'iqc' && <RmIqcPage />}
      {screen === 'check' && <RmOfficePage />}
      {screen === 'indents' && <main className={floorWorkerPageClass(role)}><IndentsTab role={role} /></main>}
      {screen === 'breakdown' && <BreakdownPage accent="gate" />}
      {screen === 'stock' && <RmStockPage />}
      {screen === 'lists' && <RmListsPage />}
      {screen === 'logins' && <RmLoginsPage />}
    </>
  )
}

/** Indents, with the Maintenance stock list to pick items from (logins that have it). */
function IndentsTab({ role }: { role: UserRole }) {
  const { user } = useAuth()
  const { data } = useStock(user)
  return <IndentsPage role={role} accent="gate" stock={data} />
}
