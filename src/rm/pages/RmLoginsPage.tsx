import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { UserManagementSection } from '../../components/masterAdmin/UserManagementSection'
import { readableError } from '../../lib/errorMessage'
import {
  decideUserChangeRequest,
  fetchAllUsers,
  fetchUserChangeRequests,
  proposeUserCreate,
  proposeUserRevoke,
  requestsInScope,
  resetUserPin,
  setUserRoles,
  usersInScope,
} from '../../lib/userManagementService'
import type { UserRole } from '../../types/auth'
import type { ManagedUser, UserChangeRequest } from '../../types/userManagement'

const RM_ROLES: UserRole[] = ['rm_gate', 'rm_iqc', 'rm_office']

// Raw Material logins: same login system and approval flow as the Furnace app (Plant Head
// proposes, Owner approves and gets a one-time PIN), but this screen shows and creates only the
// two Raw Material roles. Furnace logins stay on the Furnace Master Admin screen.
export function RmLoginsPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [requests, setRequests] = useState<UserChangeRequest[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [revealedPin, setRevealedPin] = useState<{ username: string; pin: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const [allUsers, allRequests] = await Promise.all([fetchAllUsers(), fetchUserChangeRequests()])
      setUsers(usersInScope(allUsers, 'rm'))
      setRequests(requestsInScope(allRequests, 'rm'))
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  if (!user) return null

  async function guarded(action: () => Promise<void>) {
    try {
      await action()
      await load()
    } catch (err) {
      setError(readableError(err, t))
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Raw Material logins', 'कच्चा माल लॉगिन')}</h1>
        <p className="text-sm text-slate-400">
          {t(
            'Security & Gate, Inward QC and Commercial. Give each person their own login. These logins open only the Raw Material app.',
            'सिक्योरिटी व गेट, इनवर्ड क्यूसी और कमर्शियल। हर व्यक्ति को अपना लॉगिन दें। ये लॉगिन केवल कच्चा माल ऐप खोलते हैं।',
          )}
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-sm text-rose-200">
          {error}
        </p>
      )}
      {loading ? (
        <p className="text-sm text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>
      ) : (
        <UserManagementSection
          users={users}
          requests={requests}
          assignableRoles={RM_ROLES}
          canPropose={user.role === 'plant_head'}
          canDecide={user.role === 'admin_owner'}
          revealedPin={revealedPin}
          onDismissPin={() => setRevealedPin(null)}
          onProposeCreate={(username: string, role: UserRole) =>
            guarded(async () => {
              await proposeUserCreate(user, { username, role })
            })
          }
          onProposeRevoke={(target: ManagedUser) =>
            guarded(async () => {
              await proposeUserRevoke(user, target)
            })
          }
          onCreateDirect={(username: string, nextRole: UserRole) =>
            guarded(async () => {
              // Owner: the request is created and approved in one go; the PIN shows once.
              const request = await proposeUserCreate(user, { username, role: nextRole })
              const result = await decideUserChangeRequest(user, request, true, 'Created directly by Admin')
              if (result.pin) setRevealedPin({ username: request.payload.username, pin: result.pin })
            })
          }
          onSetRoles={(target: ManagedUser, roles: UserRole[]) =>
            guarded(async () => {
              await setUserRoles(target, roles)
            })
          }
          onResetPin={(target: ManagedUser) =>
            guarded(async () => {
              setRevealedPin(await resetUserPin(target))
            })
          }
          onDecide={(request, approve, note) =>
            guarded(async () => {
              const result = await decideUserChangeRequest(user, request, approve, note)
              if (result.pin) setRevealedPin({ username: request.payload.username, pin: result.pin })
            })
          }
        />
      )}
    </main>
  )
}
