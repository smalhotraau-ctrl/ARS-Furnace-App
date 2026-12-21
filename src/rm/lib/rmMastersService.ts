import { supabase } from '../../lib/supabaseClient'

// Raw Material lists (database schema "material", migration 40).
// This file reads only material.* tables — never furnace.* (no data link between the apps).
const material = () => supabase.schema('material')

export interface BillingType {
  id: string
  code: string
  name: string
  nameHi: string
  sortOrder: number
  /** 'pending' = added at the gate, waiting for Plant Head (usable meanwhile). */
  approval: 'approved' | 'pending'
  active: boolean
  clubbedInto: string | null
  createdBy: string | null
}

/** The three billed items every bill can use; they cannot be clubbed away. */
export const BUILT_IN_BILLING = new Set(['AL_SCRAP', 'AL_INGOT', 'CONSUMABLES'])

export type MaterialCategory = 'furnace' | 'by_product'

export interface MaterialType {
  id: string
  code: string
  name: string
  billingTypeCode: string | null
  category: MaterialCategory
  countsAsUsable: boolean
  sortOrder: number
  active: boolean
  /** 'pending' = added by IQC while sorting, waiting for Plant Head (usable meanwhile). */
  approval: 'approved' | 'pending'
  /** Set when Plant Head clubbed this type into another: its kg count under that one. */
  clubbedInto: string | null
  createdBy: string | null
  /** Engine blocks and bike kits: weighed whole, counted by block type (migration 56). */
  ironSleeves: boolean
}

/** How the Raw Material screens group materials. */
export type MaterialGroup = 'aluminium' | 'consumable' | 'not_aluminium'

export function materialGroupOf(m: Pick<MaterialType, 'billingTypeCode' | 'category'>): MaterialGroup {
  if (m.category === 'by_product') return 'not_aluminium'
  if (m.billingTypeCode === 'CONSUMABLES') return 'consumable'
  return 'aluminium'
}

export const MATERIAL_GROUP_LABELS: Record<MaterialGroup, { en: string; hi: string }> = {
  aluminium: { en: 'Aluminium', hi: 'एल्युमिनियम' },
  consumable: { en: 'Consumables', hi: 'उपभोग्य सामग्री' },
  not_aluminium: { en: 'Not aluminium', hi: 'एल्युमिनियम नहीं' },
}

export interface Party {
  id: string
  name: string
  /** GST number: what makes a party unique (migration 45). Older rows may have none. */
  gstin: string | null
  active: boolean
}

/** Indian GSTIN: 15 characters, e.g. 07ABCDE1234F1Z5. Same rule as the database. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

export function cleanGstin(v: string): string {
  return v.replace(/\s/g, '').toUpperCase()
}

export function partyLabel(p: Pick<Party, 'name' | 'gstin'>): string {
  return p.gstin ? `${p.name} · ${p.gstin}` : p.name
}

export async function fetchBillingTypes(): Promise<BillingType[]> {
  const { data, error } = await material()
    .from('billing_types')
    .select('id, code, name, name_hi, sort_order, approval, active, clubbed_into, created_by')
    .order('sort_order')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    nameHi: String(r.name_hi),
    sortOrder: Number(r.sort_order),
    approval: r.approval === 'pending' ? 'pending' : 'approved',
    active: r.active !== false,
    clubbedInto: r.clubbed_into == null ? null : String(r.clubbed_into),
    createdBy: r.created_by == null ? null : String(r.created_by),
  }))
}

export async function fetchMaterialTypes(): Promise<MaterialType[]> {
  const { data, error } = await material()
    .from('material_types')
    .select('id, code, name, billing_type_code, category, counts_as_usable, sort_order, active, approval, clubbed_into, created_by, iron_sleeves')
    .order('sort_order')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    billingTypeCode: r.billing_type_code == null ? null : String(r.billing_type_code),
    category: r.category === 'by_product' ? 'by_product' : 'furnace',
    countsAsUsable: Boolean(r.counts_as_usable),
    sortOrder: Number(r.sort_order),
    active: Boolean(r.active),
    approval: r.approval === 'pending' ? 'pending' : 'approved',
    clubbedInto: r.clubbed_into == null ? null : String(r.clubbed_into),
    createdBy: r.created_by == null ? null : String(r.created_by),
    ironSleeves: r.iron_sleeves === true,
  }))
}

export async function fetchParties(): Promise<Party[]> {
  const { data, error } = await material().from('parties').select('id, name, gstin, active').order('name')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    gstin: r.gstin == null ? null : String(r.gstin),
    active: Boolean(r.active),
  }))
}

// ---------------------------------------------------------------------------
// List changes (migration 41): Plant Head proposes, Owner approves. Owner's own changes are
// applied at once. All changes go through database functions, never direct table writes.
// ---------------------------------------------------------------------------

export type ListTarget = 'party' | 'material_type' | 'billing_type'
export type ListAction = 'add' | 'switch_off' | 'switch_on' | 'set_usable' | 'club'
export type ListChangeStatus = 'pending' | 'approved' | 'rejected'

export interface ListChangeRequest {
  id: string
  target: ListTarget
  action: ListAction
  targetId: string | null
  payload: {
    name?: string
    billing_type_code?: string | null
    category?: MaterialCategory
    counts_as_usable?: boolean
    /** For 'club' of a material type: the material it is counted under from now on. */
    into_id?: string
    /** For 'club' of a billed item: the billed item it is shown as from now on. */
    into_code?: string
    /** For adding a party: its GST number. */
    gstin?: string
  }
  reason: string | null
  requestedBy: string
  requestedAt: string
  status: ListChangeStatus
  decidedAt: string | null
  decisionNote: string | null
}

export async function fetchListChangeRequests(): Promise<ListChangeRequest[]> {
  const { data, error } = await material()
    .from('list_change_requests')
    .select('*')
    .order('requested_at', { ascending: false })
    .limit(200)
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: String(r.id),
    target: r.target === 'party' ? 'party' : r.target === 'billing_type' ? 'billing_type' : 'material_type',
    action: r.action as ListAction,
    targetId: r.target_id == null ? null : String(r.target_id),
    payload: (r.payload ?? {}) as ListChangeRequest['payload'],
    reason: r.reason == null ? null : String(r.reason),
    requestedBy: String(r.requested_by),
    requestedAt: String(r.requested_at),
    status: r.status as ListChangeStatus,
    decidedAt: r.decided_at == null ? null : String(r.decided_at),
    decisionNote: r.decision_note == null ? null : String(r.decision_note),
  }))
}

export interface ProposeListChange {
  target: ListTarget
  action: ListAction
  targetId?: string | null
  payload?: ListChangeRequest['payload']
  reason?: string | null
}

export async function proposeListChange(change: ProposeListChange): Promise<void> {
  const { error } = await material().rpc('propose_list_change', {
    p_target: change.target,
    p_action: change.action,
    p_target_id: change.targetId ?? null,
    p_payload: change.payload ?? {},
    p_reason: change.reason ?? null,
  })
  if (error) throw error
}

export async function decideListChange(requestId: string, approve: boolean, note: string | null): Promise<void> {
  const { error } = await material().rpc('decide_list_change', {
    p_request_id: requestId,
    p_approve: approve,
    p_note: note,
  })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Material types added during IQC (migration 44)
// ---------------------------------------------------------------------------

/** IQC adds a type while sorting. From IQC it waits for Plant Head; office adds are approved. */
export async function addMaterialTypeFromIqc(name: string, group: 'aluminium' | 'not_aluminium'): Promise<string> {
  const { data, error } = await material().rpc('add_material_type_from_iqc', { p_name: name, p_group: group })
  if (error) throw error
  return String(data)
}

export async function approveMaterialType(id: string): Promise<void> {
  const { error } = await material().rpc('approve_material_type', { p_id: id })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Billed items added at the gate (migration 44)
// ---------------------------------------------------------------------------

export type NewBilledKind = 'sortable' | 'consumable'

/** Returns the new billed item's code (sortable) or the new consumable's material id. */
export async function addBilledItem(name: string, kind: NewBilledKind): Promise<string> {
  const { data, error } = await material().rpc('add_billed_item', { p_name: name, p_kind: kind })
  if (error) throw error
  return String(data)
}

export async function approveBillingType(code: string): Promise<void> {
  const { error } = await material().rpc('approve_billing_type', { p_code: code })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Parties added at the gate (migration 45)
// ---------------------------------------------------------------------------

export interface AddPartyResult {
  id: string
  name: string
  /** True when a party with this GST number was already in the list (nothing new created). */
  existed: boolean
  active: boolean
}

export async function addParty(name: string, gstin: string): Promise<AddPartyResult> {
  const { data, error } = await material().rpc('add_party', { p_name: name, p_gstin: cleanGstin(gstin) })
  if (error) throw error
  const r = (data ?? {}) as Record<string, unknown>
  return { id: String(r.id), name: String(r.name), existed: r.existed === true, active: r.active !== false }
}

// ---------------------------------------------------------------------------
// Documents that come with a bill (migration 51)
// ---------------------------------------------------------------------------

export interface BillDocument {
  code: string
  name: string
  nameHi: string
  sortOrder: number
  active: boolean
}

export async function fetchBillDocuments(): Promise<BillDocument[]> {
  const { data, error } = await material().from('bill_documents').select('code, name, name_hi, sort_order, active').order('sort_order')
  if (error) throw error
  return (data ?? []).map((r) => ({
    code: String(r.code),
    name: String(r.name),
    nameHi: String(r.name_hi),
    sortOrder: Number(r.sort_order),
    active: r.active !== false,
  }))
}
