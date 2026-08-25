import { fetchBatchPlansForHeat, fetchChargeLines, fetchHeats } from './heatService'
import { fetchAllHeatCostings } from './costingService'
import { fetchDispatches } from './dispatchService'
import { fetchPitHeats } from './pitFurnaceService'
import { fetchSpectroReports } from './spectroService'
import type { UserRole } from '../types/auth'
import type { Heat } from '../types/heat'
import {
  canRoleAccessRecordType,
  dateInRange,
  type ReportDataset,
  type ReportRecordType,
} from '../types/reports'

function fmtNum(n: number, digits = 1): string {
  return n.toFixed(digits)
}

function spectroElementPct(
  composition: { element: string; actual_pct: number }[],
  element: string,
): string {
  const entry = composition.find((c) => c.element === element)
  return entry != null ? entry.actual_pct.toFixed(3) : ''
}

function pitElementPct(
  composition: { element: string; pct: number | null }[],
  element: string,
): string {
  const entry = composition.find((c) => c.element === element)
  return entry?.pct != null ? entry.pct.toFixed(3) : ''
}

function supervisorScopeHeatIds(
  heats: Heat[],
  chargeLines: { heat_id: string; created_by: string }[],
  userId: string,
): Set<string> {
  const ids = new Set<string>()
  for (const heat of heats) {
    if (heat.created_by === userId) ids.add(heat.id)
  }
  for (const line of chargeLines) {
    if (line.created_by === userId) ids.add(line.heat_id)
  }
  return ids
}

function heatNoById(heats: Heat[]): Map<string, string> {
  return new Map(heats.map((h) => [h.id, h.heat_no]))
}

export async function fetchReportDataset(
  recordType: ReportRecordType,
  role: UserRole,
  userId: string,
  dateFrom: string,
  dateTo: string,
): Promise<ReportDataset> {
  if (!canRoleAccessRecordType(role, recordType)) {
    return { recordType, title: '', columns: [], rows: [] }
  }

  const inRange = (iso: string) => dateInRange(iso, dateFrom, dateTo)

  if (recordType === 'heats') {
    const [heats, chargeLines] = await Promise.all([fetchHeats(), fetchChargeLines()])
    const heatLookup = new Map(heats.map((h) => [h.id, h]))

    if (role === 'supervisor') {
      const scopedIds = supervisorScopeHeatIds(heats, chargeLines, userId)
      const scopedLines = chargeLines.filter(
        (l) => scopedIds.has(l.heat_id) && inRange(l.added_at),
      )
      return {
        recordType,
        title: 'Heats & Charge Lines',
        columns: [
          { key: 'heat_no', label: 'Heat No.' },
          { key: 'furnace_code', label: 'Furnace' },
          { key: 'grade_code', label: 'Grade' },
          { key: 'material_code', label: 'Material' },
          { key: 'net_kg', label: 'Net (kg)' },
          { key: 'added_at', label: 'Added At' },
        ],
        rows: scopedLines.map((line) => {
          const heat = heatLookup.get(line.heat_id)
          return {
            heat_no: heat?.heat_no ?? line.heat_id,
            furnace_code: heat?.furnace_code ?? '',
            grade_code: heat?.grade_code ?? '',
            material_code: line.material_code,
            net_kg: fmtNum(line.net_kg, 1),
            added_at: line.added_at.slice(0, 16).replace('T', ' '),
          }
        }),
      }
    }

    const scopedHeats = heats.filter((h) => inRange(h.created_at))
    return {
      recordType,
      title: 'Heats',
      columns: [
        { key: 'heat_no', label: 'Heat No.' },
        { key: 'furnace_code', label: 'Furnace' },
        { key: 'grade_code', label: 'Grade' },
        { key: 'status', label: 'Status' },
        { key: 'customer', label: 'Customer' },
        { key: 'created_at', label: 'Created At' },
      ],
      rows: scopedHeats.map((h) => ({
        heat_no: h.heat_no,
        furnace_code: h.furnace_code,
        grade_code: h.grade_code,
        status: h.status,
        customer: h.customer,
        created_at: h.created_at.slice(0, 16).replace('T', ' '),
      })),
    }
  }

  if (recordType === 'batch_plans') {
    const plans = await fetchBatchPlansForHeat()
    const scoped = plans.filter((p) => inRange(p.plan_date))
    return {
      recordType,
      title: 'Batch Plans',
      columns: [
        { key: 'grade_code', label: 'Grade' },
        { key: 'plan_date', label: 'Plan Date' },
        { key: 'furnace_code', label: 'Furnace' },
        { key: 'status', label: 'Status' },
        { key: 'owner_reviewed', label: 'Owner Reviewed' },
        { key: 'planned_kg', label: 'Planned (kg)' },
      ],
      rows: scoped.map((p) => ({
        grade_code: p.grade_code,
        plan_date: p.plan_date,
        furnace_code: p.furnace_code ?? '',
        status: p.status,
        owner_reviewed: p.owner_reviewed ? 'Yes' : 'No',
        planned_kg: fmtNum(
          p.planned_lines.reduce((s, l) => s + l.planned_kg, 0),
          0,
        ),
      })),
    }
  }

  if (recordType === 'dispatches') {
    const dispatches = await fetchDispatches()
    const scoped = dispatches.filter((d) => inRange(d.dispatch_date))
    return {
      recordType,
      title: 'Dispatches',
      columns: [
        { key: 'party_name', label: 'Party' },
        { key: 'invoice_no', label: 'Invoice' },
        { key: 'dispatch_date', label: 'Dispatch Date' },
        { key: 'kg_dispatched', label: 'Kg Dispatched' },
        { key: 'shortage_kg', label: 'Shortage (kg)' },
        { key: 'created_at', label: 'Recorded At' },
      ],
      rows: scoped.map((d) => ({
        party_name: d.party_name,
        invoice_no: d.invoice_no,
        dispatch_date: d.dispatch_date,
        kg_dispatched: fmtNum(d.kg_dispatched, 1),
        shortage_kg: d.shortage_kg != null ? fmtNum(d.shortage_kg, 1) : '',
        created_at: d.created_at.slice(0, 16).replace('T', ' '),
      })),
    }
  }

  if (recordType === 'costing') {
    const [costings, heats] = await Promise.all([fetchAllHeatCostings(), fetchHeats()])
    const heatNos = heatNoById(heats)
    const scoped = costings.filter((c) => inRange(c.created_at))
    return {
      recordType,
      title: 'Heat Costing',
      columns: [
        { key: 'heat_no', label: 'Heat No.' },
        { key: 'material_cost_final', label: 'Material Cost' },
        { key: 'fuel_cost', label: 'Fuel Cost' },
        { key: 'manpower_cost', label: 'Manpower' },
        { key: 'consumables_cost', label: 'Consumables' },
        { key: 'cost_per_kg', label: 'Cost/kg' },
        { key: 'savings', label: 'Savings' },
        { key: 'created_at', label: 'Created At' },
      ],
      rows: scoped.map((c) => ({
        heat_no: heatNos.get(c.heat_id) ?? c.heat_id,
        material_cost_final: fmtNum(c.material_cost_final, 2),
        fuel_cost: fmtNum(c.fuel_cost, 2),
        manpower_cost: fmtNum(c.manpower_cost, 2),
        consumables_cost: fmtNum(c.consumables_cost, 2),
        cost_per_kg: fmtNum(c.cost_per_kg, 2),
        savings: fmtNum(c.savings, 2),
        created_at: c.created_at.slice(0, 16).replace('T', ' '),
      })),
    }
  }

  if (recordType === 'spectro') {
    const [reports, heats] = await Promise.all([fetchSpectroReports(), fetchHeats()])
    const heatNos = heatNoById(heats)
    const scoped = reports.filter((r) => inRange(r.sample_time))
    return {
      recordType,
      title: 'Spectro Reports',
      columns: [
        { key: 'heat_no', label: 'Heat No.' },
        { key: 'report_type', label: 'Type' },
        { key: 'sample_time', label: 'Sample Time' },
        { key: 'Si', label: 'Si %' },
        { key: 'Fe', label: 'Fe %' },
        { key: 'Cu', label: 'Cu %' },
        { key: 'Mn', label: 'Mn %' },
        { key: 'Mg', label: 'Mg %' },
      ],
      rows: scoped.map((r) => ({
        heat_no: heatNos.get(r.heat_id) ?? r.heat_id,
        report_type: r.report_type,
        sample_time: r.sample_time.slice(0, 16).replace('T', ' '),
        Si: spectroElementPct(r.composition, 'Si'),
        Fe: spectroElementPct(r.composition, 'Fe'),
        Cu: spectroElementPct(r.composition, 'Cu'),
        Mn: spectroElementPct(r.composition, 'Mn'),
        Mg: spectroElementPct(r.composition, 'Mg'),
      })),
    }
  }

  // pit_quality
  const pitHeats = await fetchPitHeats()
  const scoped = pitHeats.filter(
    (p) => p.quality_recorded_at && inRange(p.quality_recorded_at),
  )
  return {
    recordType,
    title: 'Pit Furnace Quality',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'heat_no', label: 'Heat No.' },
      { key: 'quality_recorded_at', label: 'Quality Recorded' },
      { key: 'Si', label: 'Si %' },
      { key: 'Fe', label: 'Fe %' },
      { key: 'Cu', label: 'Cu %' },
      { key: 'Mn', label: 'Mn %' },
      { key: 'Mg', label: 'Mg %' },
      { key: 'Zn', label: 'Zn %' },
    ],
    rows: scoped.map((p) => ({
      date: p.date,
      heat_no: p.heat_no,
      quality_recorded_at: p.quality_recorded_at!.slice(0, 16).replace('T', ' '),
      Si: pitElementPct(p.composition, 'Si'),
      Fe: pitElementPct(p.composition, 'Fe'),
      Cu: pitElementPct(p.composition, 'Cu'),
      Mn: pitElementPct(p.composition, 'Mn'),
      Mg: pitElementPct(p.composition, 'Mg'),
      Zn: pitElementPct(p.composition, 'Zn'),
    })),
  }
}
