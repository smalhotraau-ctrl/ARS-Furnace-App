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
  supervisor: { en: 'Production Supervisor', hi: 'प्रोडक्शन सुपरवाइज़र' },
  qa: { en: 'Quality Control', hi: 'क्वालिटी कंट्रोल' },
  plant_head: { en: 'Plant Manager', hi: 'प्लांट मैनेजर' },
  admin_owner: { en: 'Admin', hi: 'एडमिन' },
  rm_gate: { en: 'Security & Gate', hi: 'सिक्योरिटी व गेट' },
  rm_iqc: { en: 'Inward QC', hi: 'इनवर्ड क्यूसी' },
  rm_office: { en: 'Commercial', hi: 'कमर्शियल' },
  fg_dispatch: { en: 'Dispatch & Logistics', hi: 'डिस्पैच व लॉजिस्टिक्स' },
  maintenance: { en: 'Maintenance', hi: 'मेंटेनेंस' },
}, { en: 'Other role', hi: 'अन्य भूमिका' })
