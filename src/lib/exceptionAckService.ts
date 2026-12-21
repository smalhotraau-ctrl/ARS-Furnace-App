import { supabase } from './supabaseClient'
import { insertIdempotent } from './offlineQueueSync'
import type { AppUser } from '../types/auth'

const furnace = () => supabase.schema('furnace')

// Dashboard exceptions that are worked out by the app (not stored as flags) are cleared by
// recording an acknowledgement here (migration 42). Plant Head / Owner only.
export type ExceptionKind = 'spectro_final' | 'plan_variance' | 'dispatch_shortage' | 'weighment_overdue' | 'weighbridge_variance' | 'casting_skipped'

export const ackKey = (kind: ExceptionKind, ref: string) => `${kind}:${ref}`

export async function fetchExceptionAcks(): Promise<Set<string>> {
  const { data, error } = await furnace().from('exception_acks').select('kind, ref')
  if (error) throw error
  return new Set((data ?? []).map((r) => ackKey(r.kind as ExceptionKind, String(r.ref))))
}

export async function acknowledgeException(
  user: AppUser,
  kind: ExceptionKind,
  ref: string,
  heatId: string | null,
  note: string | null = null,
): Promise<void> {
  const { error } = await insertIdempotent(
    furnace,
    'exception_acks',
    { kind, ref, heat_id: heatId, acknowledged_by: user.id, note, idempotency_key: crypto.randomUUID() },
    { sameRecordKeys: ['kind', 'ref'] },
  )
  if (error) throw error
}
