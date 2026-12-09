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
