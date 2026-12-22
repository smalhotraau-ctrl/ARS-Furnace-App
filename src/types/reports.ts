import type { UserRole } from './auth'

export type ReportRecordType =
  | 'heats'
  | 'batch_plans'
  | 'dispatches'
  | 'costing'
  | 'spectro'
  | 'pit_quality'

export interface ReportColumn {
  key: string
  label: string
}

export interface ReportDataset {
  recordType: ReportRecordType
  title: string
  columns: ReportColumn[]
  rows: Record<string, string | number | null>[]
}

export const REPORT_TYPE_LABELS: Record<ReportRecordType, { en: string; hi: string }> = {
  heats: { en: 'Heats', hi: 'हीट' },
  batch_plans: { en: 'Batch Plans', hi: 'बैच योजना' },
  dispatches: { en: 'Dispatches', hi: 'डिस्पैच' },
  costing: { en: 'Costing', hi: 'कॉस्टिंग' },
  spectro: { en: 'Spectro Reports', hi: 'स्पेक्ट्रो रिपोर्ट' },
  pit_quality: { en: 'Pit Furnace Quality', hi: 'पिट फर्नेस गुणवत्ता' },
}

const REPORT_TYPES_BY_ROLE: Record<UserRole, ReportRecordType[]> = {
  supervisor: ['heats'],
  qa: ['spectro', 'pit_quality'],
  plant_head: ['heats', 'batch_plans', 'dispatches', 'costing', 'spectro', 'pit_quality'],
  admin_owner: ['heats', 'batch_plans', 'dispatches', 'costing', 'spectro', 'pit_quality'],
  // Raw Material roles never see Furnace reports.
  rm_gate: [],
  rm_office: [],
  rm_iqc: [],
  fg_dispatch: [],
  maintenance: [],
}

export function reportTypesForRole(role: UserRole): ReportRecordType[] {
  return REPORT_TYPES_BY_ROLE[role]
}

/** UI guard — RLS on each table is the authoritative enforcement layer. */
export function canRoleAccessRecordType(role: UserRole, type: ReportRecordType): boolean {
  return reportTypesForRole(role).includes(type)
}

export function defaultDateRange(): { from: string; to: string } {
  const to = new Date()
  const from = new Date()
  from.setDate(from.getDate() - 30)
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  }
}

export function dateInRange(isoOrDate: string, from: string, to: string): boolean {
  const day = isoOrDate.slice(0, 10)
  return day >= from && day <= to
}
