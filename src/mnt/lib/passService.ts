import { supabase } from '../../lib/supabaseClient'
import { callIdempotent } from '../../lib/offlineQueueSync'
import { savePendingPhoto, syncPendingPhotos } from '../../rm/lib/rmPhotoStore'
import type { AppUser } from '../../types/auth'
import { call, save } from './mntService'
import { setCachedPasses } from './mntStore'
import type { Company, GatePass, PassCreatePayload, PassData, PassStepPayload, Warranty, WarrantyPayload } from './passTypes'

// Gate passes and warranties. What the floor records (a new pass, stopped, came back, the check, a
// warranty) is kept on the phone first, like every other save. Three steps need the server's answer
// at that moment, so they work only online: approve / reject, cancel, and letting an item out. The
// gate must never let goods out on an old approval stored in the phone.

export async function fetchPasses(userId: string): Promise<PassData> {
  const data = await call<PassData>('maintenance_pass_load')
  setCachedPasses(userId, data)
  return data
}

export async function keepPhoto(blob: Blob): Promise<string> {
  const path = `mnt/${crypto.randomUUID()}.jpg`
  await savePendingPhoto(path, blob)
  return path
}

export async function createPass(user: AppUser, pass: Omit<PassCreatePayload, 'idempotency_key' | 'photo' | 'at'>, photo: Blob) {
  save(user, {
    kind: 'pass',
    payload: { ...pass, photo: await keepPhoto(photo), idempotency_key: crypto.randomUUID(), at: new Date().toISOString() } as PassCreatePayload,
  })
}

type StepDetails = Omit<PassStepPayload, 'idempotency_key' | 'pass_key' | 'kind' | 'at' | 'photo' | 'bill_photo'>

export async function recordPassStep(
  user: AppUser, pass: GatePass, kind: 'stopped' | 'came_back' | 'checked', details: StepDetails, photos: { item?: Blob | null; bill?: Blob | null } = {},
) {
  const payload = { ...details, idempotency_key: crypto.randomUUID(), pass_key: pass.key, kind, at: new Date().toISOString() } as PassStepPayload
  if (photos.item) payload.photo = await keepPhoto(photos.item)
  if (photos.bill) payload.bill_photo = await keepPhoto(photos.bill)
  save(user, { kind: 'passStep', payload })
}

/** `key` stays the same when the person tries again, so a lost answer can never record twice. */
export async function confirmPassStep(
  key: string, pass: GatePass, kind: 'approved' | 'rejected' | 'cancelled' | 'went_out', details: StepDetails = {}, photo?: Blob,
): Promise<'saved' | 'stale'> {
  if (!navigator.onLine) throw new Error('Failed to fetch')
  const payload = { ...details, idempotency_key: key, pass_key: pass.key, kind, at: new Date().toISOString() } as PassStepPayload
  if (photo) payload.photo = await keepPhoto(photo)
  const { result, error } = await callIdempotent(() => supabase.schema('common'), 'maintenance_pass_step', payload)
  if (error) throw error
  if (photo) void syncPendingPhotos().catch(() => undefined)
  return result === 'stale' ? 'stale' : 'saved'
}

export async function addWarranty(user: AppUser, w: Omit<WarrantyPayload, 'idempotency_key' | 'photo'>, photo: Blob | null) {
  save(user, { kind: 'warranty', payload: { ...w, photo: photo ? await keepPhoto(photo) : null, idempotency_key: crypto.randomUUID() } as WarrantyPayload })
}

export const removeWarranty = (key: string, reason: string) => call<null>('maintenance_warranty_remove', { p_key: key, p_reason: reason })
export const setCompany = (company: Company) => call<null>('maintenance_set_company', { p: company })
export const fetchPassReport = (from: string, to: string) => call<GatePass[]>('maintenance_pass_report', { p_kind: 'passes', p_from: from, p_to: to })
export const fetchWarrantyReport = () => call<Warranty[]>('maintenance_pass_report', { p_kind: 'warranties', p_from: null, p_to: null })
