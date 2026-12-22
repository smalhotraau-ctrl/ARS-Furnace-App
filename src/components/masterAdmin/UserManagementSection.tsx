import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { BilingualText } from '../ui/BilingualText'
import { DeskTd, DesktopTable } from '../ui/DesktopTable'
import { ALL_USER_ROLES, ROLE_LABELS, type UserRole } from '../../types/auth'
import type { ManagedUser, UserChangeRequest } from '../../types/userManagement'

interface UserManagementSectionProps {
  users: ManagedUser[]
  requests: UserChangeRequest[]
  canPropose: boolean
  canDecide: boolean
  revealedPin: { username: string; pin: string } | null
  onDismissPin: () => void
  onProposeCreate: (username: string, role: UserRole) => Promise<void>
  // Owner only: create a login straight away (no approval step); the PIN shows once.
  onCreateDirect?: (username: string, role: UserRole) => Promise<void>
  onProposeRevoke: (target: ManagedUser) => Promise<void>
  onDecide: (request: UserChangeRequest, approve: boolean, note: string | null) => Promise<void>
  // Owner only: set a new PIN for a login that forgot theirs (shown once via revealedPin).
  onResetPin?: (target: ManagedUser) => Promise<void>
  // Owner only: set the roles a person may work as (they switch with "Working as").
  onSetRoles?: (target: ManagedUser, roles: UserRole[]) => Promise<void>
  // Roles offered for a new login. The Furnace app offers Furnace roles; the Raw Material app
  // offers its own three roles (each app manages its own logins).
  assignableRoles?: UserRole[]
}

const FURNACE_ASSIGNABLE_ROLES: UserRole[] = ['supervisor', 'qa', 'plant_head', 'admin_owner', 'fg_dispatch', 'maintenance']

export function UserManagementSection({
  users,
  requests,
  canPropose,
  canDecide,
  revealedPin,
  onDismissPin,
  onProposeCreate,
  onCreateDirect,
  onProposeRevoke,
  onDecide,
  onResetPin,
  onSetRoles,
  assignableRoles = FURNACE_ASSIGNABLE_ROLES,
}: UserManagementSectionProps) {
  const { t } = useLanguage()
  const [username, setUsername] = useState('')
  const [role, setRole] = useState<UserRole>(assignableRoles[0])
  const [submitting, setSubmitting] = useState(false)
  const [noteByRequest, setNoteByRequest] = useState<Record<string, string>>({})
  const [confirmReset, setConfirmReset] = useState<string | null>(null)
  const [resetting, setResetting] = useState<string | null>(null)
  const canReset = canDecide && Boolean(onResetPin)
  const canEditRoles = canDecide && Boolean(onSetRoles)
  const [editing, setEditing] = useState<{ user: ManagedUser; roles: UserRole[] } | null>(null)
  const [savingRoles, setSavingRoles] = useState(false)
  const roleName = (r: UserRole) => t(ROLE_LABELS[r].en, ROLE_LABELS[r].hi)
  // "Plant Manager + Commercial", with the role they are working as now first.
  const rolesText = (u: ManagedUser) =>
    [u.role, ...u.assigned_roles.filter((r) => r !== u.role)].map(roleName).join(' + ')

  async function saveRoles() {
    if (!editing || !onSetRoles || editing.roles.length === 0) return
    setSavingRoles(true)
    try {
      await onSetRoles(editing.user, editing.roles)
      setEditing(null)
    } finally {
      setSavingRoles(false)
    }
  }

  const editRolesButton = (u: ManagedUser) =>
    canEditRoles && u.active ? (
      <button
        type="button"
        onClick={() => setEditing({ user: u, roles: [...u.assigned_roles] })}
        className="min-h-10 rounded-lg px-3 text-sm font-semibold text-emerald-300 hover:bg-slate-800"
      >
        {t('Edit roles', 'भूमिकाएँ बदलें')}
      </button>
    ) : null

  async function handleReset(u: ManagedUser) {
    if (!onResetPin) return
    if (confirmReset !== u.id) return setConfirmReset(u.id)
    setConfirmReset(null)
    setResetting(u.id)
    try {
      await onResetPin(u)
    } finally {
      setResetting(null)
    }
  }

  const resetButton = (u: ManagedUser) =>
    canReset && u.active ? (
      <button
        type="button"
        disabled={resetting === u.id}
        onClick={() => void handleReset(u)}
        className={`min-h-10 rounded-lg px-3 text-sm font-semibold disabled:opacity-40 ${
          confirmReset === u.id ? 'bg-amber-500 text-on-accent' : 'text-sky-300 hover:bg-slate-800'
        }`}
      >
        {resetting === u.id
          ? t('Resetting…', 'रीसेट हो रहा…')
          : confirmReset === u.id
            ? t('Tap again: new PIN', 'फिर दबाएँ: नया पिन')
            : t('Reset PIN', 'पिन रीसेट')}
      </button>
    ) : null

  const actionLabel = (action: UserChangeRequest['action']) =>
    action === 'create'
      ? t('New login', 'नया लॉगिन')
      : action === 'reset_pin'
        ? t('PIN reset', 'पिन रीसेट')
        : action === 'roles_change'
          ? t('Roles changed', 'भूमिकाएँ बदलीं')
          : t('Revoke', 'रद्द')
  const historyRoles = (req: UserChangeRequest) =>
    req.action === 'roles_change' && req.payload.roles
      ? req.payload.roles.map(roleName).join(' + ')
      : ROLE_LABELS[req.payload.role]
        ? roleName(req.payload.role)
        : '—'

  const pending = requests.filter((r) => r.status === 'pending')
  const decided = requests.filter((r) => r.status !== 'pending')
  const pendingRevokeIds = new Set(pending.filter((r) => r.action === 'revoke' && r.target_id).map((r) => r.target_id as string))

  const ownerCreates = canDecide && Boolean(onCreateDirect)

  async function submitCreate() {
    if (!username.trim()) return
    setSubmitting(true)
    try {
      if (ownerCreates && onCreateDirect) await onCreateDirect(username, role)
      else await onProposeCreate(username, role)
      setUsername('')
      setRole(assignableRoles[0])
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="space-y-6">
      <BilingualText as="h2" en="User Management" hi="यूज़र प्रबंधन" className="text-lg font-semibold text-slate-100" />
      <p className="text-sm text-slate-400">
        {t(
          'Admin creates logins directly. Plant Manager can propose a new login or a revoke for the Admin to approve.',
          'एडमिन सीधे लॉगिन बनाते हैं। प्लांट मैनेजर नया लॉगिन या रद्द करने का प्रस्ताव एडमिन की स्वीकृति के लिए भेज सकता है।',
        )}
      </p>

      {revealedPin && (
        <div className="space-y-3 rounded-2xl border-2 border-emerald-400 bg-emerald-950/40 p-5">
          <p className="text-sm font-bold uppercase tracking-wide text-emerald-300">
            {t('PIN — show once, then gone', 'पिन — एक बार दिखाएँ, फिर नहीं')}
          </p>
          <p className="text-slate-100">
            {t('Relay this PIN to', 'यह पिन दें')} <span className="font-semibold">{revealedPin.username}</span>
          </p>
          <p className="text-center font-mono text-5xl font-bold tracking-[0.3em] text-emerald-200">{revealedPin.pin}</p>
          <p className="text-xs text-slate-400">
            {t(
              'This PIN is the login password. It is not stored anywhere else and will not be shown again.',
              'यह पिन लॉगिन पासवर्ड है। यह कहीं और संग्रहीत नहीं है और फिर नहीं दिखाया जाएगा।',
            )}
          </p>
          <button
            type="button"
            onClick={onDismissPin}
            className="min-h-12 w-full rounded-xl bg-emerald-500 text-sm font-semibold text-on-accent"
          >
            {t("I've written it down", 'मैंने लिख लिया है')}
          </button>
        </div>
      )}

      {(canPropose || ownerCreates) && (
        <div className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/50 p-4">
          {ownerCreates ? (
            <BilingualText as="h3" en="Create new login" hi="नया लॉगिन बनाएँ" className="font-semibold text-slate-100" />
          ) : (
            <BilingualText as="h3" en="Propose new login" hi="नया लॉगिन प्रस्तावित करें" className="font-semibold text-slate-100" />
          )}
          <div className="space-y-3 lg:grid lg:grid-cols-[1fr_1fr_auto] lg:items-end lg:gap-3 lg:space-y-0">
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-slate-300">{t('Username *', 'उपयोगकर्ता नाम *')}</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="off"
                className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-4 lowercase"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-slate-300">{t('Role *', 'भूमिका *')}</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full min-h-12 rounded-xl border border-slate-600 bg-slate-800 px-4"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {t(ROLE_LABELS[r].en, ROLE_LABELS[r].hi)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!username.trim() || submitting}
              onClick={() => void submitCreate()}
              className="min-h-12 w-full rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-on-accent disabled:opacity-50 lg:w-auto"
            >
              {submitting
                ? t('Creating…', 'बन रहा है…')
                : ownerCreates
                  ? t('Create login', 'लॉगिन बनाएँ')
                  : t('Submit for Admin approval', 'एडमिन की स्वीकृति के लिए भेजें')}
            </button>
          </div>
        </div>
      )}

      {(canDecide || pending.length > 0) && (
        <div className="space-y-3">
          <BilingualText as="h3" en="Pending user requests" hi="लंबित यूज़र अनुरोध" className="font-semibold text-slate-100" />
          {pending.length === 0 && <p className="text-sm text-slate-400">{t('Nothing pending', 'कुछ भी लंबित नहीं')}</p>}
          <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
            {pending.map((req) => (
            <div key={req.id} className="space-y-3 rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4">
              <p className="font-semibold text-slate-100">
                {req.action === 'create' ? t('New login', 'नया लॉगिन') : t('Revoke login', 'लॉगिन रद्द करें')} ·{' '}
                {req.payload.username} ({t(ROLE_LABELS[req.payload.role].en, ROLE_LABELS[req.payload.role].hi)})
              </p>
              <p className="text-xs text-slate-500">{new Date(req.requested_at).toLocaleString()}</p>
              {canDecide && (
                <>
                  <textarea
                    value={noteByRequest[req.id] ?? ''}
                    onChange={(e) => setNoteByRequest((prev) => ({ ...prev, [req.id]: e.target.value }))}
                    rows={2}
                    placeholder={t('Decision note (optional)', 'निर्णय टिप्पणी (वैकल्पिक)')}
                    className="w-full rounded-xl border border-slate-600 bg-slate-900 px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void onDecide(req, false, noteByRequest[req.id] ?? null)}
                      className="flex-1 min-h-12 rounded-xl border border-red-500/40 text-sm font-semibold text-red-300"
                    >
                      {t('Reject', 'अस्वीकार')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDecide(req, true, noteByRequest[req.id] ?? null)}
                      className="flex-1 min-h-12 rounded-xl bg-emerald-500 text-sm font-semibold text-on-accent"
                    >
                      {t('Approve', 'स्वीकृत')}
                    </button>
                  </div>
                </>
              )}
            </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <BilingualText as="h3" en="Existing logins" hi="मौजूदा लॉगिन" className="font-semibold text-slate-100" />
        {editing && (
          <div className="space-y-3 rounded-2xl border-2 border-emerald-500/60 bg-slate-900/60 p-4" role="dialog" aria-label={t('Edit roles', 'भूमिकाएँ बदलें')}>
            <p className="text-lg font-bold text-slate-100">
              {t('Roles for', 'भूमिकाएँ')} {editing.user.username}
            </p>
            <p className="text-sm text-slate-400">
              {t(
                'Tick every role this person may work as. With 2 or more, they get a "Working as" switch next to Sign out.',
                'यह व्यक्ति जिन भूमिकाओं में काम कर सकता है, सब चुनें। 2 या अधिक होने पर साइन आउट के पास "भूमिका" स्विच मिलेगा।',
              )}
            </p>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {ALL_USER_ROLES.map((r) => {
                const on = editing.roles.includes(r)
                return (
                  <label
                    key={r}
                    className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm font-semibold ${
                      on ? 'border-emerald-500 bg-emerald-950/40 text-emerald-100' : 'border-slate-600 text-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setEditing({
                          ...editing,
                          roles: on ? editing.roles.filter((x) => x !== r) : [...editing.roles, r],
                        })
                      }
                      className="h-5 w-5"
                    />
                    {roleName(r)}
                  </label>
                )
              })}
            </div>
            {editing.roles.length === 0 && (
              <p className="text-sm text-amber-300">{t('Pick at least one role.', 'कम से कम एक भूमिका चुनें।')}</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingRoles}
                onClick={() => setEditing(null)}
                className="min-h-12 flex-1 rounded-xl border border-slate-600 text-sm font-semibold text-slate-200"
              >
                {t('Cancel', 'रद्द करें')}
              </button>
              <button
                type="button"
                disabled={savingRoles || editing.roles.length === 0}
                onClick={() => void saveRoles()}
                className="min-h-12 flex-1 rounded-xl bg-emerald-500 text-sm font-semibold text-on-accent disabled:opacity-50"
              >
                {savingRoles ? t('Saving…', 'सेव हो रहा है…') : t('Save roles', 'भूमिकाएँ सेव करें')}
              </button>
            </div>
          </div>
        )}
        <ul className="space-y-2 lg:hidden">
          {users.map((u) => (
            <li key={u.id} className="flex items-center justify-between rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3">
              <div>
                <p className="font-semibold text-slate-100">{u.username}</p>
                <p className="text-sm text-slate-400">
                  {rolesText(u)} ·{' '}
                  {u.active ? (
                    <span className="text-emerald-400">{t('Active', 'सक्रिय')}</span>
                  ) : (
                    <span className="text-red-400">{t('Revoked', 'रद्द')}</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap justify-end gap-1">
                {editRolesButton(u)}
                {resetButton(u)}
                {canPropose && u.active && (
                  <button
                    type="button"
                    disabled={pendingRevokeIds.has(u.id)}
                    onClick={() => void onProposeRevoke(u)}
                    className="min-h-10 rounded-lg px-3 text-sm font-semibold text-red-300 hover:bg-red-950/40 disabled:opacity-40"
                  >
                    {pendingRevokeIds.has(u.id) ? t('Pending', 'लंबित') : t('Revoke', 'रद्द करें')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {users.length === 0 && <p className="text-sm text-slate-400">{t('No users yet', 'अभी कोई यूज़र नहीं')}</p>}
        {users.length > 0 && (
          <DesktopTable
            columns={[
              t('Username', 'उपयोगकर्ता नाम'),
              t('Role', 'भूमिका'),
              t('Status', 'स्थिति'),
              ...(canPropose || canReset ? [t('Actions', 'कार्रवाई')] : []),
            ]}
          >
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-800/40">
                <DeskTd className="font-semibold text-slate-100">{u.username}</DeskTd>
                <DeskTd>{rolesText(u)}</DeskTd>
                <DeskTd>
                  {u.active ? (
                    <span className="text-emerald-400">{t('Active', 'सक्रिय')}</span>
                  ) : (
                    <span className="text-red-400">{t('Revoked', 'रद्द')}</span>
                  )}
                </DeskTd>
                {(canPropose || canReset) && (
                  <DeskTd>
                    {editRolesButton(u)}
                    {resetButton(u)}
                    {canPropose && u.active ? (
                      <button
                        type="button"
                        disabled={pendingRevokeIds.has(u.id)}
                        onClick={() => void onProposeRevoke(u)}
                        className="min-h-10 rounded-lg px-3 text-sm font-semibold text-red-300 hover:bg-red-950/40 disabled:opacity-40"
                      >
                        {pendingRevokeIds.has(u.id) ? t('Pending', 'लंबित') : t('Revoke', 'रद्द करें')}
                      </button>
                    ) : !u.active ? (
                      '—'
                    ) : null}
                  </DeskTd>
                )}
              </tr>
            ))}
          </DesktopTable>
        )}
      </div>

      {decided.length > 0 && (
        <div className="space-y-2">
          <BilingualText as="h3" en="History" hi="इतिहास" className="font-semibold text-slate-300" />
          <ul className="space-y-2 lg:hidden">
            {decided.map((req) => (
              <li key={req.id} className="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-sm text-slate-400">
                {actionLabel(req.action)} · {req.payload.username} ·{' '}
                {req.status === 'approved' ? (
                  <span className="text-emerald-400">{t('Approved', 'स्वीकृत')}</span>
                ) : (
                  <span className="text-red-400">{t('Rejected', 'अस्वीकृत')}</span>
                )}
              </li>
            ))}
          </ul>
          <DesktopTable
            columns={[
              t('Action', 'कार्रवाई'),
              t('Username', 'उपयोगकर्ता नाम'),
              t('Role', 'भूमिका'),
              t('Status', 'स्थिति'),
              t('Requested', 'अनुरोधित'),
            ]}
          >
            {decided.map((req) => (
              <tr key={req.id} className="hover:bg-slate-800/40">
                <DeskTd>{actionLabel(req.action)}</DeskTd>
                <DeskTd className="font-semibold text-slate-100">{req.payload.username}</DeskTd>
                <DeskTd>{historyRoles(req)}</DeskTd>
                <DeskTd className={req.status === 'approved' ? 'text-emerald-400' : 'text-red-400'}>
                  {req.action === 'reset_pin' || req.action === 'roles_change' ? t('Done', 'पूर्ण') : req.status === 'approved' ? t('Approved', 'स्वीकृत') : t('Rejected', 'अस्वीकृत')}
                </DeskTd>
                <DeskTd className="whitespace-nowrap text-slate-400">
                  {new Date(req.requested_at).toLocaleString()}
                </DeskTd>
              </tr>
            ))}
          </DesktopTable>
        </div>
      )}
    </section>
  )
}
