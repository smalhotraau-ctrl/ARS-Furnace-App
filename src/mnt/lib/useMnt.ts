import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { mergeWithQueue } from './mntLogic'
import { fetchMntData, syncMntQueue } from './mntService'
import { mergePasses } from './passLogic'
import { fetchPasses } from './passService'
import { MNT_CHANGED, getCachedMntData, getCachedPasses, getMntQueue, type MntQueueAction } from './mntStore'
import type { MntData } from './mntTypes'
import type { PassData } from './passTypes'

const REFRESH_MS = 60 * 1000

interface Source<T> {
  cached: (userId: string) => T | null
  fetch: (userId: string) => Promise<T>
  merge: (server: T, queue: MntQueueAction[]) => T
}

const MNT: Source<MntData> = { cached: getCachedMntData, fetch: fetchMntData, merge: mergeWithQueue }
const PASSES: Source<PassData> = { cached: getCachedPasses, fetch: fetchPasses, merge: mergePasses }

/** Machines, checks and breakdowns. */
export const useMnt = (enabled = true) => useSynced(MNT, enabled)
/** Gate passes and warranties. `enabled` is false for logins that have no gate passes. */
export const usePasses = (enabled = true) => useSynced(PASSES, enabled)

/** Last saved copy at once, then fresh from the server each minute. */
function useSynced<T>(source: Source<T>, enabled: boolean) {
  const { user } = useAuth()
  const { t } = useLanguage()
  const userId = enabled ? (user?.id ?? '') : ''
  const [server, setServer] = useState<T | null>(() => source.cached(userId))
  const [queue, setQueue] = useState<MntQueueAction[]>(getMntQueue)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())

  const reload = useCallback(async () => {
    setNow(new Date())
    if (!userId) return
    if (!navigator.onLine) return
    await syncMntQueue().catch(() => undefined)
    try {
      setServer(await source.fetch(userId))
      setQueue(getMntQueue())
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [userId, t, source])

  useEffect(() => {
    void reload()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    const onOnline = () => void reload()
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reload])

  // A save shows at once; when it leaves the queue the server's copy is fetched before it is dropped
  // from the screen, so nothing flickers.
  const shown = useRef(queue)
  shown.current = queue
  useEffect(() => {
    if (!userId) return
    const onChanged = () => {
      const next = getMntQueue()
      const has = (list: MntQueueAction[], a: MntQueueAction) => list.some((b) => b.payload.idempotency_key === a.payload.idempotency_key)
      const uploaded = shown.current.filter((a) => !has(next, a))
      if (uploaded.length === 0 || !navigator.onLine) return setQueue(next)
      setQueue([...uploaded, ...next])
      void source
        .fetch(userId)
        .then(setServer)
        .catch(() => undefined)
        .finally(() => setQueue(getMntQueue()))
    }
    window.addEventListener(MNT_CHANGED, onChanged)
    return () => window.removeEventListener(MNT_CHANGED, onChanged)
  }, [userId, source])

  const data = useMemo(() => (server ? source.merge(server, queue) : null), [server, queue, source])
  return { data, queue, error, now, reload }
}
