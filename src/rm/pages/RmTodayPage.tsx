import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { fetchAllUsers } from '../../lib/userManagementService'
import { IqcReport } from '../components/IqcReport'
import { Card, Chip, ErrorBox, Notice, SmallButton, formatKg, formatTime, inputClass, todayIst, dayIst } from '../components/rmUi'
import {
  checkIqcLot,
  countLotsSortedSameDay,
  fetchLotsForOffice,
  fetchRecentInward,
  isConsumableEntry,
  loadMasters,
  type InwardEntry,
  type IqcLot,
  type LotWithEntry,
} from '../lib/rmInwardService'
import {
  MATERIAL_GROUP_LABELS,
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
  toCheck: LotWithEntry[]
  recentChecked: LotWithEntry[]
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
      const [masters, entries, lots, requests, users] = await Promise.all([
        loadMasters(),
        fetchRecentInward(30),
        fetchLotsForOffice(),
        fetchListChangeRequests(),
        fetchAllUsers().catch(() => []),
      ])
      setData({
        masters,
        entries,
        toCheck: lots.toCheck,
        recentChecked: lots.recentChecked,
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

  async function openPrint(lot: IqcLot, entry: InwardEntry) {
    const count = await countLotsSortedSameDay(lot.sortedBy, lot.sortedAt)
    setPrinting({ lot, entry, count })
  }

  async function checkAndPrint(x: LotWithEntry) {
    setBusy(true)
    setError(null)
    try {
      await checkIqcLot(x.lot.id)
      await openPrint({ ...x.lot, checkedAt: new Date().toISOString(), checkedBy: user!.id }, x.entry)
      await load()
    } catch (err) {
      setError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const today = todayIst()
  const trucksToday = data?.entries.filter((e) => e.entryDate === today).length ?? 0
  const waitingIqc = data?.entries.filter((e) => !isConsumableEntry(e) && !e.lot).length ?? 0
  const sortedToday = data?.entries.filter((e) => e.lot && dayIst(e.lot.sortedAt) === today).length ?? 0
  const toCheckCount = (data?.toCheck.length ?? 0) + pendingTypes.length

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
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              [t('1 · Gate Entry', '1 · गेट एंट्री'), t('Trucks today', 'आज की गाड़ियाँ'), String(trucksToday)],
              [t('2 · IQC Supervisor', '2 · आईक्यूसी सुपरवाइज़र'), t('Waiting for IQC', 'आईक्यूसी बाकी'), String(waitingIqc)],
              [t('3 · Stock', '3 · स्टॉक'), t('Lots sorted today', 'आज छँटे लॉट'), String(sortedToday)],
            ].map(([step, label, n]) => (
              <Card key={step}>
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

            {data.toCheck.map((x) => (
              <Card key={x.lot.id} className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="text-base font-semibold text-slate-100">
                    {t('IQC report', 'आईक्यूसी रिपोर्ट')} · {t('Lot', 'लॉट')} {x.lot.lotNo} · {partyName(x.entry.partyId)}
                  </p>
                  <p className="text-slate-300">
                    {t('Bill', 'बिल')} {x.entry.billNo} · {formatKg(x.entry.billKg)} {t('on bill', 'बिल पर')} ·{' '}
                    {t('sorted by', 'छँटाई')} {name(x.lot.sortedBy)} {formatTime(x.lot.sortedAt)}
                  </p>
                  <p className="text-xs text-slate-400">
                    {x.lot.lines.map((l) => `${typeName(l.materialTypeId)} ${formatKg(l.kg)}`).join(' · ')}
                  </p>
                </div>
                <SmallButton primary disabled={busy} onClick={() => void checkAndPrint(x)}>
                  {t('Check and print', 'जाँचें और प्रिंट करें')}
                </SmallButton>
              </Card>
            ))}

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
                        {t('New material type', 'नया माल प्रकार')}: {m.name}
                      </p>
                      <p className="text-slate-400">
                        {t(MATERIAL_GROUP_LABELS[group].en, MATERIAL_GROUP_LABELS[group].hi)} · {t('added by', 'जोड़ा')}{' '}
                        {name(m.createdBy)} {t('during IQC', 'आईक्यूसी के दौरान')}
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

          {data.recentChecked.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-200">{t('Checked reports', 'जाँची गई रिपोर्ट')}</h2>
              <div className="flex flex-wrap gap-2">
                {data.recentChecked.map((x) => (
                  <SmallButton key={x.lot.id} onClick={() => void openPrint(x.lot, x.entry)}>
                    {t('Lot', 'लॉट')} {x.lot.lotNo} · {partyName(x.entry.partyId)}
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
          billingName={billingName(printing.entry.billingTypeCode)}
          types={data.masters.materialTypes}
          sorterName={name(printing.lot.sortedBy)}
          checkerName={printing.lot.checkedBy ? name(printing.lot.checkedBy) : null}
          lotsSortedThatDay={printing.count}
          onClose={closePrint}
        />
      )}
    </main>
  )
}
