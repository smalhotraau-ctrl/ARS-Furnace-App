import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { AppUser, UserRole } from '../../types/auth'
import { ALL_USER_ROLES, ROLE_LABELS } from '../../types/auth'
import { useLanguage } from '../../context/LanguageContext'
import { uploadAllPending } from '../../lib/pendingUploads'
import { readableError } from '../../lib/errorMessage'

const ALL_ROLES: UserRole[] = ALL_USER_ROLES

// Two uses of the same switch:
// - "Working as": a person the Owner gave 2+ roles (migration 52) switches between THOSE roles.
// - Test mode: lets the OWNER's own login act as any role, to try a heat end to end.
// Shown only when the login has can_switch_role (migration 36 sets it for the owner only); the
// database function common.switch_my_role() refuses everyone else, so hiding it here is not the
// protection — it is just tidy.
//
// Saves still waiting on the device are uploaded under the current role first: every database
// permission check uses the role at the moment the save reaches the server, so a queued
// Supervisor save sent after switching to Owner would be refused.
export function DevRoleSwitcher({ user }: { user: AppUser }) {
  const { t } = useLanguage()
  const [updating, setUpdating] = useState(false)

  const testMode = user.canSwitchRole === true
  const ownRoles = user.assignedRoles ?? [user.role]
  if (!testMode && ownRoles.length < 2) return null
  const roles = testMode ? ALL_ROLES : ALL_ROLES.filter((r) => ownRoles.includes(r))

  async function handleChange(nextRole: UserRole) {
    if (nextRole === user.role || updating) return
    setUpdating(true)
    const remaining = await uploadAllPending(user)
    if (remaining > 0) {
      const proceed = navigator.onLine
        ? window.confirm(
            t(
              `${remaining} saved entries on this device could not be uploaded: the server refused them (for example, an entry made in another role). Switch anyway?`,
              `इस डिवाइस की ${remaining} एंट्री अपलोड नहीं हो सकीं: सर्वर ने उन्हें अस्वीकार किया (जैसे किसी अन्य भूमिका में बनी एंट्री)। फिर भी बदलें?`,
            ),
          )
        : (window.alert(
            t(
              `${remaining} entries are not uploaded yet because there is no internet. Connect and try again, so they are not lost.`,
              `इंटरनेट न होने से ${remaining} एंट्री अभी अपलोड नहीं हुईं। जोड़कर फिर कोशिश करें, ताकि वे खोएं नहीं।`,
            ),
          ),
          false)
      if (!proceed) {
        setUpdating(false)
        return
      }
    }

    const { error } = await supabase.schema('common').rpc('switch_my_role', { new_role: nextRole })
    if (error) {
      window.alert(readableError(error, t))
      setUpdating(false)
      return
    }
    // Reload so every screen picks up the new role.
    window.location.reload()
  }

  return (
    <div
      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 ${
        testMode ? 'border-amber-500/50 bg-amber-950/30' : 'border-emerald-500/50 bg-emerald-950/30'
      }`}
    >
      <span className={`text-[10px] font-bold uppercase tracking-wide ${testMode ? 'text-amber-300' : 'text-emerald-300'}`}>
        {testMode ? t('Test mode', 'टेस्ट मोड') : t('Working as', 'भूमिका')}
      </span>
      <select
        value={user.role}
        disabled={updating}
        onChange={(e) => void handleChange(e.target.value as UserRole)}
        className={`min-h-8 rounded-md border bg-slate-900 px-2 text-xs font-semibold disabled:opacity-50 ${
          testMode ? 'border-amber-500/40 text-amber-100' : 'border-emerald-500/40 text-emerald-100'
        }`}
        aria-label={testMode ? t('Act as role (test mode)', 'भूमिका बदलें (टेस्ट मोड)') : t('Working as role', 'किस भूमिका में काम')}
      >
        {roles.map((role) => (
          <option key={role} value={role}>
            {t(ROLE_LABELS[role].en, ROLE_LABELS[role].hi)}
          </option>
        ))}
      </select>
    </div>
  )
}
