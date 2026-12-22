import { isRmOnlyRole, type AppUser, type UserRole } from '../../types/auth'

export type ActiveApp = 'furnace' | 'rm' | 'mnt'

// Who can open which app. The two apps share logins but no data (owner decision, 09 Dec 2026).
//
// Raw Material is visible to its two floor roles (Gate Entry, IQC Supervisor) and to Plant Head
// and Owner, who switch between the two apps from the top bar. Plant Head was opened for the
// trial on 11 Dec 2026 (owner decision), so they can check and print IQC reports.
const RM_OFFICE_ROLES: UserRole[] = ['plant_head', 'admin_owner']

export function canOpenRmApp(user: AppUser): boolean {
  return isRmOnlyRole(user.role) || RM_OFFICE_ROLES.includes(user.role)
}

export function canOpenFurnaceApp(role: UserRole): boolean {
  return !isRmOnlyRole(role) && role !== 'maintenance'
}

// Maintenance (migration 60): its own login, plus Plant Head and Owner through the switch.
// Supervisors report breakdowns from a tab inside the Furnace app instead.
export function canOpenMntApp(role: UserRole): boolean {
  return role === 'maintenance' || RM_OFFICE_ROLES.includes(role)
}

/** True when this login can move between both apps, so the switch is shown. */
export function canSwitchApps(user: AppUser): boolean {
  return canOpenRmApp(user) && canOpenFurnaceApp(user.role)
}

const ACTIVE_APP_KEY = 'ars.activeApp'

export function loadActiveApp(user: AppUser): ActiveApp {
  if (user.role === 'maintenance') return 'mnt'
  if (!canOpenFurnaceApp(user.role)) return 'rm'
  if (!canOpenRmApp(user)) return 'furnace'
  const saved = localStorage.getItem(ACTIVE_APP_KEY)
  return saved === 'rm' || (saved === 'mnt' && canOpenMntApp(user.role)) ? saved : 'furnace'
}

export function saveActiveApp(app: ActiveApp): void {
  localStorage.setItem(ACTIVE_APP_KEY, app)
}
