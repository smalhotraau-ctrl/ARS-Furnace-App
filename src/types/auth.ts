import { withFallback } from '../lib/safeLookup'
// Furnace roles and Raw Material (RM) roles share one login list (common.users).
// Plant Head and Owner are shared; the two rm_* roles belong to the Raw Material app only and
// have no access to Furnace data (Furnace database rules name their roles explicitly).
export type FurnaceFloorRole = 'supervisor' | 'qa'
export type RmFloorRole = 'rm_gate' | 'rm_iqc'
/** Raw Material office: checks gate entries against the paper bill (desktop). */
export type RmOfficeRole = 'rm_office'
/** Furnace finished goods: bundling and dispatch (with the big weighbridge). Phone. */
export type FgDispatchRole = 'fg_dispatch'
/** Maintenance app: daily machine checks and repairs (migration 60). Phone. */
export type MaintenanceRole = 'maintenance'
export type UserRole = FurnaceFloorRole | 'plant_head' | 'admin_owner' | RmFloorRole | RmOfficeRole | FgDispatchRole | MaintenanceRole

export const ALL_USER_ROLES: UserRole[] = [
  'supervisor',
  'qa',
  'plant_head',
  'admin_owner',
  'rm_gate',
  'rm_iqc',
  'rm_office',
  'fg_dispatch',
  'maintenance',
]

export function isUserRole(value: string): value is UserRole {
  return (ALL_USER_ROLES as string[]).includes(value)
}

/** Any login that belongs only to the Raw Material app. */
export function isRmOnlyRole(role: UserRole): boolean {
  return role === 'rm_gate' || role === 'rm_iqc' || role === 'rm_office'
}

export function isRmFloorRole(role: UserRole): role is RmFloorRole {
  return role === 'rm_gate' || role === 'rm_iqc'
}

export interface AppUser {
  id: string
  username: string
  role: UserRole
  // Only the owner's own login: may switch role for testing (database-enforced, migration 36).
  canSwitchRole?: boolean
  /** Roles the Owner assigned to this person (migration 52). 2+ roles = "Working as" switch. */
  assignedRoles?: UserRole[]
}

export const ROLE_LABELS: Record<UserRole, { en: string; hi: string }> = withFallback({
  supervisor: { en: 'Supervisor', hi: 'सुपरवाइज़र' },
  qa: { en: 'QA', hi: 'गुणवत्ता जांच' },
  plant_head: { en: 'Plant Head', hi: 'प्लांट प्रमुख' },
  admin_owner: { en: 'Owner', hi: 'मालिक' },
  rm_gate: { en: 'Gate Entry', hi: 'गेट एंट्री' },
  rm_iqc: { en: 'IQC Supervisor', hi: 'आईक्यूसी सुपरवाइज़र' },
  rm_office: { en: 'Office', hi: 'ऑफ़िस' },
  fg_dispatch: { en: 'Dispatch', hi: 'डिस्पैच' },
  maintenance: { en: 'Maintenance', hi: 'मेंटेनेंस' },
}, { en: 'Other role', hi: 'अन्य भूमिका' })
