// Furnace roles and Raw Material (RM) roles share one login list (common.users).
// Plant Head and Owner are shared; the three rm_* roles belong to the Raw Material app only and
// have no access to Furnace data (Furnace database rules name their roles explicitly).
export type FurnaceFloorRole = 'supervisor' | 'qa'
export type RmFloorRole = 'rm_supervisor' | 'rm_store' | 'rm_iqc'
export type UserRole = FurnaceFloorRole | 'plant_head' | 'admin_owner' | RmFloorRole

export const ALL_USER_ROLES: UserRole[] = [
  'supervisor',
  'qa',
  'plant_head',
  'admin_owner',
  'rm_supervisor',
  'rm_store',
  'rm_iqc',
]

export function isUserRole(value: string): value is UserRole {
  return (ALL_USER_ROLES as string[]).includes(value)
}

export function isRmFloorRole(role: UserRole): role is RmFloorRole {
  return role === 'rm_supervisor' || role === 'rm_store' || role === 'rm_iqc'
}

export interface AppUser {
  id: string
  username: string
  role: UserRole
  // Only the owner's own login: may switch role for testing (database-enforced, migration 36).
  canSwitchRole?: boolean
}

export const ROLE_LABELS: Record<UserRole, { en: string; hi: string }> = {
  supervisor: { en: 'Supervisor', hi: 'सुपरवाइज़र' },
  qa: { en: 'QA', hi: 'गुणवत्ता जांच' },
  plant_head: { en: 'Plant Head', hi: 'प्लांट प्रमुख' },
  admin_owner: { en: 'Owner', hi: 'मालिक' },
  rm_supervisor: { en: 'RM Supervisor', hi: 'कच्चा माल सुपरवाइज़र' },
  rm_store: { en: 'Store Person', hi: 'स्टोर कर्मचारी' },
  rm_iqc: { en: 'IQC', hi: 'आवक गुणवत्ता जांच' },
}
