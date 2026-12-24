// Every offline queue in the app, in one place: how many saves are still only on this device,
// and a way to try uploading all of them now.
//
// Queues live on the device (localStorage), not against the person who made the entry. If one
// user signs out with saves still waiting and someone else signs in, those saves would be sent
// under the wrong login, refused by the database, and silently never uploaded. Sign out therefore
// flushes first and warns if anything is still waiting (see RoleNav).
import type { AppUser } from '../types/auth'
import { getBatchPendingCount } from './batchPlanOfflineStore'
import { syncBatchPendingActions } from './batchPlanService'
import { getCycleTimePendingCount } from './cycleTimeOfflineStore'
import { syncCycleTimeQueue } from './cycleTimeService'
import { getDispatchPendingCount } from './dispatchOfflineStore'
import { syncDispatchQueue } from './dispatchService'
import { getHeatPendingCount } from './heatOfflineStore'
import { syncHeatQueue } from './heatService'
import { getPendingCount as getPitPendingCount } from './offlineStore'
import { getOutputPendingCount } from './outputOfflineStore'
import { syncOutputQueue } from './outputService'
import { syncPendingActions as syncPitQueue } from './pitFurnaceService'
import { getSpectroPendingCount } from './spectroOfflineStore'
import { syncSpectroQueue } from './spectroService'
import { getRmPendingCount } from '../rm/lib/rmOfflineStore'
import { syncRmQueue } from '../rm/lib/rmInwardService'
import { getPendingPhotoCount, syncPendingPhotos } from '../rm/lib/rmPhotoStore'
import { getMntPendingCount } from '../mnt/lib/mntStore'
import { syncMntQueue } from '../mnt/lib/mntService'
import { getCastingPendingCount, syncCastingQueue } from './castingService'
import { getIndentPendingCount, syncIndentQueue } from '../ind/indentService'
import { getStockPendingCount, syncStockQueue } from '../stock/stockService'
import { getShiftPendingCount, syncShiftQueue } from './shiftService'

export function totalPendingUploads(): number {
  return (
    getHeatPendingCount() +
    getCastingPendingCount() +
    getCycleTimePendingCount() +
    getOutputPendingCount() +
    getSpectroPendingCount() +
    getDispatchPendingCount() +
    getBatchPendingCount() +
    getPitPendingCount() +
    getRmPendingCount() +
    getPendingPhotoCount() +
    getMntPendingCount() +
    getIndentPendingCount() +
    getStockPendingCount() +
    getShiftPendingCount()
  )
}

// Heat first: other modules' saves can refer to a heat that is itself still waiting to upload.
export async function uploadAllPending(user: AppUser): Promise<number> {
  if (navigator.onLine) {
    const steps: Array<() => Promise<unknown>> = [
      () => syncHeatQueue(),
      () => syncCastingQueue(),
      () => syncCycleTimeQueue(),
      () => syncOutputQueue(),
      () => syncSpectroQueue(),
      () => syncDispatchQueue(),
      () => syncBatchPendingActions(),
      () => syncPitQueue(user),
      () => syncRmQueue(),
      () => syncPendingPhotos(),
      () => syncMntQueue(),
      () => syncIndentQueue(),
      () => syncStockQueue(),
      () => syncShiftQueue(),
    ]
    for (const step of steps) {
      await step().catch(() => undefined)
    }
  }
  return totalPendingUploads()
}
