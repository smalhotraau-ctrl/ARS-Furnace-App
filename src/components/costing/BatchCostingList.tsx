import { useMemo, useState } from 'react'
import { HeatStarted } from '../heat/HeatStarted'
import type { Heat } from '../../types/heat'
import { costingStage, type CostingSheetRecord, type CostingStage, type CostingStandards } from '../../lib/costingSheetService'
import { DeskTd, DesktopTable } from '../ui/DesktopTable'
import { fmt, money } from './CostingInputs'
import { useLanguage } from '../../context/LanguageContext'

// Heats ready for costing (output entered or closed), with each sheet's status and key results.
// Completed sheets breaching the Owner's alert rules (output % off expected, fuel over target)
// are marked red — Owner reviews; nothing is blocked.
export function costingAlerts(sheet: CostingSheetRecord | undefined, s: CostingStandards): string[] {
  if (!sheet || sheet.status !== 'complete') return []
  const alerts: string[] = []
  if (sheet.output_variance_pct != null && Math.abs(sheet.output_variance_pct) > s.output_variance_alert_pct) {
    alerts.push(`Output ${sheet.output_variance_pct > 0 ? '+' : ''}${fmt(sheet.output_variance_pct)}% vs expected`)
  }
  const fuelTarget = sheet.targets?.fuel
  if (sheet.fuel_per_kg != null && fuelTarget != null && sheet.fuel_per_kg > fuelTarget) {
    alerts.push(`Fuel ₹${fmt(sheet.fuel_per_kg)}/kg over target ₹${fmt(fuelTarget)}`)
  }
  return alerts
}

export function BatchCostingList({
  heats,
  sheets,
  standards,
  ackRequired,
  onOpen,
}: {
  heats: Heat[]
  sheets: CostingSheetRecord[]
  standards: CostingStandards
  ackRequired: boolean
  onOpen: (heat: Heat) => void
}) {
  const { t } = useLanguage()
  const [filter, setFilter] = useState<'todo' | 'all'>('todo')
  const sheetByHeat = useMemo(() => new Map(sheets.map((s) => [s.heat_id, s])), [sheets])

  const ready = heats
    .filter((h) => h.status === 'Output Entered' || h.status === 'Closed')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const stageOf = (h: Heat) => costingStage(sheetByHeat.get(h.id), ackRequired)
  const needsWork = (h: Heat) => {
    const st = stageOf(h)
    return st === 'not_started' || st === 'draft' || st === 'waiting_owner' || sheetByHeat.get(h.id)?.premium_requested != null
  }
  const shown = filter === 'todo' ? ready.filter(needsWork) : ready

  const STAGE: Record<CostingStage, { en: string; hi: string; cls: string }> = {
    not_started: { en: 'Not started', hi: 'शुरू नहीं', cls: 'text-amber-300' },
    draft: { en: 'Draft', hi: 'ड्राफ्ट', cls: 'text-sky-300' },
    waiting_owner: { en: 'Waiting for Owner', hi: 'मालिक की प्रतीक्षा', cls: 'text-amber-300' },
    acknowledged: { en: 'Acknowledged', hi: 'स्वीकृत', cls: 'text-emerald-300' },
    complete: { en: 'Complete', hi: 'पूर्ण', cls: 'text-emerald-300' },
  }
  const statusText = (h: Heat) => {
    const st = STAGE[stageOf(h)]
    const req = sheetByHeat.get(h.id)?.premium_requested != null ? ` · ${t('Premium request', 'प्रीमियम अनुरोध')}` : ''
    return t(st.en, st.hi) + req
  }
  const statusClass = (h: Heat) => STAGE[stageOf(h)].cls

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{t('Batch costing sheets', 'बैच कॉस्टिंग शीट')}</h2>
          <p className="text-sm text-slate-400">
            {t('One sheet per heat, once output is entered. Open a heat to prepare its sheet.', 'आउटपुट दर्ज होने पर हर हीट की एक शीट। शीट बनाने के लिए हीट खोलें।')}
          </p>
        </div>
        <div className="flex gap-2">
          {(['todo', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${filter === f ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-500/40' : 'bg-slate-800 text-slate-300'}`}
            >
              {f === 'todo' ? t('To do', 'बाकी') : t('All', 'सभी')}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 && (
        <p className="rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3 text-sm text-slate-400">
          {filter === 'todo'
            ? t('Nothing to do — every heat with output has a completed, acknowledged sheet.', 'कुछ बाकी नहीं — आउटपुट वाली हर हीट की शीट पूर्ण व स्वीकृत है।')
            : t('No heats with output yet.', 'अभी आउटपुट वाली कोई हीट नहीं।')}
        </p>
      )}

      {shown.length > 0 && (
        <div className="space-y-3 lg:hidden">
          {shown.map((h) => {
            const s = sheetByHeat.get(h.id)
            const alerts = costingAlerts(s, standards)
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => onOpen(h)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 p-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-100">
                      {h.heat_no} · {h.grade_code}
                    </span>
                    <HeatStarted at={h.created_at} />
                  </span>
                  <span className={`text-sm font-semibold ${statusClass(h)}`}>{statusText(h)}</span>
                </div>
                <p className="text-sm text-slate-300">
                  {t('Final cost', 'अंतिम लागत')} {money(s?.final_cost_per_kg)} · {t('Savings', 'बचत')} {money(s?.savings_per_kg)}
                </p>
                {alerts.length > 0 && <p className="text-sm text-red-300">⚠ {alerts.join(' · ')}</p>}
              </button>
            )
          })}
        </div>
      )}

      {shown.length > 0 && (
        <DesktopTable
          columns={[
            t('Heat', 'हीट'),
            t('Started', 'शुरू'),
            t('Grade', 'ग्रेड'),
            t('Sheet', 'शीट'),
            t('Final cost ₹/kg', 'अंतिम लागत ₹/kg'),
            t('Savings ₹/kg', 'बचत ₹/kg'),
            t('Alerts', 'अलर्ट'),
            '',
          ]}
        >
          {shown.map((h) => {
            const s = sheetByHeat.get(h.id)
            const alerts = costingAlerts(s, standards)
            return (
              <tr key={h.id} className="hover:bg-slate-800/40">
                <DeskTd className="font-semibold text-slate-100">{h.heat_no}</DeskTd>
                <DeskTd>
                  <HeatStarted at={h.created_at} />
                </DeskTd>
                <DeskTd>{h.grade_code}</DeskTd>
                <DeskTd className={statusClass(h)}>{statusText(h)}</DeskTd>
                <DeskTd>{money(s?.final_cost_per_kg)}</DeskTd>
                <DeskTd className={s?.savings_per_kg != null ? (s.savings_per_kg >= 0 ? 'text-emerald-300' : 'text-red-300') : ''}>
                  {money(s?.savings_per_kg)}
                </DeskTd>
                <DeskTd className={alerts.length ? 'whitespace-normal text-red-300' : 'text-slate-400'}>{alerts.length ? `⚠ ${alerts.join(' · ')}` : '—'}</DeskTd>
                <DeskTd>
                  <button
                    type="button"
                    onClick={() => onOpen(h)}
                    className="min-h-9 rounded-lg bg-emerald-500 px-3 text-sm font-semibold text-on-accent"
                  >
                    {s ? t('Open', 'खोलें') : t('Prepare', 'तैयार करें')}
                  </button>
                </DeskTd>
              </tr>
            )
          })}
        </DesktopTable>
      )}
    </section>
  )
}
