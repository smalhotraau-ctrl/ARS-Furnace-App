import { useState } from 'react'
import type { UserRole } from '../types/auth'
import { RmNav, rmScreensFor, type RmScreen } from './components/RmNav'
import type { ActiveApp } from './lib/rmAccess'
import { RmListsPage } from './pages/RmListsPage'
import { RmLoginsPage } from './pages/RmLoginsPage'

// The Raw Material app's shell. Lives beside the Furnace app in the same code, but only renders
// src/rm screens, which read only the "material" database schema (logins are the shared
// exception: one login list for both apps, each app showing only its own roles).
export function RmApp({ role, onSwitchApp }: { role: UserRole; onSwitchApp?: (app: ActiveApp) => void }) {
  const [chosen, setChosen] = useState<RmScreen>('lists')
  const screen = rmScreensFor(role).includes(chosen) ? chosen : 'lists'
  return (
    <>
      <RmNav role={role} activeScreen={screen} onNavigate={setChosen} onSwitchApp={onSwitchApp} />
      {screen === 'lists' && <RmListsPage />}
      {screen === 'logins' && <RmLoginsPage />}
    </>
  )
}
