import { ticketRef } from '../lib/passLogic'
import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { downMinutes, isFacility } from '../lib/mntLogic'
import { changeList, fetchHistory } from '../lib/mntService'
import type { CheckPoint, ListAction, Machine, MntData, Ticket } from '../lib/mntTypes'
import { Alert, Button, Card, Chip, Heading, StatusChip, formatWhen, inputClass, useNames } from '../components/mntUi'

// Machines and their daily check points. Tap a machine for its breakdown history. The Owner's
// changes apply at once; the Plant Head's go to the Owner first. Maintenance can add a machine at
// once, but not take one off or change the checks (owner decision, Dec 2026).
export function MachinesPage({ data, reload, openCode, onOpenCode, onOpenTicket, onSendOut }: {
  data: MntData
  reload: () => Promise<void>
  openCode: string | null
  onOpenCode: (code: string | null) => void
  onOpenTicket: (key: string) => void
  /** Maintenance only: start a gate pass for this machine. */
  onSendOut?: (machine: string) => void
}) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const isOwner = user?.role === 'admin_owner'
  const canChange = user?.role !== 'maintenance'
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<{ type: string; point: CheckPoint | null } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)

  async function change(action: ListAction, payload: Record<string, unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await changeList(action, payload)
      setNotice(result === 'applied' ? t('List changed', 'सूची बदल गई') : t('Sent to the Admin for approval', 'एडमिन की स्वीकृति के लिए भेजा'))
      await reload()
      return true
    } catch (err) {
      setError(readableError(err, t))
      return false
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }
  // Second tap confirms, so a stray tap changes nothing.
  const twice = (key: string, action: () => void) => (confirm === key ? action() : setConfirm(key))

  const machine = data.machines.find((m) => m.code === openCode)
  if (machine) return <MachineHistory machine={machine} data={data} onBack={() => onOpenCode(null)} onOpenTicket={onOpenTicket} onSendOut={onSendOut} />
  const active = data.machines.filter((m) => m.active)
  const officeItems = active.filter((m) => isFacility(data, m.code)).length
  const plant = active.length - officeItems

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{t(`${plant} machines, ${officeItems} office items`, `${plant} मशीनें, ${officeItems} ऑफ़िस के सामान`)}</h1>
          <p className="text-slate-400">{!canChange ? t('A machine you add can be used at once. To take one off the list, ask the Plant Manager.', 'जोड़ी हुई मशीन तुरंत इस्तेमाल हो सकती है। सूची से हटाने के लिए प्लांट मैनेजर से कहें।') : isOwner ? t('Your changes apply at once.', 'आपके बदलाव तुरंत लागू होते हैं।') : t('Changes go to the Admin for approval.', 'बदलाव एडमिन की स्वीकृति के बाद लागू होते हैं।')}</p>
        </div>
        <Button kind="plain" onClick={() => setAdding(!adding)}>{adding ? t('Close', 'बंद करें') : t('Add a machine', 'मशीन जोड़ें')}</Button>
      </div>
      {notice && <Alert tone="green">{notice}</Alert>}
      {error && <Alert tone="red">{error}</Alert>}
      {adding && <AddMachine data={data} busy={busy} onSave={async (p) => { if (await change('add_machine', p)) setAdding(false) }} />}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {data.types.map((type) => {
          const machines = data.machines.filter((m) => m.type === type.code)
          const points = data.points.filter((p) => p.type === type.code)
          if (machines.length === 0) return null
          return (
            <Card key={type.code} className="space-y-3">
              <h2 className="text-lg font-bold text-slate-100">{t(type.name, type.nameHi)}</h2>
              <ul className="space-y-1">
                {machines.map((m) => (
                  <li key={m.code} className="flex flex-wrap items-center justify-between gap-x-3">
                    <button type="button" onClick={() => onOpenCode(m.code)} className="min-h-11 text-left font-semibold text-purple-300 underline">
                      {t(m.name, m.nameHi)} <span className="text-sm font-normal text-slate-400">{m.code}</span>
                    </button>
                    {canChange && <button type="button" disabled={busy} onClick={() => twice(m.code, () => void change(m.active ? 'machine_off' : 'machine_on', { code: m.code }))} className="min-h-11 text-sm font-semibold text-slate-300 underline">
                      {confirm === m.code ? t('Tap again to confirm', 'पक्का करने के लिए फिर दबाएँ') : m.active ? t('Take off the list', 'सूची से हटाएँ') : t('Off the list. Bring back', 'सूची में नहीं। वापस लाएँ')}
                    </button>}
                    {!canChange && !m.active && <span className="text-sm text-slate-400">{t('Off the list', 'सूची में नहीं')}</span>}
                  </li>
                ))}
              </ul>
              {type.daily ? (
                <details open={form?.type === type.code || undefined}>
                  <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-200">{t(`Daily check: ${points.length} points`, `रोज़ की जाँच: ${points.length} बिंदु`)}</summary>
                  <ol className="space-y-2">
                    {points.map((p) =>
                      form?.point?.id === p.id ? (
                        <li key={p.id}><PointForm point={p} busy={busy} onCancel={() => setForm(null)} onSave={async (v) => { if (await change('edit_point', { point_id: p.id, ...v })) setForm(null) }} /></li>
                      ) : (
                        <li key={p.id} className="border-t border-slate-700 pt-2">
                          <p className="text-slate-100">{p.en} {p.safety && <Chip tone="red">{t('Safety', 'सुरक्षा')}</Chip>}</p>
                          <p className="text-sm text-slate-400">{p.hi}</p>
                          {canChange && <p className="flex gap-4 text-sm font-semibold text-slate-300">
                            <button type="button" onClick={() => setForm({ type: type.code, point: p })} className="min-h-11 underline">{t('Change', 'बदलें')}</button>
                            <button type="button" disabled={busy} onClick={() => twice(p.id, () => void change('remove_point', { point_id: p.id }))} className="min-h-11 underline">
                              {confirm === p.id ? t('Tap again to remove', 'हटाने के लिए फिर दबाएँ') : t('Remove', 'हटाएँ')}
                            </button>
                          </p>}
                        </li>
                      ),
                    )}
                  </ol>
                  {form?.type === type.code && form.point == null ? (
                    <PointForm point={null} busy={busy} onCancel={() => setForm(null)} onSave={async (v) => { if (await change('add_point', { type_code: type.code, ...v })) setForm(null) }} />
                  ) : canChange && (
                    <button type="button" onClick={() => setForm({ type: type.code, point: null })} className="mt-1 min-h-11 font-semibold text-purple-300 underline">{t('Add a check point', 'जाँच बिंदु जोड़ें')}</button>
                  )}
                </details>
              ) : type.facility ? (
                <p className="text-sm text-slate-400">{t('No daily check. Used for breakdown tickets, gate passes and warranties.', 'रोज़ की जाँच नहीं। खराबी टिकट, गेट पास और वारंटी के लिए।')}</p>
              ) : (
                <p className="text-sm text-slate-400">{t('No daily check in the app yet. Keep using the paper sheet.', 'अभी ऐप में रोज़ की जाँच नहीं। कागज़ वाली शीट जारी रखें।')}</p>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}

function PointForm({ point, busy, onSave, onCancel }: { point: CheckPoint | null; busy: boolean; onSave: (v: { label_en: string; label_hi: string; safety: boolean }) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage()
  const [en, setEn] = useState(point?.en ?? '')
  const [hi, setHi] = useState(point?.hi ?? '')
  const [safety, setSafety] = useState(point?.safety ?? false)
  return (
    <div className="space-y-3 rounded-xl border border-slate-600 p-3">
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-200">{t('What to check (English)', 'क्या जाँचना है (अंग्रेज़ी)')}</span><input value={en} onChange={(e) => setEn(e.target.value)} className={inputClass} /></label>
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-200">{t('What to check (Hindi)', 'क्या जाँचना है (हिंदी)')}</span><input value={hi} onChange={(e) => setHi(e.target.value)} className={inputClass} /></label>
      <label className="flex min-h-11 items-center gap-3 text-slate-200"><input type="checkbox" checked={safety} onChange={(e) => setSafety(e.target.checked)} className="h-6 w-6" />{t('Safety point: a problem shows “do not use”', 'सुरक्षा बिंदु: खराबी पर “इस्तेमाल न करें” दिखेगा')}</label>
      <div className="flex gap-2">
        <Button kind="plain" onClick={onCancel} className="flex-1">{t('Cancel', 'रद्द करें')}</Button>
        <Button kind="plain" disabled={busy || !en.trim()} onClick={() => void onSave({ label_en: en.trim(), label_hi: hi.trim(), safety })} className="flex-1">{t('Save', 'सेव करें')}</Button>
      </div>
    </div>
  )
}

function AddMachine({ data, busy, onSave }: { data: MntData; busy: boolean; onSave: (p: Record<string, unknown>) => Promise<void> }) {
  const { t } = useLanguage()
  const [name, setName] = useState('')
  const [nameHi, setNameHi] = useState('')
  const [code, setCode] = useState('')
  const [type, setType] = useState('')
  const chosen = data.types.find((x) => x.code === type)
  return (
    <Card className="grid gap-3 lg:grid-cols-2">
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-200">{t('Name (English)', 'नाम (अंग्रेज़ी)')}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Forklift 4" className={inputClass} /></label>
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-200">{t('Name (Hindi)', 'नाम (हिंदी)')}</span><input value={nameHi} onChange={(e) => setNameHi(e.target.value)} placeholder="फोर्कलिफ्ट 4" className={inputClass} /></label>
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-200">{t('Code painted on it. Leave empty if none', 'उस पर लिखा कोड। न हो तो खाली छोड़ें')}</span><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="FL-04" className={inputClass} /></label>
      <label className="block space-y-1">
        <span className="text-sm font-semibold text-slate-200">{t('Type', 'प्रकार')}</span>
        <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
          <option value="">{t('Choose', 'चुनें')}</option>
          {data.types.map((x) => <option key={x.code} value={x.code}>{t(x.name, x.nameHi)}</option>)}
        </select>
        {chosen && <span className="block text-sm text-slate-300">{chosen.daily ? t('Gets the same daily check as the others of this type, from today.', 'आज से इस प्रकार वाली रोज़ की जाँच होगी।') : t('No daily check for this type.', 'इस प्रकार की रोज़ की जाँच नहीं।')}</span>}
      </label>
      <Button disabled={busy || !name.trim() || !type} onClick={() => void onSave({ name: name.trim(), name_hi: nameHi.trim(), code: code.trim(), type_code: type })} className="lg:col-span-2">{t('Save machine', 'मशीन सेव करें')}</Button>
    </Card>
  )
}

function MachineHistory({ machine, data, onBack, onOpenTicket, onSendOut }: { onSendOut?: (machine: string) => void; machine: Machine; data: MntData; onBack: () => void; onOpenTicket: (key: string) => void }) {
  const { t, language } = useLanguage()
  const names = useNames(data)
  const [tickets, setTickets] = useState<Ticket[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    fetchHistory(machine.code)
      .then((x) => live && setTickets(x))
      .catch((err: unknown) => live && setError(readableError(err, t)))
    return () => {
      live = false
    }
  }, [machine.code, t])
  const recent = data.runs.filter((r) => r.machine === machine.code)
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="min-h-11 font-semibold text-slate-200">‹ {t('All machines', 'सभी मशीनें')}</button>
      <div>
        <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{t(machine.name, machine.nameHi)}</h1>
        <p className="text-slate-400">{machine.code}</p>
      </div>
      {onSendOut && <Button kind="plain" onClick={() => onSendOut(machine.code)}>{t('Make a gate pass for this', 'इसका गेट पास बनाएँ')}</Button>}
      {error && <Alert tone="red">{error}</Alert>}
      <section className="space-y-2">
        <Heading>{t('Breakdowns', 'खराबियाँ')}{tickets ? ` (${tickets.length})` : ''}</Heading>
        {!tickets && !error && <p className="text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}
        {tickets?.length === 0 && <p className="text-slate-400">{t('No breakdown recorded.', 'कोई खराबी दर्ज नहीं।')}</p>}
        {tickets?.map((k) => {
          const down = downMinutes(k)
          const fixed = [...k.events].reverse().find((e) => e.kind === 'fixed')
          const inList = data.tickets.some((x) => x.key === k.key)
          return (
            <Card key={k.key} className="grid gap-2 lg:grid-cols-[1fr_1fr_auto]">
              <div>
                <p className="font-semibold text-slate-100">{k.place ? `${k.place}: ` : ''}{k.problem}</p>
                <p className="text-sm text-slate-400">{t('Ticket', 'टिकट')} {ticketRef(k)} · {formatWhen(k.at, language)}</p>
              </div>
              <div className="text-sm text-slate-300">
                {fixed && <p>{fixed.note}</p>}
                {fixed?.parts && <p>{t('Parts used', 'लगे पार्ट्स')}: {fixed.parts}</p>}
                {down != null && <p>{t('Down for', 'बंद रही')}: {names.duration(down)}</p>}
              </div>
              <div className="flex items-center gap-3">
                <StatusChip ticket={k} />
                {inList && <button type="button" onClick={() => onOpenTicket(k.key)} className="min-h-11 font-semibold text-purple-300 underline">{t('Open', 'खोलें')}</button>}
              </div>
            </Card>
          )
        })}
      </section>
      {!isFacility(data, machine.code) && <section className="space-y-2">
        <Heading>{t('Checks this week', 'इस हफ्ते की जाँच')}</Heading>
        {recent.length === 0 && <p className="text-slate-400">{t('No checks saved yet.', 'अभी कोई जाँच सेव नहीं।')}</p>}
        <ul className="space-y-2">
          {recent.map((r) => (
            <li key={r.key} className="border-t border-slate-700 pt-2 text-slate-200">
              <b>{formatWhen(r.at, language)}</b> · {r.by}{r.late ? ` · ${t('late', 'देर से')}: ${r.lateReason ?? ''}` : ''}
              <span className="block text-sm">
                {r.notRunning ? t('Not running', 'बंद') : r.problems.length === 0 ? t('All points fine', 'सभी बिंदु ठीक') : r.problems.map((p) => `${t(p.en, p.hi)}: ${p.note}${p.cancelled ? ` (${t('ticket cancelled', 'टिकट रद्द')})` : ''}`).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      </section>}
    </div>
  )
}
