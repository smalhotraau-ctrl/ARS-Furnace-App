import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { fetchAllUsers } from '../../lib/userManagementService'
import {
  BUILT_IN_BILLING,
  GSTIN_PATTERN,
  cleanGstin,
  partyLabel,
  decideListChange,
  fetchBillingTypes,
  fetchListChangeRequests,
  fetchMaterialTypes,
  fetchParties,
  proposeListChange,
  type BillingType,
  type ListChangeRequest,
  type MaterialType,
  type Party,
  type ProposeListChange,
} from '../lib/rmMastersService'

type Translate = (en: string, hi: string) => string

interface Data {
  billingTypes: BillingType[]
  materialTypes: MaterialType[]
  parties: Party[]
  requests: ListChangeRequest[]
  usernames: Map<string, string>
}

// PostgREST answers PGRST106 when the "material" schema is not exposed in the Data API settings.
function isSchemaNotExposed(err: unknown): boolean {
  return typeof err === 'object' && err != null && (err as { code?: unknown }).code === 'PGRST106'
}

const ALUMINIUM_BILLING = new Set(['AL_SCRAP', 'AL_INGOT'])

// Raw Material lists: billing types (fixed), material types and parties.
// Plant Head proposes changes, Owner approves; Owner's own changes apply at once. Floor roles
// see the lists read-only. Every change is logged (material.list_change_requests).
export function RmListsPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const role = user?.role
  const isOwner = role === 'admin_owner'
  const isOffice = role === 'admin_owner' || role === 'plant_head'

  const load = useCallback(async () => {
    try {
      const [billingTypes, materialTypes, parties, requests, users] = await Promise.all([
        fetchBillingTypes(),
        fetchMaterialTypes(),
        fetchParties(),
        isOffice ? fetchListChangeRequests() : Promise.resolve([]),
        isOffice ? fetchAllUsers().catch(() => []) : Promise.resolve([]),
      ])
      setData({
        billingTypes,
        materialTypes,
        parties,
        requests,
        usernames: new Map(users.map((u) => [u.id, u.username])),
      })
      setError(null)
    } catch (err) {
      setError(
        isSchemaNotExposed(err)
          ? t(
              'The Raw Material database section is not switched on yet. It will work once the setup step is done.',
              'कच्चा माल डेटाबेस अभी चालू नहीं है। सेटअप पूरा होने पर यह काम करेगा।',
            )
          : readableError(err, t),
      )
    }
  }, [isOffice, t])

  useEffect(() => {
    void load()
  }, [load])

  // Returns true when the change went through, so a form only clears on success.
  async function run(action: () => Promise<void>, doneEn: string, doneHi: string): Promise<boolean> {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      await action()
      setNotice(t(doneEn, doneHi))
      await load()
      return true
    } catch (err) {
      setError(readableError(err, t))
      return false
    } finally {
      setBusy(false)
    }
  }

  function propose(change: ProposeListChange) {
    return run(
      () => proposeListChange(change),
      isOwner ? 'Saved.' : 'Sent to Admin for approval.',
      isOwner ? 'सेव हो गया।' : 'एडमिन की स्वीकृति के लिए भेजा गया।',
    )
  }

  const pending = useMemo(() => data?.requests.filter((r) => r.status === 'pending') ?? [], [data])
  const pendingTargetIds = useMemo(() => new Set(pending.map((r) => r.targetId).filter(Boolean) as string[]), [pending])
  const history = useMemo(() => data?.requests.filter((r) => r.status !== 'pending').slice(0, 15) ?? [], [data])

  if (!user) return null

  const describe = (r: ListChangeRequest) => describeChange(r, data, t)

  return (
    <main className={floorWorkerPageClass(user.role)}>
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Raw Material lists', 'कच्चा माल सूचियाँ')}</h1>
        <p className="text-sm text-slate-400">
          {isOffice
            ? isOwner
              ? t(
                  'Your changes apply at once. Plant Manager changes wait here for your approval. Nothing is ever deleted — items are switched off.',
                  'आपके बदलाव तुरंत लागू होते हैं। प्लांट मैनेजर के बदलाव यहाँ आपकी स्वीकृति का इंतज़ार करते हैं। कुछ भी हटाया नहीं जाता — बंद किया जाता है।',
                )
              : t(
                  'Your changes are sent to Admin for approval. Nothing is ever deleted — items are switched off.',
                  'आपके बदलाव एडमिन की स्वीकृति के लिए जाते हैं। कुछ भी हटाया नहीं जाता — बंद किया जाता है।',
                )
            : t('These lists are set by Plant Manager and Admin.', 'ये सूचियाँ प्लांट मैनेजर और एडमिन तय करते हैं।')}
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-sm text-rose-200">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-sm text-emerald-200">
          {notice}
        </p>
      )}

      {!data && !error && <p className="text-sm text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {data && isOffice && pending.length > 0 && (
        <PendingChanges
          pending={pending}
          isOwner={isOwner}
          busy={busy}
          describe={describe}
          usernames={data.usernames}
          onDecide={(r, approve, note) =>
            run(
              () => decideListChange(r.id, approve, note),
              approve ? 'Approved and applied.' : 'Rejected.',
              approve ? 'स्वीकृत और लागू।' : 'अस्वीकृत।',
            )
          }
        />
      )}

      {data && (
        <div className="grid gap-6 lg:grid-cols-2">
          {data.billingTypes.filter((bt) => BUILT_IN_BILLING.has(bt.code)).map((bt) => (
            <ListSection
              key={bt.code}
              title={t(bt.name, bt.nameHi)}
              rows={data.materialTypes
                .filter((m) => m.billingTypeCode === bt.code && !m.clubbedInto)
                .map((m) => ({ id: m.id, name: m.name, active: m.active, usable: ALUMINIUM_BILLING.has(bt.code) ? m.countsAsUsable : null }))}
              canEdit={isOffice}
              busy={busy}
              pendingIds={pendingTargetIds}
              addLabel={t('Add a material type', 'नया माल प्रकार जोड़ें')}
              onAdd={(name) =>
                propose({ target: 'material_type', action: 'add', payload: { name, billing_type_code: bt.code, category: 'furnace' } })
              }
              onSwitch={(id, on) => propose({ target: 'material_type', action: on ? 'switch_on' : 'switch_off', targetId: id })}
              onUsable={(id, usable) =>
                propose({ target: 'material_type', action: 'set_usable', targetId: id, payload: { counts_as_usable: usable } })
              }
            />
          ))}
          <ListSection
            title={t('Not aluminium (iron, plastic, dust)', 'एल्युमिनियम नहीं (लोहा, प्लास्टिक, धूल)')}
            rows={data.materialTypes
              .filter((m) => m.category === 'by_product' && !m.clubbedInto)
              .map((m) => ({ id: m.id, name: m.name, active: m.active, usable: null }))}
            canEdit={isOffice}
            busy={busy}
            pendingIds={pendingTargetIds}
            addLabel={t('Add a material', 'नया माल जोड़ें')}
            onAdd={(name) =>
              propose({ target: 'material_type', action: 'add', payload: { name, billing_type_code: null, category: 'by_product' } })
            }
            onSwitch={(id, on) => propose({ target: 'material_type', action: on ? 'switch_on' : 'switch_off', targetId: id })}
          />
          {data.billingTypes.some((bt) => !BUILT_IN_BILLING.has(bt.code) && !bt.clubbedInto) && (
            <section className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
              <h2 className="text-base font-semibold text-slate-100">
                {t('Other billed items (added at the gate)', 'अन्य बिल आइटम (गेट पर जोड़े गए)')}
              </h2>
              <p className="text-xs text-slate-400">
                {t('Approve or club these on the Today screen.', 'इन्हें "आज" स्क्रीन पर स्वीकृत करें या मिलाएँ।')}
              </p>
              <ul className="divide-y divide-slate-700/70 text-sm">
                {data.billingTypes
                  .filter((bt) => !BUILT_IN_BILLING.has(bt.code) && !bt.clubbedInto)
                  .map((bt) => (
                    <li key={bt.code} className="py-2 text-slate-200">
                      {bt.name}
                      {bt.approval === 'pending' && <span className="ml-2 text-xs text-amber-300">{t('(waiting for approval)', '(स्वीकृति बाकी)')}</span>}
                    </li>
                  ))}
              </ul>
            </section>
          )}
          <ListSection
            title={t('Parties (Material from)', 'पार्टी (माल किससे)')}
            emptyText={t(
              'No parties yet. Gate Entry can also add a party (name + GST number) while entering a bill.',
              'अभी कोई पार्टी नहीं। गेट एंट्री भी बिल डालते समय पार्टी (नाम + जीएसटी नंबर) जोड़ सकती है।',
            )}
            rows={data.parties.map((p) => ({ id: p.id, name: partyLabel(p), active: p.active, usable: null }))}
            withGstin
            canEdit={isOffice}
            busy={busy}
            pendingIds={pendingTargetIds}
            addLabel={t('Add a party', 'नई पार्टी जोड़ें')}
            onAdd={(name, gstin) => propose({ target: 'party', action: 'add', payload: { name, gstin } })}
            onSwitch={(id, on) => propose({ target: 'party', action: on ? 'switch_on' : 'switch_off', targetId: id })}
          />
        </div>
      )}

      {data && isOffice && history.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-300">{t('Recent changes', 'हाल के बदलाव')}</h2>
          <ul className="space-y-2">
            {history.map((r) => (
              <li key={r.id} className="rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-sm">
                <p className="text-slate-100">{describe(r)}</p>
                <p className="text-xs text-slate-400">
                  {data.usernames.get(r.requestedBy) ?? t('Unknown login', 'अज्ञात लॉगिन')} ·{' '}
                  {new Date(r.requestedAt).toLocaleString()} ·{' '}
                  <span className={r.status === 'approved' ? 'text-emerald-400' : 'text-rose-300'}>
                    {r.status === 'approved' ? t('Done', 'हो गया') : t('Rejected', 'अस्वीकृत')}
                  </span>
                  {r.decisionNote ? ` · ${r.decisionNote}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}

function describeChange(r: ListChangeRequest, data: Data | null, t: Translate): string {
  const itemName = (() => {
    if (r.action === 'add') return r.payload.gstin ? `${r.payload.name ?? ''} · ${r.payload.gstin}` : (r.payload.name ?? '')
    if (r.target === 'party') return data?.parties.find((p) => p.id === r.targetId)?.name ?? t('a party', 'एक पार्टी')
    if (r.target === 'billing_type')
      return data?.billingTypes.find((b) => b.id === r.targetId)?.name ?? t('a billed item', 'एक बिल आइटम')
    return data?.materialTypes.find((m) => m.id === r.targetId)?.name ?? t('a material type', 'एक माल प्रकार')
  })()
  const group = (() => {
    if (r.target === 'party') return t('party', 'पार्टी')
    if (r.payload.category === 'by_product') return t('material (not aluminium)', 'माल (एल्युमिनियम नहीं)')
    const bt = data?.billingTypes.find((b) => b.code === r.payload.billing_type_code)
    return bt ? t(`material type under ${bt.name}`, `${bt.nameHi} में माल प्रकार`) : t('material type', 'माल प्रकार')
  })()
  switch (r.action) {
    case 'add':
      return t(`Add ${group}: ${itemName}`, `${group} जोड़ें: ${itemName}`)
    case 'switch_off':
      return t(`Switch off: ${itemName}`, `बंद करें: ${itemName}`)
    case 'switch_on':
      return t(`Switch back on: ${itemName}`, `फिर चालू करें: ${itemName}`)
    case 'set_usable':
      return r.payload.counts_as_usable
        ? t(`Count ${itemName} as usable aluminium`, `${itemName} को उपयोगी एल्युमिनियम में गिनें`)
        : t(`Stop counting ${itemName} as usable aluminium`, `${itemName} को उपयोगी एल्युमिनियम में न गिनें`)
    case 'club': {
      const into =
        (r.payload.into_code
          ? data?.billingTypes.find((b) => b.code === r.payload.into_code)?.name
          : data?.materialTypes.find((m) => m.id === r.payload.into_id)?.name) ?? t('another item', 'दूसरा आइटम')
      return t(`Club ${itemName} into ${into}`, `${itemName} को ${into} में मिलाएँ`)
    }
  }
}

function PendingChanges({
  pending,
  isOwner,
  busy,
  describe,
  usernames,
  onDecide,
}: {
  pending: ListChangeRequest[]
  isOwner: boolean
  busy: boolean
  describe: (r: ListChangeRequest) => string
  usernames: Map<string, string>
  onDecide: (r: ListChangeRequest, approve: boolean, note: string | null) => Promise<boolean>
}) {
  const { t } = useLanguage()
  const [notes, setNotes] = useState<Record<string, string>>({})
  return (
    <section className="space-y-3 rounded-2xl border border-amber-500/50 bg-amber-950/30 p-4">
      <h2 className="text-base font-semibold text-amber-200">
        {t(`Waiting for Admin approval (${pending.length})`, `एडमिन की स्वीकृति लंबित (${pending.length})`)}
      </h2>
      <ul className="space-y-3">
        {pending.map((r) => (
          <li key={r.id} className="space-y-2 rounded-xl border border-slate-700 bg-slate-800 p-3">
            <p className="font-semibold text-slate-100">{describe(r)}</p>
            <p className="text-xs text-slate-400">
              {t('Proposed by', 'प्रस्तावक')} {usernames.get(r.requestedBy) ?? t('unknown login', 'अज्ञात लॉगिन')} ·{' '}
              {new Date(r.requestedAt).toLocaleString()}
            </p>
            {isOwner ? (
              <>
                <input
                  value={notes[r.id] ?? ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  placeholder={t('Note (optional)', 'टिप्पणी (वैकल्पिक)')}
                  aria-label={t('Note (optional)', 'टिप्पणी (वैकल्पिक)')}
                  className="min-h-11 w-full rounded-xl border border-slate-600 bg-slate-900 px-3 text-sm text-slate-100"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onDecide(r, false, notes[r.id] ?? null)}
                    className="min-h-11 flex-1 rounded-xl border border-rose-500/50 text-sm font-semibold text-rose-300 disabled:opacity-50"
                  >
                    {t('Reject', 'अस्वीकार')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onDecide(r, true, notes[r.id] ?? null)}
                    className="min-h-11 flex-1 rounded-xl bg-emerald-500 text-sm font-semibold text-on-accent disabled:opacity-50"
                  >
                    {t('Approve', 'स्वीकृत')}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-amber-200">{t('Waiting for Admin approval', 'एडमिन की स्वीकृति का इंतज़ार')}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

interface ListRow {
  id: string
  name: string
  active: boolean
  /** null = "usable" does not apply (consumables, by-products, parties). */
  usable: boolean | null
}

function ListSection({
  title,
  rows,
  canEdit,
  busy,
  pendingIds,
  addLabel,
  emptyText,
  withGstin,
  onAdd,
  onSwitch,
  onUsable,
}: {
  title: string
  rows: ListRow[]
  canEdit: boolean
  busy: boolean
  pendingIds: Set<string>
  addLabel: string
  emptyText?: string
  /** Parties: also ask for the GST number, which must be valid. */
  withGstin?: boolean
  onAdd: (name: string, gstin?: string) => Promise<boolean>
  onSwitch: (id: string, on: boolean) => Promise<boolean>
  onUsable?: (id: string, usable: boolean) => Promise<boolean>
}) {
  const { t } = useLanguage()
  const [name, setName] = useState('')
  const [gstin, setGstin] = useState('')
  const gstOk = !withGstin || GSTIN_PATTERN.test(cleanGstin(gstin))
  const activeCount = rows.filter((r) => r.active).length

  return (
    <section className="rounded-2xl border border-slate-700 bg-slate-800 p-4">
      <h2 className="text-base font-semibold text-slate-100">
        {title} <span className="text-sm font-normal text-slate-400">· {activeCount}</span>
      </h2>
      {rows.length === 0 && emptyText && <p className="mt-2 text-sm text-slate-400">{emptyText}</p>}
      <ul className="mt-2 divide-y divide-slate-700">
        {rows.map((row) => {
          const waiting = pendingIds.has(row.id)
          return (
            <li key={row.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className={row.active ? 'text-slate-100' : 'text-slate-400 line-through'}>{row.name}</span>
              <span className="flex flex-wrap items-center gap-2">
                {!row.active && <span className="text-xs text-slate-400">{t('Switched off', 'बंद')}</span>}
                {row.active && row.usable !== null && !canEdit && (
                  <span className="text-xs text-slate-400">
                    {row.usable ? t('Counts as usable', 'उपयोगी में गिना') : t('Not counted as usable', 'उपयोगी में नहीं गिना')}
                  </span>
                )}
                {canEdit && waiting && (
                  <span className="text-xs text-amber-300">{t('Change waiting for approval', 'बदलाव स्वीकृति के लिए लंबित')}</span>
                )}
                {canEdit && !waiting && row.active && row.usable !== null && onUsable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onUsable(row.id, !row.usable)}
                    className="min-h-10 rounded-lg border border-slate-600 px-2.5 text-xs font-medium text-slate-200 disabled:opacity-50"
                    title={t('Counts as usable aluminium — tap to change', 'उपयोगी एल्युमिनियम में गिना — बदलने के लिए दबाएँ')}
                  >
                    {row.usable ? t('Usable: Yes', 'उपयोगी: हाँ') : t('Usable: No', 'उपयोगी: नहीं')}
                  </button>
                )}
                {canEdit && !waiting && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSwitch(row.id, !row.active)}
                    className={`min-h-10 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50 ${
                      row.active ? 'text-rose-300 hover:bg-rose-950/40' : 'text-sky-300 hover:bg-slate-700'
                    }`}
                  >
                    {row.active ? t('Switch off', 'बंद करें') : t('Switch on', 'चालू करें')}
                  </button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      {canEdit && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const trimmed = name.trim()
            if (!trimmed || !gstOk) return
            void onAdd(trimmed, withGstin ? cleanGstin(gstin) : undefined).then((ok) => {
              if (ok) {
                setName('')
                setGstin('')
              }
            })
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={addLabel}
            aria-label={addLabel}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-600 bg-slate-900 px-3 text-sm text-slate-100"
          />
          {withGstin && (
            <input
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
              placeholder={t('GST number', 'जीएसटी नंबर')}
              aria-label={t('GST number', 'जीएसटी नंबर')}
              className="min-h-11 w-48 rounded-xl border border-slate-600 bg-slate-900 px-3 text-sm uppercase text-slate-100"
            />
          )}
          <button
            type="submit"
            disabled={busy || !name.trim() || !gstOk}
            className="min-h-11 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
          >
            {t('Add', 'जोड़ें')}
          </button>
          {withGstin && gstin.trim() !== '' && !gstOk && (
            <p className="w-full text-xs text-rose-300">
              {t('A GST number has 15 characters, like 07ABCDE1234F1Z5.', 'जीएसटी नंबर 15 अक्षरों का होता है, जैसे 07ABCDE1234F1Z5।')}
            </p>
          )}
        </form>
      )}
    </section>
  )
}
