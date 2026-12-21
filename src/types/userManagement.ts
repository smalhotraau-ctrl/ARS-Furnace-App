import type { UserRole } from './auth'

export type UserChangeAction = 'create' | 'revoke' | 'reset_pin' | 'roles_change'
export type UserChangeStatus = 'pending' | 'approved' | 'rejected'

export interface ManagedUser {
  id: string
  username: string
  role: UserRole
  active: boolean
  created_at: string
  /** Roles this person may work as (migration 52); `role` is the one they are working as now. */
  assigned_roles: UserRole[]
}

export interface UserCreatePayload {
  username: string
  role: UserRole
  roles?: UserRole[]
}

export interface UserRevokePayload {
  username: string
  role: UserRole
  /** roles_change only: the new and previous role lists. */
  roles?: UserRole[]
  previous_roles?: UserRole[]
}

export interface UserChangeRequest {
  id: string
  action: UserChangeAction
  target_id: string | null
  payload: UserCreatePayload | UserRevokePayload
  requested_by: string
  requested_at: string
  status: UserChangeStatus
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
}
