export interface Bundle {
  id: string
  heat_id: string
  bundle_no: string
  pieces: number
  weight_kg: number
  packed_by: string
  packed_at: string
  _localId?: string
  _pending?: boolean
}

export interface BundleInsert {
  heat_id: string
  bundle_no: string
  pieces: number
  weight_kg: number
  packed_by: string
  packed_at: string
}

export interface DispatchLine {
  id: string
  dispatch_id: string
  heat_id: string
  kg_dispatched: number
  created_at: string
  _localId?: string
  _pending?: boolean
}

export interface DispatchLineInsert {
  dispatch_id: string
  heat_id: string
  kg_dispatched: number
}

export interface Dispatch {
  id: string
  party_name: string
  invoice_no: string
  dispatch_date: string
  kg_dispatched: number
  shortage_kg: number | null
  shortage_reported_date: string | null
  /** Our own number, e.g. ARS/DSP/26-27/0001 (migration 64). Null until it reaches the server. */
  doc_no?: string | null
  /** Big weighbridge at dispatch (migration 58). */
  vehicle_no?: string | null
  weighbridge_gross_kg?: number | null
  weighbridge_tare_kg?: number | null
  created_by: string
  created_at: string
  updated_by: string | null
  updated_at: string | null
  _localId?: string
  _pending?: boolean
}

/** Weighbridge net vs the kg booked from the heats (small-scale weights), as % of the booked kg. */
export function weighbridgeVariance(d: Pick<Dispatch, 'kg_dispatched' | 'weighbridge_gross_kg' | 'weighbridge_tare_kg'>):
  | { net: number; diffKg: number; pct: number }
  | null {
  if (d.weighbridge_gross_kg == null || d.weighbridge_tare_kg == null || !(Number(d.kg_dispatched) > 0)) return null
  const net = Number(d.weighbridge_gross_kg) - Number(d.weighbridge_tare_kg)
  const diffKg = net - Number(d.kg_dispatched)
  return { net, diffKg, pct: (diffKg / Number(d.kg_dispatched)) * 100 }
}

export interface DispatchInsert {
  party_name: string
  invoice_no: string
  dispatch_date: string
  shortage_kg: number | null
  shortage_reported_date: string | null
  created_by: string
}

// Client-side draft of a dispatch line before it has a real dispatch_id (assigned on save).
export interface DispatchLineDraft {
  heat_id: string
  heat_no: string
  kg_dispatched: number
  available_kg: number
}
