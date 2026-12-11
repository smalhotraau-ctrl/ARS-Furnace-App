import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { BigButton, Card, Chip, ErrorBox, Field, Notice, SmallButton, dayIst, formatKg, formatTime, inputClass, todayIst } from '../components/rmUi'
import {
  fetchRecentInward,
  isConsumableEntry,
  loadMasters,
  saveIqcLot,
  sortableTypes,
  takeDroppedNotices,
  type InwardEntry,
} from '../lib/rmInwardService'
import { addMaterialTypeFromIqc, materialGroupOf, type MaterialType } from '../lib/rmMastersService'
import type { CachedMasters } from '../lib/rmOfflineStore'

interface LineDraft {
  key: string
  typeId: string
  kg: string
}

// Step 2 — IQC Supervisor. Every truck waiting for sorting, then "what came out of this truck",
// kg per material. A new material type can be added on the spot; it waits for Plant Head.
export function RmIqcPage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [masters, setMasters] = useState<CachedMasters | null>(null)
  const [entries, setEntries] = useState<InwardEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [lines, setLines] = useState<LineDraft[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newGroup, setNewGroup] = useState<'aluminium' | 'not_aluminium'>('aluminium')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [m, e] = await Promise.all([loadMasters(), fetchRecentInward(30)])
      setMasters(m)
      setEntries(e)
      setError(
        takeDroppedNotices().length > 0
          ? t(
              'Another IQC Supervisor had already saved the IQC for a truck you also sorted. Their report was kept; yours was not saved.',
              'एक गाड़ी की आईक्यूसी दूसरे सुपरवाइज़र ने पहले ही सेव कर दी थी। उनकी रिपोर्ट रखी गई; आपकी सेव नहीं हुई।',
            )
          : null,
      )
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [t])

  useEffect(() => {
    void load()
    const onOnline = () => void load()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [load])

  const types = useMemo(() => sortableTypes(masters?.materialTypes ?? []), [masters])
  const aluminium = types.filter((m) => materialGroupOf(m) === 'aluminium')
  const notAluminium = types.filter((m) => materialGroupOf(m) === 'not_aluminium')
  const waiting = entries
    .filter((e) => !isConsumableEntry(e) && !e.lot)
    .sort((a, b) => a.enteredAt.localeCompare(b.enteredAt))
  const today = todayIst()
  const doneToday = entries.filter((e) => e.lot && (e.lot.pending || dayIst(e.lot.sortedAt) === today))

  if (!user) return null

  const partyName = (id: string) => masters?.parties.find((p) => p.id === id)?.name ?? t('Party', 'पार्टी')
  const billingName = (code: string) => masters?.billingTypes.find((b) => b.code === code)?.name ?? code
  const typeName = (id: string) => masters?.materialTypes.find((m) => m.id === id)?.name ?? ''
  const open = entries.find((e) => e.id === openId) ?? null

  function startSorting(e: InwardEntry) {
    setOpenId(e.id)
    setLines([
      { key: crypto.randomUUID(), typeId: aluminium[0]?.id ?? '', kg: '' },
      { key: crypto.randomUUID(), typeId: notAluminium[0]?.id ?? '', kg: '' },
    ])
    setFormError(null)
    setNotice(null)
    setNewOpen(false)
  }

  function setLine(key: string, patch: Partial<LineDraft>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  async function addNewType() {
    const name = newName.trim()
    if (!name) return setFormError(t('Type the name of the new material.', 'नए माल का नाम लिखें।'))
    if (!navigator.onLine)
      return setFormError(t('A new material type needs internet. Try again when online.', 'नया माल जोड़ने के लिए इंटरनेट चाहिए।'))
    setBusy(true)
    setFormError(null)
    try {
      const id = await addMaterialTypeFromIqc(name, newGroup)
      const m = await loadMasters()
      setMasters(m)
      setLines((ls) => [...ls, { key: crypto.randomUUID(), typeId: id, kg: '' }])
      setNewOpen(false)
      setNewName('')
    } catch (err) {
      setFormError(readableError(err, t))
    } finally {
      setBusy(false)
    }
  }

  function save() {
    if (!open) return
    const merged = new Map<string, number>()
    for (const l of lines) {
      const kg = Number(l.kg)
      if (!l.typeId || l.kg.trim() === '') continue
      if (!(kg > 0)) return setFormError(t('Every kg must be a number above 0.', 'हर किलो 0 से ज़्यादा संख्या हो।'))
      merged.set(l.typeId, (merged.get(l.typeId) ?? 0) + kg)
    }
    if (merged.size === 0) return setFormError(t('Enter the kg for at least one material.', 'कम से कम एक माल का किलो डालें।'))
    saveIqcLot(
      user!.id,
      open.id,
      [...merged].map(([materialTypeId, kg]) => ({ materialTypeId, kg })),
    )
    setNotice(
      t(
        'Saved. Added to stock and sent to Plant Head for checking.',
        'सेव हो गया। स्टॉक में जुड़ गया और जाँच के लिए प्लांट प्रमुख को भेजा गया।',
      ),
    )
    setOpenId(null)
    void load()
  }

  const total = lines.reduce((a, l) => a + (Number(l.kg) > 0 ? Number(l.kg) : 0), 0)
  const diff = open ? total - open.billKg : 0

  const typeOptions = (list: MaterialType[]) =>
    list.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
        {m.approval === 'pending' ? ` (${t('new', 'नया')})` : ''}
      </option>
    ))

  return (
    <main className={floorWorkerPageClass(user.role)}>
      <div className="mx-auto max-w-md space-y-5">
        {error && <ErrorBox>{error}</ErrorBox>}

        {!open && (
          <>
            {notice && <Notice>{notice}</Notice>}
            <section className="space-y-2">
              <h2 className="text-lg font-semibold text-slate-100">
                {t(`Waiting for IQC (${waiting.length})`, `आईक्यूसी बाकी (${waiting.length})`)}
              </h2>
              {waiting.length === 0 && (
                <p className="text-sm text-slate-400">
                  {t('Nothing waiting. New trucks appear here after Gate Entry.', 'कुछ बाकी नहीं। गेट एंट्री के बाद नई गाड़ियाँ यहाँ दिखेंगी।')}
                </p>
              )}
              {waiting.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => startSorting(e)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-left hover:border-sky-500"
                >
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold text-slate-100">{partyName(e.partyId)}</p>
                    <p className="text-slate-300">
                      {billingName(e.billingTypeCode)} · {formatKg(e.billKg)} {t('on bill', 'बिल पर')}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatTime(e.enteredAt)}
                      {e.vehicleNo ? ` · ${e.vehicleNo}` : ''} · {t('Bill', 'बिल')} {e.billNo}
                    </p>
                  </div>
                  <Chip tone="wait">{t('Sort now', 'छाँटें')}</Chip>
                </button>
              ))}
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-slate-100">
                {t(`Done today (${doneToday.length})`, `आज पूरे (${doneToday.length})`)}
              </h2>
              {doneToday.map((e) => (
                <Card key={e.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-slate-100">
                      {e.lot!.lotNo != null ? `${t('Lot', 'लॉट')} ${e.lot!.lotNo} · ` : ''}
                      {partyName(e.partyId)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {e.lot!.lines.map((l) => `${typeName(l.materialTypeId)} ${formatKg(l.kg)}`).join(' · ')}
                    </p>
                  </div>
                  {e.lot!.pending ? (
                    <Chip tone="upload">{t('Waiting to upload', 'अपलोड बाकी')}</Chip>
                  ) : e.lot!.checkedAt ? (
                    <Chip tone="done">{t('Checked', 'जाँचा गया')}</Chip>
                  ) : (
                    <Chip tone="info">{t('With Plant Head', 'प्लांट प्रमुख के पास')}</Chip>
                  )}
                </Card>
              ))}
            </section>
          </>
        )}

        {open && (
          <form
            className="space-y-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              save()
            }}
          >
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                {partyName(open.partyId)} · {billingName(open.billingTypeCode)}
              </h2>
              <p className="text-sm text-slate-400">
                {t('Bill', 'बिल')} {open.billNo} · {formatKg(open.billKg)} {t('on bill', 'बिल पर')}
              </p>
            </div>

            <p className="text-sm font-semibold text-slate-300">{t('What came out of this truck', 'इस गाड़ी से क्या निकला')}</p>
            {lines.map((l, i) => (
              <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
                <select
                  aria-label={t(`Material ${i + 1}`, `माल ${i + 1}`)}
                  className={inputClass}
                  value={l.typeId}
                  onChange={(e) => setLine(l.key, { typeId: e.target.value })}
                >
                  <optgroup label={t('Aluminium', 'एल्युमिनियम')}>{typeOptions(aluminium)}</optgroup>
                  <optgroup label={t('Not aluminium', 'एल्युमिनियम नहीं')}>{typeOptions(notAluminium)}</optgroup>
                </select>
                <input
                  aria-label={t(`Kg for material ${i + 1}`, `माल ${i + 1} का किलो`)}
                  inputMode="decimal"
                  placeholder="kg"
                  className={inputClass}
                  value={l.kg}
                  onChange={(e) => setLine(l.key, { kg: e.target.value })}
                />
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <SmallButton onClick={() => setLines((ls) => [...ls, { key: crypto.randomUUID(), typeId: aluminium[0]?.id ?? '', kg: '' }])}>
                {t('+ Add another line', '+ एक और लाइन')}
              </SmallButton>
              <SmallButton onClick={() => setNewOpen((v) => !v)}>{t('+ New material type', '+ नया माल प्रकार')}</SmallButton>
            </div>

            {newOpen && (
              <div className="space-y-3 rounded-xl border border-sky-500/40 bg-sky-950/40 p-3">
                <Field label={t('Name of the new material', 'नए माल का नाम')} htmlFor="iqc-new-name">
                  <input id="iqc-new-name" className={inputClass} value={newName} onChange={(e) => setNewName(e.target.value)} />
                </Field>
                <Field label={t('Group', 'समूह')} htmlFor="iqc-new-group">
                  <select
                    id="iqc-new-group"
                    className={inputClass}
                    value={newGroup}
                    onChange={(e) => setNewGroup(e.target.value === 'not_aluminium' ? 'not_aluminium' : 'aluminium')}
                  >
                    <option value="aluminium">{t('Aluminium', 'एल्युमिनियम')}</option>
                    <option value="not_aluminium">{t('Not aluminium', 'एल्युमिनियम नहीं')}</option>
                  </select>
                </Field>
                <p className="text-xs text-slate-300">
                  {t('You can use it straight away. Plant Head approves it.', 'आप इसे तुरंत इस्तेमाल कर सकते हैं। प्लांट प्रमुख इसे स्वीकृत करेंगे।')}
                </p>
                <SmallButton primary disabled={busy} onClick={() => void addNewType()}>
                  {t('Add and use', 'जोड़ें और इस्तेमाल करें')}
                </SmallButton>
              </div>
            )}

            <Card className="space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-300">{t('Sorted total', 'छँटा कुल')}</span>
                <b className="tabular-nums text-slate-100">{formatKg(total)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">{t('On bill', 'बिल पर')}</span>
                <span className="tabular-nums text-slate-200">{formatKg(open.billKg)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">{t('Difference', 'अंतर')}</span>
                <span className="tabular-nums text-slate-200">
                  {diff > 0 ? '+' : diff < 0 ? '−' : ''}
                  {formatKg(Math.abs(diff))}
                </span>
              </div>
            </Card>

            {formError && <ErrorBox>{formError}</ErrorBox>}
            <BigButton type="submit" sub={t('रिपोर्ट सेव करें', 'Save IQC report')}>
              {t('Save IQC report', 'रिपोर्ट सेव करें')}
            </BigButton>
            <div className="text-center">
              <SmallButton onClick={() => setOpenId(null)}>{t('Back', 'वापस')}</SmallButton>
            </div>
          </form>
        )}
      </div>
    </main>
  )
}
