import { grnPrefix } from '../lib/rmInwardService'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { Card, Chip, ErrorBox, Notice, SmallButton, formatDate, formatKg, formatTime, inputClass } from '../components/rmUi'
import {
  decideBillChange,
  fetchBillChangeRequests,
  fetchCorrections,
  fetchRmData,
  requestBillChange,
  type BillChangeRequest,
  loadMasters,
  officeCheckBill,
  removeBill,
  type Correction,
  type InwardEntry,
  type OfficeChanges,
  type RmServerData,
} from '../lib/rmInwardService'
import { partyLabel } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'
import { photoViewUrl } from '../lib/rmPhotoStore'
import { RemoveControl } from '../components/RmDashboard'
import { fetchAllUsers } from '../../lib/userManagementService'

interface LineDraft {
  id: string
  billing: string
  consumableId: string
  kg: string
  rate: string
}

interface Draft {
  /** The bill this draft belongs to (a new bill is loaded one moment after it is chosen). */
  forId: string
  partyId: string
  billNo: string
  vehicleNo: string
  docs: string[]
  lines: LineDraft[]
}

function toDraft(e: InwardEntry): Draft {
  return {
    forId: e.id,
    partyId: e.partyId,
    billNo: e.billNo,
    vehicleNo: e.vehicleNo ?? '',
    docs: [...e.docsReceived].sort(),
    lines: e.lines.map((l) => ({
      id: l.id,
      billing: l.billingTypeCode,
      consumableId: l.consumableTypeId ?? '',
      kg: String(l.kg),
      rate: l.ratePerKg == null ? '' : String(l.ratePerKg),
    })),
  }
}

/** Only what differs from the gate's entry is sent; the database logs each change. */
function diff(a: Draft, b: Draft): OfficeChanges {
  const c: OfficeChanges = {}
  if (a.partyId !== b.partyId) c.party_id = b.partyId
  if (a.billNo.trim() !== b.billNo.trim()) c.bill_no = b.billNo.trim()
  if (a.vehicleNo.trim() !== b.vehicleNo.trim()) c.vehicle_no = b.vehicleNo.trim()
  if (a.docs.join() !== [...b.docs].sort().join()) c.docs_received = [...b.docs].sort()
  const lines: NonNullable<OfficeChanges['lines']> = []
  for (const nl of b.lines) {
    const ol = a.lines.find((x) => x.id === nl.id)
    if (!ol) continue
    const ch: NonNullable<OfficeChanges['lines']>[number] = { id: nl.id }
    if (Number(nl.kg) !== Number(ol.kg)) ch.kg = Number(nl.kg)
    if (nl.rate.trim() !== ol.rate.trim()) ch.rate_per_kg = nl.rate.trim() === '' ? null : Number(nl.rate)
    if (nl.billing !== ol.billing || nl.consumableId !== ol.consumableId) {
      ch.billing_type_code = nl.billing
      ch.consumable_type_id = nl.billing === 'CONSUMABLES' ? nl.consumableId : null
    }
    if (Object.keys(ch).length > 1) lines.push(ch)
  }
  if (lines.length) c.lines = lines
  return c
}

const FIELD_NAMES: Record<string, [string, string]> = {
  party: ['Party', 'पार्टी'],
  bill_no: ['Bill number', 'बिल नंबर'],
  vehicle_no: ['Vehicle', 'गाड़ी'],
  docs_received: ['Documents', 'कागज़'],
  kg: ['Kg', 'किलो'],
  rate_per_kg: ['Rate ₹/kg', 'रेट ₹/किलो'],
  billed_as: ['Billed as', 'बिल में'],
}

// Office check (migration 51): each gate entry is checked once against the paper bill and its
// photo. Verify, or correct on the spot with a reason and verify. Nothing goes back to the gate.
// Verified bills are locked; only the Owner can still correct one.
export function RmOfficePage() {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const [masters, setMasters] = useState<CachedMasters | null>(null)
  const [data, setData] = useState<RmServerData>({ entries: [], lots: [] })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [show, setShow] = useState<'todo' | 'done'>('todo')
  const [selId, setSelId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reason, setReason] = useState('')
  // Verified bill: Admin corrects directly; Commercial / Plant Manager ask the Admin (migration 69).
  const [ownerEdit, setOwnerEdit] = useState(false)
  const [requests, setRequests] = useState<BillChangeRequest[]>([])
  const [canRequest, setCanRequest] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const [decideNote, setDecideNote] = useState<Record<string, string>>({})
  const [photo, setPhoto] = useState<string | null | 'none'>(null)
  const [log, setLog] = useState<Correction[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([loadMasters(), fetchRmData(60)])
      setMasters(m)
      setData(d)
      // Change requests need migration 69; until it runs, the screen works without them.
      try {
        setRequests(await fetchBillChangeRequests(60))
        setCanRequest(true)
      } catch {
        setRequests([])
        setCanRequest(false)
      }
      setError(null)
      return d
    } catch (err) {
      setError(readableError(err, t))
      return null
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    fetchAllUsers()
      .then((us) => setNames(Object.fromEntries(us.map((u) => [u.id, u.username]))))
      .catch(() => setNames({}))
  }, [])

  const todo = useMemo(
    () => data.entries.filter((e) => !e.pending && !e.verifiedAt).sort((a, b) => a.enteredAt.localeCompare(b.enteredAt)),
    [data],
  )
  const done = useMemo(
    () => data.entries.filter((e) => e.verifiedAt).sort((a, b) => (b.verifiedAt ?? '').localeCompare(a.verifiedAt ?? '')),
    [data],
  )
  const list = show === 'todo' ? todo : done
  const sel = data.entries.find((e) => e.id === selId) ?? null

  // Open the oldest bill to check when nothing is chosen.
  useEffect(() => {
    if (!selId && todo[0]) setSelId(todo[0].id)
  }, [selId, todo])

  useEffect(() => {
    if (!sel) return
    setDraft(toDraft(sel))
    setReason('')
    setOwnerEdit(false)
    setPhoto(null)
    let cancelled = false
    if (sel.photoPath) {
      void photoViewUrl(sel.photoPath).then((u) => !cancelled && setPhoto(u ?? 'none'))
    } else setPhoto('none')
    void fetchCorrections([sel.id]).then((c) => !cancelled && setLog(c)).catch(() => setLog([]))
    return () => {
      cancelled = true
    }
    // Re-run only when another bill is chosen or the chosen bill changes on the server.
  }, [sel?.id, sel?.verifiedAt])

  if (!user) return null
  const isOwner = user.role === 'admin_owner'

  const party = (id: string) => masters?.parties.find((p) => p.id === id)
  const billedName = (code: string) => masters?.billingTypes.find((b) => b.code === code)?.name ?? code
  const typeName = (id: string | null) => masters?.materialTypes.find((m) => m.id === id)?.name ?? ''
  const docName = (code: string) => {
    const d = masters?.billDocuments?.find((x) => x.code === code)
    return d ? (language === 'hi' ? d.nameHi : d.name) : code
  }
  const sortableBilled = masters?.billingTypes.filter((b) => b.code !== 'CONSUMABLES' && !b.clubbedInto && b.active) ?? []
  const consumables = masters?.materialTypes.filter((m) => m.billingTypeCode === 'CONSUMABLES' && !m.clubbedInto && m.active) ?? []

  const ready = !!sel && !!draft && draft.forId === sel.id
  const original = sel ? toDraft(sel) : null
  const changes = ready && original && draft ? diff(original, draft) : {}
  const changed = Object.keys(changes).length > 0
  const pendingReq = sel ? requests.find((r) => r.entryId === sel.id && r.status === 'pending') : undefined
  const locked = !!sel?.verifiedAt && !(ownerEdit && (isOwner || !pendingReq))
  const pendingAll = requests.filter((r) => r.status === 'pending')
  const who = (id: string | null) => (id && names[id]) || t('Commercial', 'कमर्शियल')

  // Usual rate: kg-weighted average of this party's verified bills for the same item (last 60 days).
  const usualRate = (lineDraft: LineDraft): number | null => {
    if (!sel) return null
    let kg = 0
    let value = 0
    for (const e of data.entries) {
      if (e.id === sel.id || !e.verifiedAt || e.partyId !== (draft?.partyId ?? sel.partyId)) continue
      for (const l of e.lines) {
        if (l.ratePerKg == null || l.billingTypeCode !== lineDraft.billing) continue
        if (lineDraft.billing === 'CONSUMABLES' && l.consumableTypeId !== lineDraft.consumableId) continue
        kg += l.kg
        value += l.kg * l.ratePerKg
      }
    }
    return kg > 0 ? value / kg : null
  }
  const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

  /** One plain line per change in a request, old → new, against the bill as it is now. */
  const describe = (r: BillChangeRequest): string[] => {
    const e = data.entries.find((x) => x.id === r.entryId)
    const out: string[] = []
    const c = r.changes
    if (c.party_id) out.push(`${t('Party', 'पार्टी')}: ${e ? party(e.partyId)?.name ?? '' : ''} → ${party(c.party_id)?.name ?? ''}`)
    if (c.bill_no) out.push(`${t('Bill number', 'बिल नंबर')}: ${e?.billNo ?? ''} → ${c.bill_no}`)
    if (c.vehicle_no !== undefined) out.push(`${t('Vehicle', 'गाड़ी')}: ${e?.vehicleNo || '—'} → ${c.vehicle_no || '—'}`)
    if (c.docs_received) out.push(`${t('Documents', 'कागज़')}: ${c.docs_received.map(docName).join(', ') || '—'}`)
    for (const l of c.lines ?? []) {
      const ol = e?.lines.find((x) => x.id === l.id)
      const pre = `${t('Line', 'लाइन')} ${ol?.lineNo ?? ''} · `
      if (l.kg !== undefined) out.push(`${pre}${t('Kg', 'किलो')}: ${ol ? formatKg(ol.kg) : ''} → ${formatKg(l.kg)}`)
      if (l.rate_per_kg !== undefined)
        out.push(`${pre}${t('Rate ₹/kg', 'रेट ₹/किलो')}: ${ol?.ratePerKg ?? '—'} → ${l.rate_per_kg ?? '—'}`)
      if (l.billing_type_code !== undefined)
        out.push(
          `${pre}${t('Billed as', 'बिल में')}: ${ol ? (ol.billingTypeCode === 'CONSUMABLES' ? typeName(ol.consumableTypeId) : billedName(ol.billingTypeCode)) : ''} → ${
            l.billing_type_code === 'CONSUMABLES' ? typeName(l.consumable_type_id ?? null) : billedName(l.billing_type_code)
          }`,
        )
    }
    return out
  }

  async function decide(r: BillChangeRequest, approve: boolean) {
    setBusy(true)
    setError(null)
    try {
      await decideBillChange(r.id, approve, decideNote[r.id] ?? '')
      const e = data.entries.find((x) => x.id === r.entryId)
      setNotice(
        approve
          ? t(`Change approved and applied to bill ${e?.billNo ?? ''}.`, `बदलाव मंज़ूर हुआ, बिल ${e?.billNo ?? ''} में लागू।`)
          : t(`Change rejected. Bill ${e?.billNo ?? ''} stays as it was.`, `बदलाव नामंज़ूर। बिल ${e?.billNo ?? ''} पहले जैसा रहेगा।`),
      )
      await load()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const setLine = (id: string, patch: Partial<LineDraft>) =>
    setDraft((d) => (d ? { ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) } : d))

  async function submit() {
    if (!sel || !draft) return
    for (const l of draft.lines) {
      if (!(Number(l.kg) > 0)) return setError(t('Every kg must be more than 0.', 'हर किलो 0 से ज़्यादा हो।'))
      if (l.rate.trim() !== '' && !(Number(l.rate) >= 0)) return setError(t('Rate must be a number.', 'रेट एक संख्या हो।'))
    }
    if (changed && !reason.trim()) return setError(t('Give a short reason for the correction.', 'सुधार का छोटा कारण लिखें।'))
    setBusy(true)
    setError(null)
    try {
      if (sel.verifiedAt && !isOwner) {
        await requestBillChange(sel.id, changes, reason.trim())
        setNotice(t(`Change sent to the Admin for approval. Bill ${sel.billNo} stays as it is until then.`, `बदलाव एडमिन की मंज़ूरी के लिए भेजा। तब तक बिल ${sel.billNo} जैसा है वैसा रहेगा।`))
        setOwnerEdit(false)
        setDraft(toDraft(sel))
        setReason('')
        await load()
        return
      }
      await officeCheckBill(sel.id, changes, reason.trim())
      setNotice(
        sel.verifiedAt
          ? t('Correction saved (Admin).', 'सुधार सेव हुआ (एडमिन)।')
          : changed
            ? t(`Bill ${draft.billNo} corrected and verified.`, `बिल ${draft.billNo} सुधारा और जाँचा गया।`)
            : t(`Bill ${draft.billNo} verified.`, `बिल ${draft.billNo} जाँचा गया।`),
      )
      const d = await load()
      // Move on to the next bill waiting for a check.
      const next = d?.entries.filter((e) => !e.pending && !e.verifiedAt).sort((a, b) => a.enteredAt.localeCompare(b.enteredAt))[0]
      setSelId(sel.verifiedAt ? sel.id : (next?.id ?? sel.id))
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const was = (cond: boolean, text: string) =>
    cond ? <span className="block text-xs text-amber-300">{t(`was ${text}`, `पहले ${text}`)}</span> : null
  const changedCls = (c: boolean) => (c ? `${inputClass} border-amber-500 bg-amber-950/40` : inputClass)

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl xl:max-w-7xl">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Commercial check of gate entries', 'गेट एंट्री की कमर्शियल जाँच')}</h1>
        <p className="text-sm text-slate-400">
          {t(
            'Check each bill once against the paper bill and its photo: Verify, or correct it here with a reason and verify. Nothing goes back to the gate. Verified bills are locked.',
            'हर बिल को एक बार कागज़ी बिल और उसकी फ़ोटो से मिलाएँ: जाँचें, या यहीं कारण लिखकर सुधारें और जाँचें। गेट को कुछ वापस नहीं जाता। जाँचे गए बिल लॉक हो जाते हैं।',
          )}
        </p>
      </header>

      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && !error && <Notice>{notice}</Notice>}

      {pendingAll.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-100">
            {isOwner
              ? t(`Changes waiting for your approval (${pendingAll.length})`, `आपकी मंज़ूरी के लिए बदलाव (${pendingAll.length})`)
              : t(`Changes waiting for Admin approval (${pendingAll.length})`, `एडमिन की मंज़ूरी के लिए बदलाव (${pendingAll.length})`)}
          </h2>
          {pendingAll.map((r) => {
            const e = data.entries.find((x) => x.id === r.entryId)
            return (
              <Card key={r.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    className="text-left font-semibold text-slate-100 underline-offset-2 hover:underline"
                    onClick={() => {
                      setShow('done')
                      setSelId(r.entryId)
                    }}
                  >
                    {e ? `${grnPrefix(e)}${party(e.partyId)?.name ?? ''} · ${t('Bill', 'बिल')} ${e.billNo} · ${formatDate(e.enteredAt)}` : t('Bill', 'बिल')}
                  </button>
                  <Chip tone="wait">{t('Waiting for Admin', 'एडमिन का इंतज़ार')}</Chip>
                </div>
                <ul className="space-y-0.5 text-sm text-slate-200">
                  {describe(r).map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <p className="text-xs text-slate-400">
                  {t('Asked by', 'माँगा')} {who(r.requestedBy)} · {formatDate(r.requestedAt)} {formatTime(r.requestedAt)} · “{r.reason}”
                </p>
                {isOwner && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={`${inputClass} max-w-xs`}
                      aria-label={t('Note (optional)', 'टिप्पणी (वैकल्पिक)')}
                      placeholder={t('Note (optional)', 'टिप्पणी (वैकल्पिक)')}
                      value={decideNote[r.id] ?? ''}
                      onChange={(ev) => setDecideNote((n) => ({ ...n, [r.id]: ev.target.value }))}
                    />
                    <SmallButton primary disabled={busy} onClick={() => void decide(r, true)}>
                      {t('Approve and apply', 'मंज़ूर करें और लागू करें')}
                    </SmallButton>
                    <SmallButton disabled={busy} onClick={() => void decide(r, false)}>
                      {t('Reject', 'नामंज़ूर')}
                    </SmallButton>
                  </div>
                )}
              </Card>
            )
          })}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['todo', t(`To check (${todo.length})`, `जाँच बाकी (${todo.length})`)],
                ['done', t(`Verified (${done.length})`, `जाँचे गए (${done.length})`)],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={show === k}
                onClick={() => setShow(k)}
                className={`min-h-11 rounded-xl border text-sm font-semibold ${show === k ? 'border-sky-400 bg-sky-950/60 text-sky-200' : 'border-slate-700 text-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {list.length === 0 && (
            <p className="text-sm text-slate-400">
              {show === 'todo' ? t('Every bill is checked.', 'सभी बिल जाँचे जा चुके हैं।') : t('No verified bills yet.', 'अभी कोई बिल नहीं जाँचा गया।')}
            </p>
          )}
          <ul className="space-y-2">
            {list.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelId(e.id)
                    setNotice(null)
                    setError(null)
                  }}
                  className={`w-full rounded-xl border px-3 py-2 text-left text-sm ${e.id === selId ? 'border-sky-400 bg-sky-950/50' : 'border-slate-700 bg-slate-800/60 hover:border-sky-500'}`}
                >
                  <p className="font-semibold text-slate-100">
                    {grnPrefix(e)}{party(e.partyId)?.name ?? t('Party', 'पार्टी')} · {e.billNo}
                  </p>
                  <p className="text-xs text-slate-400">
                    {formatDate(e.enteredAt)} {formatTime(e.enteredAt)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        {sel && draft && original && ready ? (
          <section className="grid gap-6 xl:grid-cols-2">
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-300">{t('Photo taken at the gate', 'गेट पर ली गई फ़ोटो')}</p>
              {photo === null && <p className="text-sm text-slate-400">{t('Loading photo…', 'फ़ोटो लोड हो रही है…')}</p>}
              {photo === 'none' && (
                <Card>
                  <p className="text-sm text-slate-300">
                    {sel.photoPath
                      ? t('The photo has not reached the office yet. It uploads when the gate phone has signal.', 'फ़ोटो अभी कमर्शियल तक नहीं पहुँची। गेट फ़ोन में सिग्नल आने पर अपलोड होगी।')
                      : t('No photo was taken for this bill.', 'इस बिल की फ़ोटो नहीं ली गई।')}
                  </p>
                </Card>
              )}
              {photo && photo !== 'none' && (
                <a href={photo} target="_blank" rel="noreferrer" title={t('Open full size', 'पूरा आकार खोलें')}>
                  <img src={photo} alt={t('Bill photo', 'बिल की फ़ोटो')} className="max-h-[70vh] w-full rounded-xl border border-slate-600 bg-white object-contain" />
                </a>
              )}
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-slate-400">
                  {t('Entered at the gate', 'गेट पर दर्ज')} · {formatDate(sel.enteredAt)} {formatTime(sel.enteredAt)}
                </p>
                {sel.verifiedAt ? (
                  <Chip tone="done">
                    {log.some((c) => c.field === 'note')
                      ? t('Before photos: not office-checked', 'फ़ोटो से पहले का: कमर्शियल जाँच नहीं')
                      : log.length
                        ? t('Corrected and verified', 'सुधारा और जाँचा')
                        : t('Verified', 'जाँचा गया')}
                  </Chip>
                ) : (
                  <Chip tone="wait">{t('Waiting for office check', 'कमर्शियल जाँच बाकी')}</Chip>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm sm:col-span-2">
                  <span className="font-semibold text-slate-200">{t('Party', 'पार्टी')}</span>
                  <select
                    disabled={locked}
                    className={changedCls(draft.partyId !== original.partyId)}
                    value={draft.partyId}
                    onChange={(e) => setDraft({ ...draft, partyId: e.target.value })}
                  >
                    {(masters?.parties ?? [])
                      .filter((p) => p.active || p.id === original.partyId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {partyLabel(p)}
                        </option>
                      ))}
                  </select>
                  {was(draft.partyId !== original.partyId, party(original.partyId)?.name ?? '')}
                </label>
                <label className="space-y-1 text-sm">
                  <span className="font-semibold text-slate-200">{t('Bill number', 'बिल नंबर')}</span>
                  <input
                    disabled={locked}
                    className={changedCls(draft.billNo.trim() !== original.billNo)}
                    value={draft.billNo}
                    onChange={(e) => setDraft({ ...draft, billNo: e.target.value })}
                  />
                  {was(draft.billNo.trim() !== original.billNo, original.billNo)}
                </label>
                <label className="space-y-1 text-sm">
                  <span className="font-semibold text-slate-200">{t('Vehicle', 'गाड़ी')}</span>
                  <input
                    disabled={locked}
                    className={changedCls(draft.vehicleNo.trim() !== original.vehicleNo)}
                    value={draft.vehicleNo}
                    onChange={(e) => setDraft({ ...draft, vehicleNo: e.target.value })}
                  />
                  {was(draft.vehicleNo.trim() !== original.vehicleNo, original.vehicleNo || '—')}
                </label>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-400">
                      <th className="py-1 font-semibold">{t('Billed as', 'बिल में')}</th>
                      <th className="py-1 font-semibold">{t('Kg', 'किलो')}</th>
                      <th className="py-1 font-semibold">{t('Rate ₹/kg', 'रेट ₹/किलो')}</th>
                      <th className="py-1 text-right font-semibold">{t('Value ₹', 'मूल्य ₹')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.lines.map((l) => {
                      const o = original.lines.find((x) => x.id === l.id)!
                      const isCons = o.billing === 'CONSUMABLES'
                      const billedChanged = l.billing !== o.billing || l.consumableId !== o.consumableId
                      return (
                        <tr key={l.id} className="align-top">
                          <td className="py-1 pr-2">
                            {isCons ? (
                              <select disabled={locked} className={`${changedCls(billedChanged)} min-w-[12rem]`} value={l.consumableId} onChange={(e) => setLine(l.id, { consumableId: e.target.value })}>
                                {consumables.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {t('Consumable', 'उपभोग्य')} · {c.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <select disabled={locked} className={`${changedCls(billedChanged)} min-w-[12rem]`} value={l.billing} onChange={(e) => setLine(l.id, { billing: e.target.value })}>
                                {sortableBilled.map((b) => (
                                  <option key={b.code} value={b.code}>
                                    {b.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            {was(billedChanged, isCons ? typeName(o.consumableId) : billedName(o.billing))}
                          </td>
                          <td className="py-1 pr-2">
                            <input disabled={locked} inputMode="decimal" className={changedCls(Number(l.kg) !== Number(o.kg))} value={l.kg} onChange={(e) => setLine(l.id, { kg: e.target.value })} />
                            {was(Number(l.kg) !== Number(o.kg), formatKg(Number(o.kg)))}
                          </td>
                          <td className="py-1">
                            <input disabled={locked} inputMode="decimal" className={changedCls(l.rate.trim() !== o.rate.trim())} value={l.rate} onChange={(e) => setLine(l.id, { rate: e.target.value })} />
                            {was(l.rate.trim() !== o.rate.trim(), o.rate || '—')}
                            {(() => {
                              const u = usualRate(l)
                              const r = Number(l.rate)
                              if (u == null) return null
                              const off = l.rate.trim() !== '' && r >= 0 && Math.abs(r - u) / u > 0.1
                              return (
                                <span className={`block text-xs ${off ? 'font-semibold text-amber-300' : 'text-slate-400'}`}>
                                  {off
                                    ? t(`Usual ${rupees(u)}: check this rate`, `आम तौर पर ${rupees(u)}: यह रेट जाँचें`)
                                    : t(`Usual ${rupees(u)}`, `आम तौर पर ${rupees(u)}`)}
                                </span>
                              )
                            })()}
                          </td>
                          <td className="py-1 pl-2 text-right tabular-nums text-slate-100">
                            {l.rate.trim() !== '' && Number(l.kg) > 0 && Number(l.rate) >= 0 ? rupees(Number(l.kg) * Number(l.rate)) : '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const kg = draft.lines.reduce((a, l) => a + (Number(l.kg) || 0), 0)
                      const priced = draft.lines.filter((l) => l.rate.trim() !== '' && Number(l.rate) >= 0 && Number(l.kg) > 0)
                      const value = priced.reduce((a, l) => a + Number(l.kg) * Number(l.rate), 0)
                      const pricedKg = priced.reduce((a, l) => a + Number(l.kg), 0)
                      const missing = draft.lines.length - priced.length
                      return (
                        <>
                          <tr className="border-t border-slate-600 font-semibold text-slate-100">
                            <td className="py-2">{t('Bill total', 'बिल का कुल')}</td>
                            <td className="py-2 tabular-nums">{formatKg(kg)}</td>
                            <td className="py-2 tabular-nums">
                              {pricedKg > 0 ? t(`Average ${rupees(value / pricedKg)}/kg`, `औसत ${rupees(value / pricedKg)}/किलो`) : '—'}
                            </td>
                            <td className="py-2 text-right tabular-nums">{rupees(value)}</td>
                          </tr>
                          {missing > 0 && (
                            <tr>
                              <td colSpan={4} className="text-xs text-amber-300">
                                {t(`${missing} line(s) have no rate: the total leaves them out.`, `${missing} लाइन में रेट नहीं है: कुल में शामिल नहीं।`)}
                              </td>
                            </tr>
                          )}
                        </>
                      )
                    })()}
                  </tfoot>
                </table>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-slate-200">{t('Documents received', 'मिले कागज़')}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(masters?.billDocuments ?? []).map((d) => {
                    const on = draft.docs.includes(d.code)
                    const flipped = on !== original.docs.includes(d.code)
                    return (
                      <label
                        key={d.code}
                        className={`flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm ${
                          flipped ? 'border-amber-500 bg-amber-950/40 text-amber-100' : on ? 'border-emerald-500/70 text-emerald-100' : 'border-slate-700 text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={on}
                          onChange={() => setDraft({ ...draft, docs: on ? draft.docs.filter((x) => x !== d.code) : [...draft.docs, d.code] })}
                          className="h-4 w-4 accent-emerald-500"
                        />
                        {docName(d.code)}
                      </label>
                    )
                  })}
                </div>
              </fieldset>

              {!locked && changed && (
                <label className="block space-y-1 text-sm">
                  <span className="font-semibold text-slate-200">
                    {sel.verifiedAt && !isOwner ? t('Reason for the change (the Admin reads this)', 'बदलाव का कारण (एडमिन पढ़ेंगे)') : t('Reason for the correction', 'सुधार का कारण')}
                  </span>
                  <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('e.g. kg typed wrong at the gate', 'जैसे गेट पर किलो गलत लिखा')} />
                </label>
              )}

              <div className="flex flex-wrap gap-2">
                {!sel.verifiedAt && !changed && (
                  <SmallButton primary disabled={busy} onClick={() => void submit()}>
                    {t('Verify: matches the bill', 'जाँचा: बिल से मेल खाता है')}
                  </SmallButton>
                )}
                {!sel.verifiedAt && changed && (
                  <SmallButton primary disabled={busy} onClick={() => void submit()}>
                    {t('Save correction and verify', 'सुधार सेव करें और जाँचें')}
                  </SmallButton>
                )}
                {!locked && changed && (
                  <SmallButton disabled={busy} onClick={() => setDraft(toDraft(sel))}>
                    {t('Undo my changes', 'मेरे बदलाव हटाएँ')}
                  </SmallButton>
                )}
                {sel.verifiedAt && isOwner && !ownerEdit && (
                  <SmallButton onClick={() => setOwnerEdit(true)}>{t('Correct (Admin)', 'सुधारें (एडमिन)')}</SmallButton>
                )}
                {sel.verifiedAt && isOwner && ownerEdit && (
                  <SmallButton primary disabled={busy || !changed} onClick={() => void submit()}>
                    {t('Save Admin correction', 'एडमिन का सुधार सेव करें')}
                  </SmallButton>
                )}
                {sel.verifiedAt && !isOwner && !pendingReq && !ownerEdit && canRequest && (
                  <SmallButton onClick={() => setOwnerEdit(true)}>{t('Ask Admin to change this bill', 'एडमिन से बिल बदलवाएँ')}</SmallButton>
                )}
                {sel.verifiedAt && !isOwner && ownerEdit && (
                  <>
                    <SmallButton primary disabled={busy || !changed} onClick={() => void submit()}>
                      {t('Send to Admin for approval', 'एडमिन की मंज़ूरी के लिए भेजें')}
                    </SmallButton>
                    <SmallButton
                      disabled={busy}
                      onClick={() => {
                        setOwnerEdit(false)
                        setDraft(toDraft(sel))
                      }}
                    >
                      {t('Cancel', 'रद्द करें')}
                    </SmallButton>
                  </>
                )}
              </div>
              {isOwner && (
                <div className="border-t border-slate-700 pt-3">
                  <RemoveControl
                    label={t('Remove this bill (Admin)', 'यह बिल हटाएँ (एडमिन)')}
                    warning={t(
                      'The whole bill disappears from every list and from stock, with all its Inward QC lots. Kept on record with your reason.',
                      'पूरा बिल, उसके सभी इनवर्ड क्यूसी लॉट के साथ, हर सूची और स्टॉक से हट जाएगा। आपके कारण के साथ रिकॉर्ड में रहेगा।',
                    )}
                    onRemove={async (r) => {
                      await removeBill(sel.id, r)
                      setNotice(t(`Bill ${sel.billNo} removed.`, `बिल ${sel.billNo} हटाया गया।`))
                      setSelId(null)
                      await load()
                    }}
                  />
                </div>
              )}
              {sel.verifiedAt && !isOwner && !ownerEdit && (
                <p className="text-xs text-slate-400">
                  {pendingReq
                    ? t('A change for this bill is waiting for Admin approval (shown at the top).', 'इस बिल का बदलाव एडमिन की मंज़ूरी के लिए रुका है (ऊपर दिखा है)।')
                    : canRequest
                      ? t('Verified and locked. To fix a mistake, ask the Admin: the change applies only after Admin approval.', 'जाँचा और लॉक। गलती सुधारने के लिए एडमिन से माँगें: बदलाव एडमिन की मंज़ूरी के बाद ही लागू होगा।')
                      : t('Verified and locked. Only the Admin can still correct it.', 'जाँचा और लॉक। अब केवल एडमिन सुधार सकते हैं।')}
                </p>
              )}
              {requests.filter((r) => r.entryId === sel.id && r.status !== 'pending').length > 0 && (
                <section className="space-y-1 border-l-2 border-slate-600 pl-3 text-xs text-slate-300">
                  <p className="font-semibold text-slate-200">{t('Change requests', 'बदलाव के अनुरोध')}</p>
                  {requests
                    .filter((r) => r.entryId === sel.id && r.status !== 'pending')
                    .map((r) => (
                      <p key={r.id}>
                        {r.status === 'approved' ? t('Approved', 'मंज़ूर') : t('Rejected', 'नामंज़ूर')} · {t('asked by', 'माँगा')} {who(r.requestedBy)} ·{' '}
                        {formatDate(r.requestedAt)} · “{r.reason}”{r.decisionNote ? ` · ${t('Admin', 'एडमिन')}: “${r.decisionNote}”` : ''}
                      </p>
                    ))}
                </section>
              )}

              {log.length > 0 && (
                <section className="space-y-1 border-l-2 border-slate-600 pl-3 text-xs text-slate-300">
                  <p className="font-semibold text-slate-200">{t('Record', 'रिकॉर्ड')}</p>
                  {log.map((c) => {
                    const ln = c.lineId ? sel.lines.find((x) => x.id === c.lineId) : null
                    const [en, hi] = FIELD_NAMES[c.field] ?? [c.field, c.field]
                    const fmt = (v: string | null) =>
                      c.field === 'docs_received' ? (v ? v.split(', ').map(docName).join(', ') : '—') : c.field === 'kg' && v ? formatKg(Number(v)) : v || '—'
                    if (c.field === 'note')
                      return (
                        <p key={c.id}>
                          {formatDate(c.correctedAt)} · {c.reason}
                        </p>
                      )
                    return (
                      <p key={c.id}>
                        {ln ? `${t('Line', 'लाइन')} ${ln.lineNo} · ` : ''}
                        {t(en, hi)}: {fmt(c.oldValue)} → {fmt(c.newValue)} · {formatDate(c.correctedAt)} {formatTime(c.correctedAt)} · “{c.reason}”
                        {c.correctedBy === sel.enteredBy && (
                          <span className="ml-1 font-semibold text-sky-300">· {t('corrected by Gate', 'गेट ने सुधारा')}</span>
                        )}
                      </p>
                    )
                  })}
                </section>
              )}
            </div>
          </section>
        ) : (
          <p className="text-sm text-slate-400">{t('Choose a bill on the left.', 'बाईं ओर से एक बिल चुनें।')}</p>
        )}
      </div>
    </main>
  )
}
