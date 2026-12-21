import type { AppUser, UserRole } from '../types/auth'

// Automatic sign-out (owner decision, Dec 2026): floor logins sign in once per shift, so each
// shift's entries carry the right name and people keep using their PIN.
// Floor roles: 12 hours after sign-in. Plant Head, Office and Owner: 7 days.

const STAMP_KEY = 'furnace:signed_in_at'
const REASON_KEY = 'furnace:signed_out_reason'
const HOUR = 60 * 60 * 1000
export const FLOOR_SIGN_IN_HOURS = 12
export const DESK_SIGN_IN_HOURS = 7 * 24

const DESK_ROLES: UserRole[] = ['plant_head', 'admin_owner', 'rm_office']

/** Hours a sign-in lasts. A person who also holds a desk role (or the Owner's test login) gets 7 days. */
export function signInHours(user: AppUser): number {
  const roles = [user.role, ...(user.assignedRoles ?? [])]
  if (user.canSwitchRole || roles.some((r) => DESK_ROLES.includes(r))) return DESK_SIGN_IN_HOURS
  return FLOOR_SIGN_IN_HOURS
}

export function markSignedIn(at = Date.now()): void {
  try {
    localStorage.setItem(STAMP_KEY, String(at))
    sessionStorage.removeItem(REASON_KEY)
  } catch {
    // Storage blocked: the sign-in still works, it just never times out on this browser.
  }
}

export function clearSignedIn(): void {
  try {
    localStorage.removeItem(STAMP_KEY)
  } catch {
    // ignore
  }
}

/** When this phone signed in. Sessions from before this rule get "now", so nobody is thrown out at once. */
export function signedInAt(): number {
  try {
    const stored = Number(localStorage.getItem(STAMP_KEY))
    if (stored > 0) return stored
  } catch {
    return Date.now()
  }
  markSignedIn()
  return Date.now()
}

export function signInExpired(user: AppUser, now = Date.now()): boolean {
  return now - signedInAt() >= signInHours(user) * HOUR
}

export function noteExpiredSignOut(): void {
  try {
    sessionStorage.setItem(REASON_KEY, 'expired')
  } catch {
    // ignore
  }
}

/** True once, on the login screen, right after an automatic sign-out. */
export function wasSignedOutForTime(): boolean {
  try {
    return sessionStorage.getItem(REASON_KEY) === 'expired'
  } catch {
    return false
  }
}
