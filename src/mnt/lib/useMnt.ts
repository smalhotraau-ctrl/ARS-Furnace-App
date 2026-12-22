import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { mergeWithQueue } from './mntLogic'
import { fetchMntData, syncMntQueue } from './mntService'
import { MNT_CHANGED, getCachedMntData, getMntQueue, type MntQueueAction } from './mntStore'
import type { MntData } from './mntTypes'

const REFRESH_MS = 60 * 1000

/** Data for the Maintenance screens: last saved copy at once, then fresh from the server each minute. */
export function useMnt() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const userId = user?.id ?? ''
  const [server, setServer] = useState<MntData | null>(() => getCachedMntData(userId))
  const [queue, setQueue] = useState<MntQueueAction[]>(getMntQueue)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())

  const reload = useCallback(async () => {
    setNow(new Date())
    if (!userId) return
    if (!navigator.onLine) return
    await syncMntQueue().catch(() => undefined)
    try {
      setServer(await fetchMntData(userId))
      setQueue(getMntQueue())
      setError(null)
    } catch (err) {
      setError(readableError(err, t))
    }
  }, [userId, t])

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
    const onChanged = () => {
      const next = getMntQueue()
      const has = (list: MntQueueAction[], a: MntQueueAction) => list.some((b) => b.payload.idempotency_key === a.payload.idempotency_key)
      const uploaded = shown.current.filter((a) => !has(next, a))
      if (uploaded.length === 0 || !navigator.onLine) return setQueue(next)
      setQueue([...uploaded, ...next])
      void fetchMntData(userId)
        .then(setServer)
        .catch(() => undefined)
        .finally(() => setQueue(getMntQueue()))
    }
    window.addEventListener(MNT_CHANGED, onChanged)
    return () => window.removeEventListener(MNT_CHANGED, onChanged)
  }, [userId])

  const data = useMemo(() => (server ? mergeWithQueue(server, queue) : null), [server, queue])
  return { data, queue, error, now, reload }
}
