import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { uploadAllPending } from '../../lib/pendingUploads'
import { UnsentUploadsDialog } from './UnsentUploadsDialog'

// Sign out that never silently leaves entries behind: upload everything still waiting on this
// device (both apps' queues — see src/lib/pendingUploads.ts), and if some cannot go, warn first.
// Shared by the Furnace and Raw Material top bars.
export function useSafeSignOut() {
  const { signOut, user } = useAuth()
  const [signingOut, setSigningOut] = useState(false)
  const [unsentCount, setUnsentCount] = useState<number | null>(null)

  async function handleSignOut() {
    if (!user) return void signOut()
    setSigningOut(true)
    const remaining = await uploadAllPending(user)
    setSigningOut(false)
    if (remaining > 0) {
      setUnsentCount(remaining)
      return
    }
    await signOut()
  }

  const dialog =
    unsentCount != null ? (
      <UnsentUploadsDialog
        count={unsentCount}
        onStay={() => setUnsentCount(null)}
        onSignOutAnyway={() => {
          setUnsentCount(null)
          void signOut()
        }}
      />
    ) : null

  return { handleSignOut, signingOut, dialog }
}
