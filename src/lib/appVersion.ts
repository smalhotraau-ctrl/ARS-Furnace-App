// Keeps every device on the live version (owner request, Dec 2026): an old copy saved in a
// browser showed a removed menu and broke on a newer role. When the app opens, or comes back
// after a while, it asks the server which version is live; if it differs, it updates and reloads.
// Entries waiting to upload are kept on the device, so nothing is lost by the reload.

const TRIED_KEY = 'furnace:update_tried'

export const CURRENT_BUILD = __APP_BUILD__

export async function fetchLiveBuild(): Promise<string | null> {
  if (!navigator.onLine) return null
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as { build?: unknown }
    return typeof data.build === 'string' ? data.build : null
  } catch {
    return null
  }
}

// Returns false when an update was already tried twice for this build (stop, never loop).
export async function updateTo(liveBuild: string): Promise<boolean> {
  let tried: { build: string; count: number } = { build: '', count: 0 }
  try {
    tried = JSON.parse(sessionStorage.getItem(TRIED_KEY) ?? '{"build":"","count":0}')
  } catch {
    // ignore
  }
  const count = tried.build === liveBuild ? tried.count : 0
  if (count >= 2) return false
  try {
    sessionStorage.setItem(TRIED_KEY, JSON.stringify({ build: liveBuild, count: count + 1 }))
  } catch {
    // ignore
  }

  const regs = (await navigator.serviceWorker?.getRegistrations?.().catch(() => [])) ?? []
  if (count === 0) {
    // First try: fetch the new version through the normal update.
    await Promise.all(regs.map((r) => r.update().catch(() => undefined)))
  } else {
    // Second try: the old copy would not let go, so remove it completely.
    await Promise.all(regs.map((r) => r.unregister().catch(() => false)))
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => [] as string[])
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)))
    }
  }
  window.location.reload()
  return true
}
