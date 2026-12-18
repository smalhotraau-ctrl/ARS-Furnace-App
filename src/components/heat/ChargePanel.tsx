import { useMemo, useState } from 'react'
import type { ChargeLine } from '../../types/heat'
import { pickableMaterials, type BatchPlan, type MaterialOption } from '../../types/batchPlan'
import { NumberPadSheet } from './NumberPadSheet'
import { useLanguage } from '../../context/LanguageContext'

const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

interface ChargePanelProps {
  lines: ChargeLine[]
  plan: BatchPlan | null
  materials: MaterialOption[]
  usage: Map<string, number> // how often each material has been charged, for most-used-first
  canAdd: boolean // Supervisor on a running heat
  canCorrect: boolean // Supervisor on a running heat, or Plant Head / Owner
  meltingStarted: boolean // charges after melting starts are mid-heat additions
  onAdd: (
    materialCode: string,
    netKg: number,
    midHeat: boolean,
    details: { bin_bay: string | null; gross_kg: number | null; tare_kg: number | null },
  ) => Promise<void>
  onUpdate: (line: ChargeLine, patch: { material_code: string; net_kg: number }) => Promise<void>
  onDelete: (line: ChargeLine) => Promise<void>
}

type Sheet =
  | { mode: 'add'; material: string }
  | { mode: 'edit'; line: ChargeLine; material: string }
  | null

export function ChargePanel({ lines, plan, materials, usage, canAdd, canCorrect, meltingStarted, onAdd, onUpdate, onDelete }: ChargePanelProps) {
  const { t } = useLanguage()
  const [sheet, setSheet] = useState<Sheet>(null)
  const [entry, setEntry] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  // Optional detail some loads are weighed with (bin/bay, gross & tare). Gross − tare fills net.
  const [details, setDetails] = useState({ open: false, binBay: '', gross: '', tare: '' })
  const grossVal = details.gross.trim() === '' ? null : Number(details.gross)
  const tareVal = details.tare.trim() === '' ? null : Number(details.tare)

  function setWeights(next: { gross: string; tare: string }) {
    setDetails((d) => ({ ...d, ...next }))
    const g = next.gross.trim() === '' ? null : Number(next.gross)
    const tr = next.tare.trim() === '' ? null : Number(next.tare)
    if (g != null && tr != null && Number.isFinite(g) && Number.isFinite(tr) && g > tr) setEntry(String(Math.round((g - tr) * 1000) / 1000))
  }

  const nameOf = (code: string) => materials.find((m) => m.code === code)?.name ?? code
  const chargedBy = useMemo(() => {
    const map = new Map<string, number>()
    for (const l of lines) map.set(l.material_code, (map.get(l.material_code) ?? 0) + Number(l.net_kg))
    return map
  }, [lines])
  const planCodes = new Set(plan?.planned_lines.map((p) => p.material_code) ?? [])
  const tiles = pickableMaterials(materials)
    .filter((m) => !planCodes.has(m.code))
    .sort((a, b) => (usage.get(b.code) ?? 0) - (usage.get(a.code) ?? 0) || a.name.localeCompare(b.name))
  const log = [...lines].sort((a, b) => b.added_at.localeCompare(a.added_at))

  function openAdd(material: string) {
    if (!canAdd) return
    setEntry('')
    setDetails({ open: false, binBay: '', gross: '', tare: '' })
    setSheet({ mode: 'add', material })
  }

  function openEdit(line: ChargeLine) {
    setEntry(String(line.net_kg))
    setSheet({ mode: 'edit', line, material: line.material_code })
  }

  async function save() {
    if (!sheet) return
    const value = Number(entry)
    if (!(value > 0)) return
    setSaving(true)
    try {
      if (sheet.mode === 'add')
        await onAdd(sheet.material, value, meltingStarted, {
          bin_bay: details.binBay.trim() || null,
          gross_kg: grossVal != null && Number.isFinite(grossVal) ? grossVal : null,
          tare_kg: tareVal != null && Number.isFinite(tareVal) ? tareVal : null,
        })
      else await onUpdate(sheet.line, { material_code: sheet.material, net_kg: value })
      setSheet(null)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      {plan && (
        <section className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
            {t('From batch plan', 'बैच योजना से')}
            {canAdd && <span className="font-semibold normal-case tracking-normal"> · {t('tap to add', 'जोड़ने के लिए दबाएँ')}</span>}
          </h3>
          {plan.planned_lines.map((p) => {
            const charged = chargedBy.get(p.material_code) ?? 0
            const ratio = p.planned_kg > 0 ? charged / p.planned_kg : 0
            const within = charged > 0 && ratio >= 0.95 && ratio <= 1.05
            const tone = charged === 0 ? 'slate' : within ? 'emerald' : ratio > 1.05 ? 'red' : 'amber'
            const bar = { slate: 'bg-slate-500', emerald: 'bg-emerald-500', red: 'bg-red-500', amber: 'bg-amber-400' }[tone]
            const text = { slate: 'text-slate-400', emerald: 'text-emerald-300', red: 'text-red-300', amber: 'text-amber-300' }[tone]
            const note =
              charged === 0
                ? t('Not charged yet', 'अभी चार्ज नहीं')
                : within
                  ? `✓ ${t('Within ±5% of plan', 'योजना के ±5% में')}`
                  : ratio > 1.05
                    ? `${kg(charged - p.planned_kg)} kg ${t('over plan', 'योजना से अधिक')}`
                    : `${kg(p.planned_kg - charged)} kg ${t('still to charge', 'अभी चार्ज बाकी')}`
            return (
              <button
                key={p.material_code}
                type="button"
                disabled={!canAdd}
                onClick={() => openAdd(p.material_code)}
                className="w-full space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-3 text-left disabled:cursor-default"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-bold text-slate-100">{nameOf(p.material_code)}</span>
                  <span className="text-sm tabular-nums text-slate-400">
                    {kg(charged)} / {kg(p.planned_kg)} kg
                  </span>
                </span>
                <span className="block h-2 overflow-hidden rounded-full bg-slate-700">
                  <span className={`block h-full rounded-full ${bar}`} style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }} />
                </span>
                <span className={`block text-xs font-bold ${text}`}>{note}</span>
              </button>
            )
          })}
        </section>
      )}

      {canAdd && (
        <section className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
            {plan ? t('Other materials', 'अन्य सामग्री') : t('Materials · tap to add', 'सामग्री · जोड़ने के लिए दबाएँ')}
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {tiles.map((m) => {
              const charged = chargedBy.get(m.code) ?? 0
              return (
                <button
                  key={m.code}
                  type="button"
                  onClick={() => openAdd(m.code)}
                  className="flex min-h-16 flex-col justify-center rounded-2xl border border-slate-700 bg-slate-900/60 px-3 py-2 text-left"
                >
                  <span className="font-bold text-slate-100">{m.name}</span>
                  <span className={`text-xs ${charged > 0 && plan ? 'text-amber-300' : 'text-slate-400'}`}>
                    {charged > 0
                      ? `${kg(charged)} kg${plan ? ` · ${t('not in plan', 'योजना में नहीं')}` : ''}`
                      : t('Tap to add', 'जोड़ने के लिए दबाएँ')}
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
          {t('Charged so far', 'अब तक चार्ज')} ({lines.length})
        </h3>
        {log.length === 0 && <p className="text-sm text-slate-400">{t('Nothing charged yet.', 'अभी कुछ चार्ज नहीं।')}</p>}
        {canCorrect && log.length > 0 && (
          <p className="text-xs text-slate-400">{t('Tap a line to correct or remove it.', 'सुधारने या हटाने के लिए लाइन दबाएँ।')}</p>
        )}
        {log.map((l) => (
          <button
            key={l.id}
            type="button"
            disabled={!canCorrect}
            onClick={() => openEdit(l)}
            className="flex w-full items-center justify-between gap-2 rounded-xl bg-slate-800/60 px-3 py-2 text-left disabled:cursor-default"
          >
            <span className="min-w-0">
              <span className="block font-bold text-slate-100">{nameOf(l.material_code)}</span>
              <span className="block text-xs text-slate-400">
                {new Date(l.added_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                {l.is_mid_heat_addition ? ` · ${t('mid-heat addition', 'मध्य-हीट')}` : ''}
                {l.updated_at ? ` · ${t('corrected', 'सुधारा गया')}` : ''}
                {l._pending ? ` · ${t('uploading', 'अपलोड हो रहा')}` : ''}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-lg font-extrabold tabular-nums text-slate-100">{kg(Number(l.net_kg))} kg</span>
              {canCorrect && <span className="text-sm font-bold text-sky-300">{t('Edit', 'बदलें')}</span>}
            </span>
          </button>
        ))}
        {lines.length > 0 && (
          <p className="text-right text-sm font-bold text-slate-300">
            {t('Total charged', 'कुल चार्ज')}: <span className="tabular-nums">{kg(lines.reduce((a, l) => a + Number(l.net_kg), 0))} kg</span>
          </p>
        )}
      </section>

      {sheet && (
        <NumberPadSheet
          title={sheet.mode === 'add' ? nameOf(sheet.material) : t('Correct charge line', 'चार्ज लाइन सुधारें')}
          subtitle={sheet.mode === 'add' ? t('Type the net kg from the scale', 'तराज़ू का नेट किलो लिखें') : undefined}
          unit="kg"
          value={entry}
          onChange={setEntry}
          onClose={() => setSheet(null)}
          onSave={() => void save()}
          saving={saving}
          saveLabel={
            sheet.mode === 'add'
              ? `${t('Add', 'जोड़ें')} ${entry ? kg(Number(entry)) : '0'} kg`
              : t('Save correction', 'सुधार सेव करें')
          }
        >
          {sheet.mode === 'add' && (
            <div className="rounded-xl border border-slate-700">
              <button
                type="button"
                onClick={() => setDetails((d) => ({ ...d, open: !d.open }))}
                className="min-h-11 w-full px-3 text-left text-sm font-semibold text-slate-300"
              >
                {details.open ? '▾' : '▸'} {t('More details (optional): bin/bay, gross & tare', 'और विवरण (वैकल्पिक): बिन/बे, ग्रॉस व टेयर')}
              </button>
              {details.open && (
                <div className="grid grid-cols-3 gap-2 px-3 pb-3">
                  {(
                    [
                      ['binBay', t('Bin / bay', 'बिन / बे'), 'text'],
                      ['gross', t('Gross kg', 'ग्रॉस किलो'), 'decimal'],
                      ['tare', t('Tare kg', 'टेयर किलो'), 'decimal'],
                    ] as const
                  ).map(([field, label, mode]) => (
                    <label key={field} className="space-y-1 text-xs font-semibold text-slate-400">
                      <span>{label}</span>
                      <input
                        inputMode={mode === 'text' ? 'text' : 'decimal'}
                        value={details[field]}
                        onChange={(e) => {
                          const v = mode === 'text' ? e.target.value : e.target.value.replace(/[^\d.]/g, '')
                          if (field === 'binBay') setDetails((d) => ({ ...d, binBay: v }))
                          else setWeights({ gross: field === 'gross' ? v : details.gross, tare: field === 'tare' ? v : details.tare })
                        }}
                        className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-800 px-2 text-base text-slate-100"
                      />
                    </label>
                  ))}
                  {grossVal != null && tareVal != null && (
                    <p className="col-span-3 text-xs text-slate-400">{t('Net = gross − tare, filled in below.', 'नेट = ग्रॉस − टेयर, नीचे भरा गया।')}</p>
                  )}
                </div>
              )}
            </div>
          )}
          {sheet.mode === 'add' && meltingStarted && (
            <p className="rounded-xl bg-amber-950/40 px-3 py-2 text-sm font-semibold text-amber-200">
              {t('Melting has started, so this is saved as a mid-heat addition.', 'पिघलना शुरू हो चुका है, इसलिए यह मध्य-हीट जोड़ के रूप में सेव होगा।')}
            </p>
          )}
          {sheet.mode === 'edit' && (
            <button
              type="button"
              onClick={() => {
                if (confirmDelete !== sheet.line.id) return setConfirmDelete(sheet.line.id)
                setConfirmDelete(null)
                const line = sheet.line
                setSheet(null)
                void onDelete(line)
              }}
              className={`min-h-11 w-full rounded-xl text-sm font-bold ${
                confirmDelete === sheet.line.id ? 'bg-red-600 text-white' : 'border border-red-500/60 text-red-300'
              }`}
            >
              {confirmDelete === sheet.line.id
                ? t('Tap again to remove this line', 'यह लाइन हटाने के लिए फिर दबाएँ')
                : t('Remove this line', 'यह लाइन हटाएँ')}
            </button>
          )}
          {sheet.mode === 'edit' && (
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-slate-300">{t('Material', 'सामग्री')}</span>
              <select
                value={sheet.material}
                onChange={(e) => setSheet({ ...sheet, material: e.target.value })}
                className="min-h-12 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 text-base text-slate-100"
              >
                {!pickableMaterials(materials).some((m) => m.code === sheet.line.material_code) && (
                  <option value={sheet.line.material_code}>{nameOf(sheet.line.material_code)}</option>
                )}
                {pickableMaterials(materials).map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </NumberPadSheet>
      )}
    </div>
  )
}
