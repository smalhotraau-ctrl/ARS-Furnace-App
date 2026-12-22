import { supabase } from '../../lib/supabaseClient'
import { createInFlightLock } from '../../lib/offlineQueueSync'

// Bill photos (migration 51). The gate's photo is shrunk on the phone, kept in the phone's own
// storage (IndexedDB: photos are too big for the normal queue) and uploaded when there is signal.
// The list of photos still waiting is also kept in localStorage, so Sign out can count it at once
// (src/lib/pendingUploads.ts). Photos are never changed or deleted once uploaded.

// Gate pass and warranty photos (Maintenance, migration 61) use the same phone storage and upload,
// but their own private store: their paths start with "mnt/".
const bucketOf = (path: string) => (path.startsWith('mnt/') ? 'maintenance-photos' : 'rm-bill-photos')
const DB_NAME = 'ars-rm-photos'
const STORE = 'photos'
const PENDING_KEY = 'rm:photoQueue'
/** Long side of the saved photo, in pixels: still easy to read a bill, about 200–400 KB. */
const MAX_SIDE = 1600

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = run(tx.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function readPending(): string[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

function writePending(paths: string[]) {
  localStorage.setItem(PENDING_KEY, JSON.stringify(paths))
}

export function getPendingPhotoCount(): number {
  return readPending().length
}

/** Shrinks a camera photo to a readable JPEG of about 200–400 KB. */
export async function compressPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('This file is not a photo the phone can open.'))
      i.src = url
    })
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * scale)
    canvas.height = Math.round(img.naturalHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('The phone could not prepare the photo.')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72))
    if (!blob) throw new Error('The phone could not prepare the photo.')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function savePendingPhoto(path: string, blob: Blob): Promise<void> {
  await idb('readwrite', (s) => s.put(blob, path))
  const list = readPending()
  if (!list.includes(path)) writePending([...list, path])
}

/** The photo as kept on this phone (before upload), or null. */
export async function getLocalPhoto(path: string): Promise<Blob | null> {
  try {
    return ((await idb('readonly', (s) => s.get(path))) as Blob | undefined) ?? null
  } catch {
    return null
  }
}

const withPhotoLock = createInFlightLock<number>()

export function syncPendingPhotos(): Promise<number> {
  return withPhotoLock(async () => {
    if (!navigator.onLine) return getPendingPhotoCount()
    for (const path of readPending()) {
      const blob = await getLocalPhoto(path)
      if (!blob) {
        writePending(readPending().filter((p) => p !== path))
        continue
      }
      const { error } = await supabase.storage.from(bucketOf(path)).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
      // Already there (an earlier attempt got through) counts as uploaded.
      const already = error && /exist|duplicate|409/i.test(`${error.message} ${(error as { statusCode?: string }).statusCode ?? ''}`)
      if (error && !already) continue
      writePending(readPending().filter((p) => p !== path))
      await idb('readwrite', (s) => s.delete(path)).catch(() => undefined)
    }
    return getPendingPhotoCount()
  })
}

/** A link to view a bill photo: from this phone if it has not uploaded yet, else from the store. */
export async function photoViewUrl(path: string): Promise<string | null> {
  const local = await getLocalPhoto(path)
  if (local) return URL.createObjectURL(local)
  const { data, error } = await supabase.storage.from(bucketOf(path)).createSignedUrl(path, 60 * 60)
  if (error || !data) return null
  return data.signedUrl
}
