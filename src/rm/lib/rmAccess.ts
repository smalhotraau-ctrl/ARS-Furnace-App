import { isRmFloorRole, type AppUser, type UserRole } from '../../types/auth'

export type ActiveApp = 'furnace' | 'rm'

// Who can open which app. The two apps share logins but no data (owner decision, 09 Dec 2026).
//
// Raw Material is visible to its three floor roles and, while it is being built, to the Owner
// only. Plant Head is added here at go-live (Dev Plan phase 8) — a one-line change.
// Until then the Owner's own login can still open it while acting as Plant Head in test mode
// (canSwitchRole), to try the approval flow from both sides.
const RM_OFFICE_ROLES: UserRole[] = ['admin_owner']

export function canOpenRmApp(user: AppUser): boolean {
  if (isRmFloorRole(user.role) || RM_OFFICE_ROLES.includes(user.role)) return true
  return user.role === 'plant_head' && user.canSwitchRole === true
}

export function canOpenFurnaceApp(role: UserRole): boolean {
  return !isRmFloorRole(role)
}

/** True when this login can move between both apps, so the switch is shown. */
export function canSwitchApps(user: AppUser): boolean {
  return canOpenRmApp(user) && canOpenFurnaceApp(user.role)
}

const ACTIVE_APP_KEY = 'ars.activeApp'

export function loadActiveApp(user: AppUser): ActiveApp {
  if (!canOpenFurnaceApp(user.role)) return 'rm'
  if (!canOpenRmApp(user)) return 'furnace'
  return localStorage.getItem(ACTIVE_APP_KEY) === 'rm' ? 'rm' : 'furnace'
}

export function saveActiveApp(app: ActiveApp): void {
  localStorage.setItem(ACTIVE_APP_KEY, app)
}
