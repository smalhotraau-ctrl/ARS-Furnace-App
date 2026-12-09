import { supabase } from '../../lib/supabaseClient'

// Raw Material lists (database schema "material", migration 39).
// This file reads only material.* tables — never furnace.* (no data link between the apps).
const material = () => supabase.schema('material')

export interface BillingType {
  code: string
  name: string
  nameHi: string
  sortOrder: number
}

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
}

export interface Party {
  id: string
  name: string
  active: boolean
}

export async function fetchBillingTypes(): Promise<BillingType[]> {
  const { data, error } = await material()
    .from('billing_types')
    .select('code, name, name_hi, sort_order')
    .order('sort_order')
  if (error) throw error
  return (data ?? []).map((r) => ({
    code: String(r.code),
    name: String(r.name),
    nameHi: String(r.name_hi),
    sortOrder: Number(r.sort_order),
  }))
}

export async function fetchMaterialTypes(): Promise<MaterialType[]> {
  const { data, error } = await material()
    .from('material_types')
    .select('id, code, name, billing_type_code, category, counts_as_usable, sort_order, active')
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
  }))
}

export async function fetchParties(): Promise<Party[]> {
  const { data, error } = await material().from('parties').select('id, name, active').order('name')
  if (error) throw error
  return (data ?? []).map((r) => ({ id: String(r.id), name: String(r.name), active: Boolean(r.active) }))
}

// ---------------------------------------------------------------------------
// List changes (migration 40): Plant Head proposes, Owner approves. Owner's own changes are
// applied at once. All changes go through database functions, never direct table writes.
// ---------------------------------------------------------------------------

export type ListTarget = 'party' | 'material_type'
export type ListAction = 'add' | 'switch_off' | 'switch_on' | 'set_usable'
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
    target: r.target === 'party' ? 'party' : 'material_type',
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
