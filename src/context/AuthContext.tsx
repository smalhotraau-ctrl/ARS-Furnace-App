import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { supabase } from '../lib/supabaseClient'
import { clearSignedIn, markSignedIn } from '../lib/sessionLimit'
import { isUserRole, type AppUser, type UserRole } from '../types/auth'

interface AuthContextValue {
  user: AppUser | null
  loading: boolean
  signIn: (username: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  isReadOnly: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export const INACTIVE_LOGIN_MESSAGE = 'User profile not found or inactive.'
export const INVALID_LOGIN_MESSAGE = 'Wrong username or PIN.'

function toAuthEmail(username: string): string {
  const trimmed = username.trim().toLowerCase()
  return trimmed.includes('@') ? trimmed : `${trimmed}@furnace.local`
}

const DEV_USER_ID = import.meta.env.VITE_DEV_USER_ID as string | undefined
const DEV_ROLE = import.meta.env.VITE_DEV_ROLE as UserRole | undefined

async function loadUserProfile(userId: string): Promise<AppUser | null> {
  const { data, error } = await supabase
    .schema('common')
    .from('users')
    .select('*')
    .eq('id', userId)
    .maybeSingle()

  // Revoked logins (common.users.active = false) must not get a session into the app — this is
  // the check User Management relies on. Returning null here makes signIn report "inactive" and
  // makes onAuthStateChange drop the user, even if the Auth password is still valid.
  if (error || !data || !data.active || !isUserRole(data.role)) return null

  return {
    id: data.id,
    username: data.username,
    role: data.role,
    canSwitchRole: data.can_switch_role === true,
    assignedRoles: Array.isArray(data.assigned_roles)
      ? (data.assigned_roles as string[]).filter(isUserRole)
      : [data.role],
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true

    async function init() {
      if (DEV_USER_ID && DEV_ROLE && isUserRole(DEV_ROLE)) {
        if (mounted) {
          // Local testing only: VITE_DEV_ROLES="plant_head,rm_office" gives the dev user several roles.
          const devRoles = String(import.meta.env.VITE_DEV_ROLES ?? '').split(',').filter(isUserRole)
          setUser({ id: DEV_USER_ID, username: 'dev-user', role: DEV_ROLE, assignedRoles: devRoles.length ? devRoles : [DEV_ROLE] })
          setLoading(false)
        }
        return
      }

      const { data: { session } } = await supabase.auth.getSession()

      if (session?.user) {
        const profile = await loadUserProfile(session.user.id)
        if (mounted) setUser(profile)
      }

      if (mounted) setLoading(false)
    }

    void init()

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (session?.user) {
        const profile = await loadUserProfile(session.user.id)
        if (mounted) setUser(profile)
      } else if (!DEV_USER_ID) {
        if (mounted) setUser(null)
      }
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  const signIn = useCallback(async (username: string, password: string) => {
    const email = toAuthEmail(username)

    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) return INVALID_LOGIN_MESSAGE

    if (data.user) {
      const profile = await loadUserProfile(data.user.id)
      if (!profile) {
        await supabase.auth.signOut()
        return INACTIVE_LOGIN_MESSAGE
      }
      markSignedIn()
      setUser(profile)
    }

    return null
  }, [])

  const signOut = useCallback(async () => {
    if (DEV_USER_ID) {
      setUser(null)
      return
    }
    await supabase.auth.signOut()
    clearSignedIn()
    setUser(null)
  }, [])

  const isReadOnly = user?.role === 'plant_head' || user?.role === 'admin_owner'

  const value = useMemo(
    () => ({ user, loading, signIn, signOut, isReadOnly }),
    [user, loading, signIn, signOut, isReadOnly],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
