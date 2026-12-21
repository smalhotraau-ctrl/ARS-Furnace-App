import { useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { uploadAllPending } from '../../lib/pendingUploads'
import { noteExpiredSignOut, signInExpired } from '../../lib/sessionLimit'

// Signs the person out once their sign-in time is over (12 hours floor, 7 days desk; see
// lib/sessionLimit). Checked only when the app opens or comes back on screen, never mid-entry.
// Entries still on the phone are uploaded first; if any can't be sent (no internet), the
// sign-out waits for the next check so nothing is lost.
export function SessionLimitWatcher() {
  const { user, signOut } = useAuth()

  useEffect(() => {
    if (!user || import.meta.env.VITE_DEV_USER_ID) return
    let running = false
    async function check() {
      if (running || !user || !signInExpired(user)) return
      running = true
      try {
        const remaining = await uploadAllPending(user)
        if (remaining > 0) return
        noteExpiredSignOut()
        await signOut()
      } finally {
        running = false
      }
    }
    void check()
    function onVisible() {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [user, signOut])

  return null
}
