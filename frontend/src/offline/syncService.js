import { api, getErrorMessage } from '../api/client'
import {
  getPendingCount,
  getLocalConflicts,
  localDb,
  markAttachmentFailed,
  markAttachmentSynced,
  markOperationConflict,
  markOperationFailed,
  markOperationSynced,
  pendingAttachments,
  readyOutboxBatch,
  updateAttachment,
  updateOutbox,
} from './database'

let activeSync = null

function isRetryable(error) {
  const status = error?.response?.status
  return !status || status === 408 || status === 429 || status >= 500
}

function delayFor(attempt) {
  return Math.min(300000, 1000 * (2 ** Math.min(attempt, 8)))
}

async function syncOperations(ownerId) {
  const resolvedConflicts = await getLocalConflicts(ownerId)
  for (const operation of resolvedConflicts) {
    try {
      const { data } = await api.get(`/api/sync/operations/${operation.operationId}`)
      if (data.status === 'synced') await markOperationSynced(operation, data)
    } catch (error) {
      if (error.response?.status !== 401 && error.response?.status !== 404) {
        console.warn('Unable to check a resolved synchronization conflict.', error)
      }
    }
  }
  const operations = await readyOutboxBatch(ownerId)
  if (!operations.length) return { attempted: 0, failed: 0, conflicts: 0 }
  await Promise.all(
    operations.map((operation) => updateOutbox(operation.operationId, { status: 'syncing' })),
  )

  try {
    const response = await api.post('/api/sync/operations', {
      operations: operations.map((operation) => ({
        operation_id: operation.operationId,
        inspection_id: operation.inspectionId,
        base_version: operation.baseVersion,
        payload: operation.payload,
      })),
    })
    const results = new Map((response.data.results || []).map((result) => [result.operation_id, result]))
    let failed = 0
    let conflicts = 0
    for (const operation of operations) {
      const result = results.get(operation.operationId)
      if (!result) {
        failed += 1
        await markOperationFailed(operation, 'The server returned no result for this operation.')
      } else if (result.status === 'synced') {
        await markOperationSynced(operation, result)
      } else if (result.status === 'conflict') {
        conflicts += 1
        await markOperationConflict(operation, result)
      } else {
        failed += 1
        await markOperationFailed(operation, result.error || 'The server rejected this operation.', false)
      }
    }
    return { attempted: operations.length, failed, conflicts }
  } catch (error) {
    const retryable = isRetryable(error)
    const message = getErrorMessage(error)
    for (const operation of operations) {
      const attempts = (operation.attempts || 0) + 1
        await markOperationFailed(
          operation,
          error?.response?.status === 401 ? 'AUTHENTICATION_REQUIRED' : message,
          retryable,
        )
      if (retryable) {
        await updateOutbox(operation.operationId, {
          attempts,
          nextAttemptAt: Date.now() + delayFor(attempts),
        })
      }
    }
    return { attempted: operations.length, failed: operations.length, conflicts: 0, authRequired: error?.response?.status === 401 }
  }
}

async function syncFiles(ownerId) {
  const files = await pendingAttachments(ownerId)
  let failed = 0
  for (const attachment of files) {
    if ((attachment.nextAttemptAt || 0) > Date.now()) continue
    try {
      await updateAttachment(attachment.id, { status: 'syncing' })
      const form = new FormData()
      form.append('file', attachment.blob, attachment.name)
      await api.post(
        `/api/inspections/${attachment.inspectionId}/attachments`,
        form,
        { headers: { 'Idempotency-Key': attachment.operationId } },
      )
      await markAttachmentSynced(attachment)
    } catch (error) {
      failed += 1
      const retryable = isRetryable(error)
      await markAttachmentFailed(
        attachment,
        error?.response?.status === 401 ? 'AUTHENTICATION_REQUIRED' : getErrorMessage(error),
        retryable,
      )
      if (error?.response?.status === 401) {
        return { attempted: files.length, failed, authRequired: true }
      }
    }
  }
  return { attempted: files.length, failed }
}

export async function synchronize(ownerId) {
  if (!ownerId) return { state: 'unauthenticated', pending: 0 }
  if (!navigator.onLine) return { state: 'offline', pending: await getPendingCount(ownerId) }
  if (activeSync) return activeSync

  activeSync = (async () => {
    const operationResults = await syncOperations(ownerId)
    if (operationResults.authRequired) {
      return { state: 'reauthentication-required', pending: await getPendingCount(ownerId), ...operationResults }
    }
    const fileResults = await syncFiles(ownerId)
    if (fileResults.authRequired) {
      return { state: 'reauthentication-required', pending: await getPendingCount(ownerId), ...operationResults }
    }
    const pending = await getPendingCount(ownerId)
    const hasConflicts = await localDb.inspections
      .where('ownerId')
      .equals(ownerId)
      .filter((record) => record.syncStatus === 'conflict')
      .count()
    const failed = operationResults.failed + fileResults.failed
    return {
      state: hasConflicts ? 'conflict' : failed ? 'failed' : pending ? 'pending' : 'complete',
      pending,
      attempted: operationResults.attempted + fileResults.attempted,
      failed,
      conflicts: operationResults.conflicts,
    }
  })().finally(() => {
    activeSync = null
  })

  return activeSync
}

export async function requestBackgroundSync() {
  if (!('serviceWorker' in navigator)) return false
  const registration = await navigator.serviceWorker.ready
  if (!('sync' in registration)) return false
  try {
    await registration.sync.register('field-inspection-sync')
    return true
  } catch (error) {
    console.warn('Background Sync registration failed; foreground retries remain enabled.', error)
    return false
  }
}
