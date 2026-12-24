import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { ROLE_LABELS, isUserRole } from '../../types/auth'
import type { ReportDataset } from '../../types/reports'
import { addDays, dayIst, downMinutes } from '../lib/mntLogic'
import { fetchCheckReport, fetchTicketReport } from '../lib/mntService'
import type { MntData, Ticket } from '../lib/mntTypes'
import { passNo, passTitle, ticketRef } from '../lib/passLogic'
import { fetchPassReport, fetchWarrantyReport } from '../lib/passService'
import type { PassStatus } from '../lib/passTypes'
import { Alert, Button, Heading, inputClass } from '../components/mntUi'
import { fetchStockReport } from '../../stock/stockService'
import { gap } from '../../stock/stockLogic'

const STATUS: Record<Ticket['status'], string> = { reported: 'Reported', started: 'Repair started', fixed: 'Fixed', verified: 'Verified', cancelled: 'Cancelled' }
const PASS_STATUS: Record<PassStatus, string> = { waiting: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', stopped: 'Stopped at gate', out: 'Out', back: 'Back, to be checked', closed: 'Closed' }
type Kind = 'checks' | 'tickets' | 'passes' | 'warranties' | 'stock'
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })

// Downloads are in English, like the Furnace reports (the PDF font has no Hindi letters).
export function MntReportsPage({ data }: { data: MntData }) {
  const { t } = useLanguage()
  const today = dayIst()
  const [kind, setKind] = useState<Kind>('checks')
  const [from, setFrom] = useState(addDays(today, -6))
  const [to, setTo] = useState(today)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'red' | 'amber' | 'green'; text: string } | null>(null)
  const machineName = (code: string) => data.machines.find((m) => m.code === code)?.name ?? code

  async function build(): Promise<ReportDataset> {
    // Shares the Furnace export writer; recordType is only a label there.
    const base = { recordType: 'heats' as const }
    if (kind === 'tickets') {
      const tickets = await fetchTicketReport(from, to)
      return {
        ...base,
        title: `Breakdown tickets ${from} to ${to}`,
        columns: [
          { key: 'no', label: 'Ticket' }, { key: 'machine', label: 'Machine' }, { key: 'reported', label: 'Reported' }, { key: 'by', label: 'By' }, { key: 'dept', label: 'Department' },
          { key: 'problem', label: 'Problem' }, { key: 'status', label: 'Status' }, { key: 'work', label: 'Work done' }, { key: 'parts', label: 'Parts used' }, { key: 'hours', label: 'Hours to fix' },
        ],
        rows: tickets.map((k) => {
          const fixed = [...k.events].reverse().find((e) => e.kind === 'fixed')
          const down = downMinutes(k)
          return {
            no: ticketRef(k), machine: machineName(k.machine) + (k.place ? ` (${k.place})` : ''), reported: when(k.at), by: k.by, dept: k.dept && isUserRole(k.dept) ? ROLE_LABELS[k.dept].en : '', problem: k.problem, status: STATUS[k.status],
            work: fixed?.note ?? '', parts: fixed?.parts ?? '', hours: down == null ? '' : Math.round((down / 60) * 10) / 10,
          }
        }),
      }
    }
    if (kind === 'passes') {
      const passes = await fetchPassReport(from, to)
      return {
        ...base,
        title: `Returnable gate passes ${from} to ${to}`,
        columns: [
          { key: 'no', label: 'Pass' }, { key: 'made', label: 'Made' }, { key: 'item', label: 'Item' }, { key: 'machine', label: 'Machine' }, { key: 'vendor', label: 'Sent to' },
          { key: 'approved', label: 'Approved' }, { key: 'out', label: 'Went out' }, { key: 'due', label: 'Back by' }, { key: 'back', label: 'Came back' }, { key: 'cost', label: 'Cost (Rs)' }, { key: 'status', label: 'Status' },
        ],
        rows: passes.map((p) => {
          const last = (k: string) => [...p.events].reverse().find((e) => e.kind === k)
          const [ok, out, back, check] = ['approved', 'went_out', 'came_back', 'checked'].map(last)
          return {
            no: passNo(p), made: when(p.at), item: passTitle(p).replace(/×/g, 'x'), machine: p.machine ? machineName(p.machine) : '', vendor: p.vendor, approved: ok ? `${ok.by}, ${when(ok.at)}` : '',
            out: out ? when(out.at) : '', due: p.due, back: back ? when(back.at) : '', cost: check?.cost ?? '',
            status: p.status === 'closed' ? (check?.repaired === false ? 'Closed, not repaired' : 'Closed, repaired') : p.status === 'out' && p.due < today ? 'Out, LATE' : PASS_STATUS[p.status],
          }
        }),
      }
    }
    if (kind === 'warranties') {
      const list = await fetchWarrantyReport()
      return {
        ...base,
        title: `Live warranties on ${today}`,
        columns: [
          { key: 'item', label: 'Item' }, { key: 'machine', label: 'Machine' }, { key: 'kind', label: 'Type' }, { key: 'vendor', label: 'Vendor' }, { key: 'phone', label: 'Phone' },
          { key: 'covers', label: 'Covers' }, { key: 'starts', label: 'Starts' }, { key: 'ends', label: 'Ends' }, { key: 'pass', label: 'Gate pass' },
        ],
        rows: list.map((w) => ({
          item: w.item, machine: w.machine ? machineName(w.machine) : '', kind: w.kind === 'new' ? 'New' : 'Repair', vendor: w.vendor, phone: w.vendorPhone ?? '', covers: w.covers ?? '',
          starts: w.starts, ends: w.ends, pass: w.passNo ? passNo({ no: w.passNo, docNo: w.passDocNo }) : '',
        })),
      }
    }
    if (kind === 'stock') {
      const events = await fetchStockReport(from, to)
      const KIND = { issue: 'Given out', came_back: 'Came back unused', mistake: 'Mistake corrected', receipt: 'Received at gate', count: 'Counted' }
      const ANSWER = { used: 'Used, not written', damaged: 'Spilled or damaged', recount: 'Count again', loss: 'LOSS' }
      return {
        ...base,
        title: `Stock book ${from} to ${to}`,
        columns: [
          { key: 'at', label: 'When' }, { key: 'item', label: 'Item' }, { key: 'kind', label: 'Entry' }, { key: 'qty', label: 'Qty' }, { key: 'unit', label: 'Unit' }, { key: 'place', label: 'Where' },
          { key: 'taken', label: 'Taken by' }, { key: 'should', label: 'Should be' }, { key: 'diff', label: 'Difference' }, { key: 'answer', label: 'Answer' }, { key: 'by', label: 'Entered by' },
        ],
        rows: events.map((e) => {
          const diff = gap(e)
          return {
            at: e.night ? `Night of ${dayIst(e.at)}, by Security` : when(e.at), item: e.name, kind: e.tank ? 'Tank reading' : KIND[e.kind], qty: e.qty ?? '', unit: e.unit, place: e.machine ? machineName(e.machine) : (e.docNo ?? ''), taken: e.takenBy ?? '',
            should: e.expected == null ? '' : Math.round(e.expected * 100) / 100, diff: diff ?? '',
            answer: e.replaced ? 'Counted again later' : e.decision ? ANSWER[e.decision] + (e.note ? `: ${e.note}` : '') : diff != null && diff < 0 ? 'NOT ANSWERED' : '', by: e.by,
          }
        }),
      }
    }
    const { runs, missed } = await fetchCheckReport(from, to)
    const rows = [
      ...runs.map((r) => ({
        date: r.date, machine: machineName(r.machine), code: r.machine,
        result: r.notRunning ? 'Not running' : r.problems.length > 0 ? 'Problem' : 'Fine',
        problems: r.problems.map((p) => `${p.en}: ${p.note} (ticket ${p.ticketDocNo ?? p.ticketNo ?? '-'}${p.cancelled ? ', cancelled' : ''})`).join('; '),
        by: r.by, at: when(r.at), late: r.late ? `Late: ${r.lateReason ?? ''}` : '',
      })),
      ...missed.map((m) => ({ date: m.date, machine: machineName(m.machine), code: m.machine, result: 'NOT CHECKED', problems: '', by: '', at: '', late: '' })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code))
    return {
      ...base,
      title: `Machine checks ${from} to ${to}`,
      columns: [
        { key: 'date', label: 'Date' }, { key: 'machine', label: 'Machine' }, { key: 'code', label: 'Code' }, { key: 'result', label: 'Result' },
        { key: 'problems', label: 'Problems' }, { key: 'by', label: 'Checked by' }, { key: 'at', label: 'Saved' }, { key: 'late', label: 'Note' },
      ],
      rows,
    }
  }

  async function download(format: 'pdf' | 'excel') {
    setBusy(true)
    setMessage(null)
    try {
      const d = await build()
      if (d.rows.length === 0) setMessage({ tone: 'amber', text: kind === 'warranties' ? t('No live warranty yet.', 'अभी कोई वारंटी नहीं।') : t('Nothing was recorded on these dates.', 'इन तारीखों में कुछ दर्ज नहीं।') })
      else {
        // Loaded only when asked: the PDF / Excel code is heavy for a phone's first load.
        const { exportReportExcel, exportReportPdf } = await import('../../lib/reportExport')
        if (format === 'pdf') exportReportPdf(d)
        else exportReportExcel(d)
        setMessage({ tone: 'green', text: t(`Downloaded: ${d.rows.length} rows`, `डाउनलोड हुआ: ${d.rows.length} पंक्तियाँ`) })
      }
    } catch (err) {
      setMessage({ tone: 'red', text: readableError(err, t) })
    } finally {
      setBusy(false)
    }
  }

  const option = (id: Kind, label: string) => (
    <button type="button" aria-pressed={kind === id} onClick={() => setKind(id)} className={`min-h-14 rounded-xl border px-4 text-left font-semibold ${kind === id ? 'border-purple-300 bg-purple-950 text-purple-200' : 'border-slate-600 text-slate-100'}`}>{label}</button>
  )
  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="text-2xl font-bold text-slate-100 lg:text-3xl">{t('Reports', 'रिपोर्ट')}</h1>
      <div className="grid gap-2 sm:grid-cols-2">{option('checks', t('Daily machine checks', 'रोज़ की मशीन जाँच'))}{option('tickets', t('Breakdown tickets', 'खराबी टिकट'))}{option('passes', t('Gate passes', 'गेट पास'))}{option('warranties', t('Live warranties', 'चालू वारंटी'))}{option('stock', t('Stock book and losses', 'स्टॉक का हिसाब और नुकसान'))}</div>
      {kind !== 'warranties' && <><Heading>{t('Dates', 'तारीखें')}</Heading>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1"><span className="text-sm text-slate-200">{t('From', 'से')}</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputClass} /></label>
        <label className="block space-y-1"><span className="text-sm text-slate-200">{t('To', 'तक')}</span><input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} className={inputClass} /></label>
      </div></>}
      <div className="flex gap-3">
        <Button disabled={busy || !from || !to} onClick={() => void download('pdf')} className="flex-1">PDF</Button>
        <Button kind="plain" disabled={busy || !from || !to} onClick={() => void download('excel')} className="flex-1">Excel</Button>
      </div>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </div>
  )
}
