import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { AppScreen } from '../components/RoleNav'

// Where a dashboard click should land: the screen plus the item to open on it.
// The target screen applies it once its data has loaded, then clears it.
export interface NavTarget {
  heatId?: string
  heatTab?: 'charge' | 'cycle'
  /** Heat page: stay at the top, where the Owner's approval queue is. */
  heatApprovals?: boolean
  /** Heat page: open the start form with this (idle) furnace picked. */
  startFurnace?: string
  adminTab?: 'approvals' | 'users'
  dispatchId?: string
  planId?: string
}

interface NavigationValue {
  screen: AppScreen
  target: NavTarget | null
  goTo: (screen: AppScreen, target?: NavTarget) => void
  clearTarget: () => void
}

const NavigationContext = createContext<NavigationValue | null>(null)

export function NavigationProvider({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<AppScreen>('dashboard')
  const [target, setTarget] = useState<NavTarget | null>(null)

  const goTo = useCallback((next: AppScreen, nextTarget?: NavTarget) => {
    setTarget(nextTarget ?? null)
    setScreen(next)
    window.scrollTo({ top: 0 })
  }, [])
  const clearTarget = useCallback(() => setTarget(null), [])

  const value = useMemo(() => ({ screen, target, goTo, clearTarget }), [screen, target, goTo, clearTarget])
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

export function useNavigation(): NavigationValue {
  const ctx = useContext(NavigationContext)
  if (!ctx) throw new Error('useNavigation must be used inside NavigationProvider')
  return ctx
}

// Scroll an element into view after the screen has rendered it.
export function scrollToId(id: string) {
  window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
}
