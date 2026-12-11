import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { fetchAllUsers } from '../../lib/userManagementService'
import { IqcReport } from '../components/IqcReport'
import { Card, Chip, ErrorBox, Notice, SmallButton, formatKg, formatTime, inputClass, todayIst, dayIst } from '../components/rmUi'
import {
  checkIqcLot,
  countLotsFinishedSameDay,
  fetchRmData,
  isLotFinished,
  liveWeighments,
  loadMasters,
  lotBilledKg,
  unsortedLines,
  type InwardEntry,
  type IqcLot,
} from '../lib/rmInwardService'
import {
  BUILT_IN_BILLING,
  MATERIAL_GROUP_LABELS,
  approveBillingType,
  approveMaterialType,
  fetchListChangeRequests,
  materialGroupOf,
  proposeListChange,
  type ListChangeRequest,
} from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'

interface Data {
  masters: CachedMasters
  entries: InwardEntry[]
  lots: IqcLot[]
  requests: ListChangeRequest[]
  usernames: Map<string, string>
}

interface Printing {
  lot: IqcLot
  entry: InwardEntry
  count: number | null
}

// Plant Head / Owner home: the process line for today, then everything waiting for them:
// IQC reports to check and print, and material types IQC added while sorting.
export function RmTodayPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState<Printing | null>(null)
  const [clubInto, setClubInto] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      const [masters, rm, requests, users] = await Promise.all([
        loadMasters(),
        fetchRmData(30),
        fetchListChangeRequests(),
        fetchAllUsers().catch(() => []),
      ])
      setData({
        masters,
        entries: rm.entries,
        lots: rm.lots,
        requests,
        usernames: new Map(users.map((u) => [u.id, u.username])),
      })
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const pendingBilled = useMemo(
    () => data?.masters.billingTypes.filter((b) => b.approval === 'pending' && !b.clubbedInto) ?? [],
    [data],
  )
  const toCheck = useMemo(
    () =>
      (data?.lots ?? [])
        .filter((l) => l.finishedAt && !l.checkedAt)
        .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? '')),
    [data],
  )
  const recentChecked = useMemo(
    () =>
      (data?.lots ?? [])
        .filter((l) => l.checkedAt)
        .sort((a, b) => (b.checkedAt ?? '').localeCompare(a.checkedAt ?? ''))
        .slice(0, 20),
    [data],
  )
  const pendingTypes = useMemo(
    () => data?.masters.materialTypes.filter((m) => m.approval === 'pending' && !m.clubbedInto) ?? [],
    [data],
  )
  const clubWaiting = useMemo(
    () =>
      new Set(
        data?.requests.filter((r) => r.status === 'pending' && r.action === 'club').map((r) => r.targetId ?? '') ?? [],
      ),
    [data],
  )

  const closePrint = useCallback(() => setPrinting(null), [])

  if (!user) return null
  const isOwner = user.role === 'admin_owner'

  const name = (id: string | null) => (id ? data?.usernames.get(id) ?? t('Unknown login', 'अज्ञात लॉगिन') : '')
  const partyName = (id: string) => data?.masters.parties.find((p) => p.id === id)?.name ?? t('Party', 'पार्टी')
  const billingName = (code: string) => data?.masters.billingTypes.find((b) => b.code === code)?.name ?? code
  const typeName = (id: string) => data?.masters.materialTypes.find((m) => m.id === id)?.name ?? ''
  const entryOf = (id: string) => data?.entries.find((e) => e.id === id)

  async function run(action: () => Promise<void>, en: string, hi: string) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      setNotice(t(en, hi))
      await load()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  async function openPrint(lot: IqcLot) {
    const entry = entryOf(lot.inwardEntryId)
    if (!entry) return
    const count = lot.finishedBy && lot.finishedAt ? await countLotsFinishedSameDay(lot.finishedBy, lot.finishedAt) : null
    setPrinting({ lot, entry, count })
  }

  async function checkAndPrint(lot: IqcLot) {
    setBusy(true)
    setError(null)
    try {
      await checkIqcLot(lot.id!)
      await openPrint({ ...lot, checkedAt: new Date().toISOString(), checkedBy: user!.id })
      await load()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const today = todayIst()
  const trucksToday = data?.entries.filter((e) => e.entryDate === today).length ?? 0
  const waitingIqc = data?.entries.filter((e) => !e.pending && unsortedLines(e, data.lots).length > 0).length ?? 0
  const inProgress = data?.lots.filter((l) => !isLotFinished(l)).length ?? 0
  const finishedToday = data?.lots.filter((l) => l.finishedAt && dayIst(l.finishedAt) === today).length ?? 0
  const toCheckCount = toCheck.length + pendingTypes.length + pendingBilled.length

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:max-w-6xl">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Raw Material today', 'कच्चा माल आज')}</h1>
        <p className="text-sm text-slate-400">
          {t('Gate Entry → IQC → Stock. Your checks are below.', 'गेट एंट्री → आईक्यूसी → स्टॉक। आपकी जाँच नीचे है।')}
        </p>
      </header>

      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && !error && <Notice>{notice}</Notice>}
      {!data && !error && <p className="text-sm text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              [t('1 · Gate Entry', '1 · गेट एंट्री'), t('Trucks today', 'आज की गाड़ियाँ'), String(trucksToday)],
              [t('2 · IQC Supervisor', '2 · आईक्यूसी सुपरवाइज़र'), t('Bills waiting for IQC', 'आईक्यूसी बाकी बिल'), String(waitingIqc)],
              [t('2 · IQC Supervisor', '2 · आईक्यूसी सुपरवाइज़र'), t('Lots being weighed', 'तौले जा रहे लॉट'), String(inProgress)],
              [t('3 · Stock', '3 · स्टॉक'), t('Lots finished today', 'आज पूरे लॉट'), String(finishedToday)],
            ].map(([step, label, n]) => (
              <Card key={label}>
                <p className="text-xs text-slate-400">{step}</p>
                <p className="text-sm font-semibold text-slate-200">{label}</p>
                <p className="text-3xl font-bold text-sky-300">{n}</p>
              </Card>
            ))}
          </div>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-100">{t(`To check (${toCheckCount})`, `जाँच बाकी (${toCheckCount})`)}</h2>
            {toCheckCount === 0 && (
              <p className="text-sm text-slate-400">
                {t('Nothing to check. Sorted lots and new material types appear here.', 'जाँचने को कुछ नहीं। छँटे लॉट और नए माल यहाँ दिखेंगे।')}
              </p>
            )}

            {toCheck.map((lot) => {
              const e = entryOf(lot.inwardEntryId)
              if (!e) return null
              const lines = e.lines.filter((l) => lot.lineIds.includes(l.id))
              const perType = new Map<string, number>()
              for (const w of liveWeighments(lot)) perType.set(w.materialTypeId, (perType.get(w.materialTypeId) ?? 0) + w.kg)
              return (
                <Card key={lot.key} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold text-slate-100">
                      {t('IQC report', 'आईक्यूसी रिपोर्ट')} · {t('Lot', 'लॉट')} {lot.lotNo} · {partyName(e.partyId)}
                    </p>
                    <p className="text-slate-300">
                      {t('Bill', 'बिल')} {e.billNo} · {lines.map((l) => `${billingName(l.billingTypeCode)} ${formatKg(l.kg)}`).join(' + ')} ·{' '}
                      {t('finished by', 'पूरा किया')} {name(lot.finishedBy)} {lot.finishedAt ? formatTime(lot.finishedAt) : ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      {[...perType].map(([id, kg]) => `${typeName(id)} ${formatKg(kg)}`).join(' · ')} · {t('weighed', 'तौला')}{' '}
                      {formatKg(liveWeighments(lot).reduce((a, w) => a + w.kg, 0))} / {t('bill', 'बिल')} {formatKg(lotBilledKg(lot, e))}
                    </p>
                  </div>
                  <SmallButton primary disabled={busy} onClick={() => void checkAndPrint(lot)}>
                    {t('Check and print', 'जाँचें और प्रिंट करें')}
                  </SmallButton>
                </Card>
              )
            })}

            {pendingBilled.map((b) => {
              const options = data.masters.billingTypes.filter(
                (o) => o.code !== b.code && o.active && !o.clubbedInto && o.approval === 'approved' && o.code !== 'CONSUMABLES',
              )
              return (
                <Card key={b.code} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm">
                      <p className="text-base font-semibold text-slate-100">
                        {t('New billed item', 'नया बिल आइटम')}: {b.name}
                      </p>
                      <p className="text-slate-400">
                        {t('Needs sorting at IQC', 'आईक्यूसी पर छँटाई')} · {t('added by', 'जोड़ा')} {name(b.createdBy)} {t('at the gate', 'गेट पर')}
                      </p>
                    </div>
                    {clubWaiting.has(b.id) ? (
                      <Chip tone="wait">{t('Club request waiting for Owner', 'मिलाने का अनुरोध मालिक के पास')}</Chip>
                    ) : (
                      <SmallButton primary disabled={busy} onClick={() => void run(() => approveBillingType(b.code), 'Approved.', 'स्वीकृत।')}>
                        {t('Approve', 'स्वीकृत करें')}
                      </SmallButton>
                    )}
                  </div>
                  {!clubWaiting.has(b.id) && !BUILT_IN_BILLING.has(b.code) && options.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor={`club-${b.id}`} className="text-sm text-slate-300">
                        {t('Or club it into', 'या इसमें मिलाएँ')}
                      </label>
                      <select
                        id={`club-${b.id}`}
                        className={`${inputClass} max-w-xs`}
                        value={clubInto[b.id] ?? ''}
                        onChange={(e) => setClubInto((c) => ({ ...c, [b.id]: e.target.value }))}
                      >
                        <option value="">{t('Choose a billed item', 'बिल आइटम चुनें')}</option>
                        {options.map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                      <SmallButton
                        disabled={busy || !clubInto[b.id]}
                        onClick={() =>
                          void run(
                            () => proposeListChange({ target: 'billing_type', action: 'club', targetId: b.id, payload: { into_code: clubInto[b.id] } }),
                            isOwner ? 'Clubbed.' : 'Sent to Owner for approval.',
                            isOwner ? 'मिला दिया गया।' : 'मालिक की स्वीकृति के लिए भेजा गया।',
                          )
                        }
                      >
                        {isOwner ? t('Club', 'मिलाएँ') : t('Send to Owner', 'मालिक को भेजें')}
                      </SmallButton>
                    </div>
                  )}
                </Card>
              )
            })}

            {pendingTypes.map((m) => {
              const group = materialGroupOf(m)
              const options = data.masters.materialTypes.filter(
                (o) => o.id !== m.id && o.active && !o.clubbedInto && o.approval === 'approved' && materialGroupOf(o) === group,
              )
              return (
                <Card key={m.id} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm">
                      <p className="text-base font-semibold text-slate-100">
                        {group === 'consumable' ? t('New consumable', 'नया उपभोग्य सामान') : t('New material type', 'नया माल प्रकार')}: {m.name}
                      </p>
                      <p className="text-slate-400">
                        {t(MATERIAL_GROUP_LABELS[group].en, MATERIAL_GROUP_LABELS[group].hi)} · {t('added by', 'जोड़ा')}{' '}
                        {name(m.createdBy)} {group === 'consumable' ? t('at the gate', 'गेट पर') : t('during IQC', 'आईक्यूसी के दौरान')}
                      </p>
                    </div>
                    {clubWaiting.has(m.id) ? (
                      <Chip tone="wait">{t('Club request waiting for Owner', 'मिलाने का अनुरोध मालिक के पास')}</Chip>
                    ) : (
                      <SmallButton
                        primary
                        disabled={busy}
                        onClick={() => void run(() => approveMaterialType(m.id), 'Approved.', 'स्वीकृत।')}
                      >
                        {t('Approve', 'स्वीकृत करें')}
                      </SmallButton>
                    )}
                  </div>
                  {!clubWaiting.has(m.id) && options.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor={`club-${m.id}`} className="text-sm text-slate-300">
                        {t('Or club it into', 'या इसमें मिलाएँ')}
                      </label>
                      <select
                        id={`club-${m.id}`}
                        className={`${inputClass} max-w-xs`}
                        value={clubInto[m.id] ?? ''}
                        onChange={(e) => setClubInto((c) => ({ ...c, [m.id]: e.target.value }))}
                      >
                        <option value="">{t('Choose a material', 'माल चुनें')}</option>
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                      <SmallButton
                        disabled={busy || !clubInto[m.id]}
                        onClick={() =>
                          void run(
                            () => proposeListChange({ target: 'material_type', action: 'club', targetId: m.id, payload: { into_id: clubInto[m.id] } }),
                            isOwner ? 'Clubbed.' : 'Sent to Owner for approval.',
                            isOwner ? 'मिला दिया गया।' : 'मालिक की स्वीकृति के लिए भेजा गया।',
                          )
                        }
                      >
                        {isOwner ? t('Club', 'मिलाएँ') : t('Send to Owner', 'मालिक को भेजें')}
                      </SmallButton>
                    </div>
                  )}
                </Card>
              )
            })}
          </section>

          {recentChecked.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-200">{t('Checked reports', 'जाँची गई रिपोर्ट')}</h2>
              <div className="flex flex-wrap gap-2">
                {recentChecked.map((lot) => (
                  <SmallButton key={lot.key} onClick={() => void openPrint(lot)}>
                    {t('Lot', 'लॉट')} {lot.lotNo} · {partyName(entryOf(lot.inwardEntryId)?.partyId ?? '')}
                  </SmallButton>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {printing && data && (
        <IqcReport
          lot={printing.lot}
          entry={printing.entry}
          partyName={partyName(printing.entry.partyId)}
          partyGstin={data.masters.parties.find((x) => x.id === printing.entry.partyId)?.gstin ?? null}
          billingName={billingName}
          types={data.masters.materialTypes}
          userName={name}
          lotsFinishedThatDay={printing.count}
          onClose={closePrint}
        />
      )}
    </main>
  )
}
