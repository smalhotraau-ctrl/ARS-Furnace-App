import { useState } from 'react'
import type { UserRole } from '../types/auth'
import { RmNav, type RmScreen } from './components/RmNav'
import type { ActiveApp } from './lib/rmAccess'
import { RmHomePage } from './pages/RmHomePage'

// The Raw Material app's shell. Lives beside the Furnace app in the same code, but only renders
// src/rm screens, which read only the "material" database schema.
export function RmApp({ role, onSwitchApp }: { role: UserRole; onSwitchApp?: (app: ActiveApp) => void }) {
  const [screen, setScreen] = useState<RmScreen>('home')
  return (
    <>
      <RmNav role={role} activeScreen={screen} onNavigate={setScreen} onSwitchApp={onSwitchApp} />
      {screen === 'home' && <RmHomePage />}
    </>
  )
}
