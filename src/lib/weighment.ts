import { supabase } from './supabaseClient'
import type { AppUser } from '../types/auth'
import type { Heat } from '../types/heat'

const furnace = () => supabase.schema('furnace')
const CACHE_KEY = 'furnace:weighment_window_hours'
export const DEFAULT_WEIGHMENT_HOURS = 4

// How long after Cleaning the Supervisor has to enter the weights (Owner setting, migration 44).
// Cached on the device so the countdown still works offline.
export function cachedWeighmentHours(): number {
  try {
    const v = Number(localStorage.getItem(CACHE_KEY))
    return v > 0 ? v : DEFAULT_WEIGHMENT_HOURS
  } catch {
    return DEFAULT_WEIGHMENT_HOURS
  }
}

export async function fetchWeighmentHours(): Promise<number> {
  if (!navigator.onLine) return cachedWeighmentHours()
  const { data, error } = await furnace().from('plant_settings').select('weighment_window_hours').eq('id', 1).maybeSingle()
  if (error || !data) return cachedWeighmentHours()
  const hours = Number(data.weighment_window_hours)
  try {
    localStorage.setItem(CACHE_KEY, String(hours))
  } catch {
    // storage unavailable: the default still applies
  }
  return hours
}

export async function saveWeighmentHours(user: AppUser, hours: number): Promise<void> {
  const { error } = await furnace()
    .from('plant_settings')
    .update({ weighment_window_hours: hours, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq('id', 1)
  if (error) throw error
  try {
    localStorage.setItem(CACHE_KEY, String(hours))
  } catch {
    // ignore
  }
}

export interface WeighmentClock {
  dueAt: number
  minutesLeft: number // negative once overdue
  overdue: boolean
  lastHour: boolean
}

export function weighmentClock(heat: Heat, hours: number, now = Date.now()): WeighmentClock {
  const start = new Date(heat.cycle_completed_at ?? heat.updated_at ?? heat.created_at).getTime()
  const dueAt = start + hours * 60 * 60 * 1000
  const minutesLeft = Math.round((dueAt - now) / 60000)
  return { dueAt, minutesLeft, overdue: minutesLeft < 0, lastHour: minutesLeft >= 0 && minutesLeft <= 60 }
}

// "2 h 10 min" from a number of minutes.
export function hoursMinutes(totalMinutes: number): string {
  const m = Math.abs(totalMinutes)
  const h = Math.floor(m / 60)
  const r = m % 60
  return h > 0 ? `${h} h ${r} min` : `${r} min`
}

export function awaitingWeighment(heats: Heat[]): Heat[] {
  return heats.filter((h) => h.status === 'Awaiting Weighment')
}
