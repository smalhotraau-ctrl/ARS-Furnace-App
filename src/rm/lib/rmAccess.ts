import { isRmFloorRole, type UserRole } from '../../types/auth'

export type ActiveApp = 'furnace' | 'rm'

// Who can open which app. The two apps share logins but no data (owner decision, 09 Dec 2026).
//
// Raw Material is visible to its three floor roles and, while it is being built, to the Owner
// only. Plant Head is added here at go-live (Dev Plan phase 8) — a one-line change.
const RM_OFFICE_ROLES: UserRole[] = ['admin_owner']

export function canOpenRmApp(role: UserRole): boolean {
  return isRmFloorRole(role) || RM_OFFICE_ROLES.includes(role)
}

export function canOpenFurnaceApp(role: UserRole): boolean {
  return !isRmFloorRole(role)
}

/** True when this login can move between both apps, so the switch is shown. */
export function canSwitchApps(role: UserRole): boolean {
  return canOpenRmApp(role) && canOpenFurnaceApp(role)
}

const ACTIVE_APP_KEY = 'ars.activeApp'

export function loadActiveApp(role: UserRole): ActiveApp {
  if (!canOpenFurnaceApp(role)) return 'rm'
  if (!canOpenRmApp(role)) return 'furnace'
  return localStorage.getItem(ACTIVE_APP_KEY) === 'rm' ? 'rm' : 'furnace'
}

export function saveActiveApp(app: ActiveApp): void {
  localStorage.setItem(ACTIVE_APP_KEY, app)
}
