import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import qrcode from 'qrcode-generator'
import { useLanguage } from '../../context/LanguageContext'
import { dayIst } from '../lib/mntLogic'
import { passLink, passNo } from '../lib/passLogic'
import type { GatePass, PassData } from '../lib/passTypes'

function Qr({ text }: { text: string }) {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    const n = qr.getModuleCount()
    let d = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`
    return { path: d, size: n }
  }, [text])
  return <svg viewBox={`-2 -2 ${size + 4} ${size + 4}`} className="h-28 w-28 shrink-0 bg-white" role="img" aria-label="QR"><path d={path} fill="#000" /></svg>
}

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })

// The paper gate pass: one A4 page, always light. English with Hindi beside it, whatever the app's
// language, because the vendor and the guard both read it. Paper is optional: the gate goes by the
// app, and the code on the page opens the live pass.
export function PassPrint({ pass, data, onClose }: { pass: GatePass; data: PassData; onClose: () => void }) {
  const { t } = useLanguage()
  const [sign, setSign] = useState(true)
  useEffect(() => {
    document.body.classList.add('rm-printing')
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('rm-printing')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const approval = [...pass.events].reverse().find((e) => e.kind === 'approved')
  if (!approval || pass.no == null) return null
  const machine = data.machines.find((m) => m.code === pass.machine)?.name
  const { company } = data
  const cell = 'border border-[#94a3b8] px-2 py-1.5 text-left align-top'
  const facts: [string, string][] = [
    ['Date / तारीख', day(dayIst(pass.at))],
    ['Back by / कब तक', day(pass.due)],
    ['Sent to / किसके पास', [pass.vendor, pass.vendorPhone].filter(Boolean).join(', ')],
    ['For / किसके लिए', [pass.ticketNo ? `Ticket ${pass.ticketDocNo ?? pass.ticketNo}` : null, machine].filter(Boolean).join(', ') || '-'],
    ['Repair needed / मरम्मत', pass.fault],
    ['Challan no. / चालान', pass.challan ?? '-'],
    ['Value, about / कीमत', pass.value == null ? '-' : `Rs ${pass.value.toLocaleString('en-IN')}`],
  ]
  const blanks = (title: string, lines: string[]) => (
    <div className="rounded border border-[#94a3b8] p-3">
      <p className="font-bold">{title}</p>
      {lines.map((l) => <p key={l} className="mt-4 border-b border-dotted border-[#64748b] pb-0.5 text-xs">{l}</p>)}
    </div>
  )
  return createPortal(
    <div className="rm-print-root fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 px-3 py-6" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={t('Printed gate pass', 'छपा गेट पास')} className="rm-paper w-full max-w-[794px] overflow-hidden rounded-md bg-white text-sm text-[#0f172a] shadow-2xl">
        <div className="space-y-4 p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#0f172a] pb-3">
            <div>
              <p className="text-xl font-extrabold">{company.name}</p>
              {company.address && <p>{company.address}</p>}
              {company.phone && <p>Phone: {company.phone}</p>}
              {company.gstin && <p className="font-semibold">GSTIN: {company.gstin}</p>}
            </div>
            <Qr text={passLink(pass.no)} />
          </div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">Returnable gate pass</h2>
              <p>वापस आने वाला सामान</p>
            </div>
            <p className="text-3xl font-extrabold">{passNo(pass)}</p>
          </div>
          <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 print:grid-cols-2">
            {facts.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-36 shrink-0 text-[#475569]">{k}</dt><dd className="min-w-0 break-words font-semibold">{v}</dd></div>)}
          </dl>
          <table className="w-full border-collapse">
            <thead><tr className="bg-[#f1f5f9]"><th className={cell}>No.</th><th className={cell}>Item / सामान</th><th className={cell}>Serial no.</th><th className={cell}>Qty / गिनती</th></tr></thead>
            <tbody>{pass.items.map((i) => <tr key={i.line}><td className={cell}>{i.line}</td><td className={cell}>{i.name}</td><td className={cell}>{i.serial ?? '-'}</td><td className={cell}>{i.qty}</td></tr>)}</tbody>
          </table>
          <p className="rounded border-2 border-[#047857] p-3 font-semibold text-[#065f46]">
            Approved in the app by {approval.by}, {when(approval.at)}. The gate must check the pass in the app, or scan the code, before the item leaves.
            <span className="block">गेट पर सामान जाने से पहले ऐप में पास देखें या कोड स्कैन करें।</span>
          </p>
          <div className="grid gap-4 sm:grid-cols-2 print:grid-cols-2">
            {blanks('Going out / बाहर जाते समय', ['Vehicle no.', 'Taken by', 'Date and time'])}
            {blanks('Coming back / वापस आते समय', ['Quantity back', 'Received by', 'Date and time'])}
          </div>
          {sign && (
            <div className="grid grid-cols-3 gap-6 pt-12 text-center text-xs">
              {['Approved by / मंज़ूरी', 'Maintenance / मेंटेनेंस', 'Gate / गेट'].map((s) => <p key={s} className="border-t border-[#0f172a] pt-1">{s}</p>)}
            </div>
          )}
          <p className="text-center text-xs">Good for one trip out only. For repair, not for sale. / सिर्फ़ एक बार बाहर जाने के लिए। मरम्मत के लिए, बिक्री के लिए नहीं।</p>
        </div>
        <div className="rm-print-actions flex flex-wrap items-center justify-between gap-3 border-t border-[#e2e8f0] bg-[#f8fafc] px-5 py-3 sm:px-7">
          <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} className="h-5 w-5" />{t('Add lines for signatures', 'हस्ताक्षर की जगह रखें')}</label>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-[#cbd5e1] bg-white px-4 font-semibold text-[#0f172a]">{t('Close', 'बंद करें')}</button>
            <button type="button" onClick={() => window.print()} className="min-h-11 rounded-xl bg-[#6d28d9] px-5 font-semibold text-white">{t('Print or save as PDF', 'प्रिंट करें या PDF बनाएँ')}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
