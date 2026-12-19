import Dexie from 'dexie'

export const localDb = new Dexie('field-inspection-local')

localDb.version(1).stores({
  inspections: 'id, ownerId, siteId, assigneeId, status, syncStatus, updatedAt',
  outbox: 'operationId, inspectionId, ownerId, status, createdAt, nextAttemptAt, [inspectionId+createdAt]',
  attachments: 'id, inspectionId, ownerId, status, createdAt',
  identities: 'userId',
})

localDb.version(2).stores({
  templates: 'id, is_active',
})

localDb.version(3).stores({
  templates: null,
  authorizedTemplates: '[ownerId+id], ownerId',
})

function fromServer(inspection, ownerId) {
  return {
    id: inspection.id,
    ownerId,
    siteId: inspection.site_id,
    siteName: inspection.site_name,
    siteAddress: inspection.site_address,
    siteDescription: inspection.site_description,
    templateId: inspection.template_id,
    assigneeId: inspection.assignee_id,
    assigneeName: inspection.assignee_name,
    title: inspection.title,
    status: inspection.status,
    observations: inspection.observations || '',
    correctionNotes: inspection.correction_notes || '',
    responses: inspection.responses || [],
    version: inspection.version,
    serverVersion: inspection.version,
    updatedAt: Date.now(),
    localUpdatedAt: inspection.updated_at,
    syncStatus: 'synced',
  }
}

export async function cacheTemplates(ownerId, templates) {
  await localDb.transaction('rw', localDb.authorizedTemplates, async () => {
    const cached = await localDb.authorizedTemplates.where('ownerId').equals(ownerId).toArray()
    const allowedIds = new Set(templates.map((template) => template.id))
    await localDb.authorizedTemplates.bulkDelete(
      cached.filter((template) => !allowedIds.has(template.id)).map((template) => [ownerId, template.id]),
    )
    await localDb.authorizedTemplates.bulkPut(
      templates.map((template) => ({ ...template, ownerId })),
    )
  })
}

export async function getCachedTemplate(ownerId, templateId) {
  return templateId ? (await localDb.authorizedTemplates.get([ownerId, templateId])) || null : null
}

export async function getLocalAttachments(ownerId, inspectionId) {
  return localDb.attachments
    .where('inspectionId')
    .equals(inspectionId)
    .filter((attachment) => attachment.ownerId === ownerId)
    .sortBy('createdAt')
}

export async function cacheAssignments(ownerId, assignments) {
  const authorizedIds = new Set(assignments.map((assignment) => assignment.id))
  await localDb.transaction('rw', localDb.inspections, localDb.outbox, localDb.attachments, async () => {
    const cachedAssignments = await localDb.inspections.where('ownerId').equals(ownerId).toArray()
    for (const cached of cachedAssignments) {
      if (authorizedIds.has(cached.id)) continue
      const operations = await localDb.outbox
        .where('inspectionId')
        .equals(cached.id)
        .filter((operation) => operation.ownerId === ownerId)
        .toArray()
      const attachments = await localDb.attachments
        .where('inspectionId')
        .equals(cached.id)
        .filter((attachment) => attachment.ownerId === ownerId)
        .toArray()
      const hasPendingWork =
        operations.some((operation) => !['synced', 'superseded'].includes(operation.status)) ||
        attachments.some((attachment) => attachment.status !== 'synced')
      if (hasPendingWork) {
        await localDb.inspections.update(cached.id, { authorizationRevoked: true })
      } else {
        await localDb.inspections.delete(cached.id)
        await localDb.outbox.bulkDelete(operations.map((operation) => operation.operationId))
        await localDb.attachments.bulkDelete(attachments.map((attachment) => attachment.id))
      }
    }

    for (const assignment of assignments) {
      const current = await localDb.inspections.get(assignment.id)
      if (current && current.ownerId !== ownerId) continue
      if (current && ['pending', 'syncing', 'failed', 'conflict'].includes(current.syncStatus)) {
        if (current.authorizationRevoked) {
          await localDb.inspections.update(assignment.id, { authorizationRevoked: false })
        }
        continue
      }
      await localDb.inspections.put(fromServer(assignment, ownerId))
    }
  })
}

export async function getLocalInspections(ownerId) {
  if (!ownerId) return []
  return localDb.inspections
    .where('ownerId')
    .equals(ownerId)
    .filter((inspection) => !inspection.authorizationRevoked)
    .sortBy('updatedAt')
    .then((rows) => rows.reverse())
}

export async function getLocalInspection(ownerId, inspectionId) {
  const inspection = await localDb.inspections.get(inspectionId)
  return inspection?.ownerId === ownerId && !inspection.authorizationRevoked ? inspection : null
}

export async function saveInspectionDraft(ownerId, inspectionId, values) {
  return localDb.transaction('rw', localDb.inspections, localDb.outbox, async () => {
    const record = await localDb.inspections.get(inspectionId)
    if (!record || record.ownerId !== ownerId || record.authorizationRevoked) {
      throw new Error('This inspection is not assigned to the signed-in user.')
    }
    if (record.status === 'approved' || record.status === 'submitted') {
      throw new Error('Submitted or approved inspections cannot be edited.')
    }
    if (record.syncStatus === 'conflict') {
      throw new Error('A supervisor must resolve the existing synchronization conflict before another update.')
    }

    const queued = await localDb.outbox
      .where('inspectionId')
      .equals(inspectionId)
      .filter(
        (operation) =>
          operation.ownerId === ownerId &&
          ['pending', 'syncing', 'failed'].includes(operation.status) &&
          operation.retryable !== false,
      )
      .sortBy('createdAt')
    const failedOperations = await localDb.outbox
      .where('inspectionId')
      .equals(inspectionId)
      .filter(
        (operation) =>
          operation.ownerId === ownerId &&
          operation.status === 'failed' &&
          operation.retryable === false,
      )
      .toArray()
    await Promise.all(
      failedOperations.map((operation) =>
        localDb.outbox.update(operation.operationId, { status: 'superseded' }),
      ),
    )
    const baseVersion = queued.length
      ? queued[queued.length - 1].baseVersion + 1
      : (record.serverVersion || record.version)
    const operationId = crypto.randomUUID()
    const localUpdatedAt = new Date().toISOString()
    const { submit = false, ...localValues } = values
    const nextRecord = {
      ...record,
      ...localValues,
      ...(submit ? { status: 'submitted' } : {}),
      syncStatus: 'pending',
      localVersion: (record.localVersion || record.version || 1) + 1,
      localUpdatedAt,
      updatedAt: Date.now(),
    }
    const operation = {
      operationId,
      inspectionId,
      ownerId,
      baseVersion,
      payload: {
        observations: nextRecord.observations || '',
        responses: nextRecord.responses || [],
        local_updated_at: localUpdatedAt,
        submit,
      },
      status: 'pending',
      attempts: 0,
      retryable: true,
      createdAt: Date.now(),
      nextAttemptAt: 0,
    }

    await localDb.inspections.put(nextRecord)
    await localDb.outbox.add(operation)
    return nextRecord
  })
}

export async function storeAttachment(ownerId, inspectionId, file) {
  const inspection = await getLocalInspection(ownerId, inspectionId)
  if (!inspection) throw new Error('This inspection is not assigned to the signed-in user.')
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, WebP image or PDF document.')
  }
  if (file.size < 1 || file.size > 10 * 1024 * 1024) {
    throw new Error('Each attachment must be between 1 byte and 10 MB.')
  }
  const attachment = {
    id: crypto.randomUUID(),
    operationId: crypto.randomUUID(),
    inspectionId,
    ownerId,
    name: file.name,
    type: file.type,
    blob: file,
    status: 'pending',
    attempts: 0,
    retryable: true,
    createdAt: Date.now(),
  }
  await localDb.attachments.add(attachment)
  return attachment
}

export async function getPendingCount(ownerId) {
  if (!ownerId) return 0
  const operations = await localDb.outbox
    .where('ownerId')
    .equals(ownerId)
    .filter((operation) => !['synced', 'superseded'].includes(operation.status))
    .count()
  const attachments = await localDb.attachments
    .where('ownerId')
    .equals(ownerId)
    .filter((attachment) => attachment.status !== 'synced')
    .count()
  return operations + attachments
}

export async function restoreIdentity(userId) {
  if (!userId) return null
  return localDb.identities.get(userId)
}

export async function rememberIdentity(user) {
  const identity = {
    userId: user.id,
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    lastAuthenticatedAt: Date.now(),
  }
  await localDb.identities.put(identity)
  localStorage.setItem('fieldInspectionUserId', user.id)
  return identity
}

export async function retryAfterReauthentication(ownerId) {
  const operations = await localDb.outbox
    .where('ownerId')
    .equals(ownerId)
    .filter((operation) => operation.error === 'AUTHENTICATION_REQUIRED')
    .toArray()
  const attachments = await localDb.attachments
    .where('ownerId')
    .equals(ownerId)
    .filter((attachment) => attachment.error === 'AUTHENTICATION_REQUIRED')
    .toArray()
  await Promise.all(
    operations.map((operation) =>
      localDb.outbox.update(operation.operationId, {
        status: 'pending',
        retryable: true,
        error: null,
        nextAttemptAt: 0,
      }),
    ),
  )
  await Promise.all(
    attachments.map((attachment) =>
      localDb.attachments.update(attachment.id, {
        status: 'pending',
        retryable: true,
        error: null,
        nextAttemptAt: 0,
      }),
    ),
  )
}

export async function readyOutboxBatch(ownerId, limit = 50) {
  const now = Date.now()
  const operations = await localDb.outbox
    .where('ownerId')
    .equals(ownerId)
    .filter(
      (operation) =>
        ['pending', 'failed'].includes(operation.status) &&
        operation.retryable !== false &&
        (operation.nextAttemptAt || 0) <= now,
    )
    .sortBy('createdAt')
  const firstPerInspection = new Map()
  for (const operation of operations) {
    const inspection = await localDb.inspections.get(operation.inspectionId)
    if (
      inspection?.ownerId === ownerId &&
      !inspection.authorizationRevoked &&
      !firstPerInspection.has(operation.inspectionId)
    ) {
      firstPerInspection.set(operation.inspectionId, operation)
    }
  }
  return [...firstPerInspection.values()].slice(0, limit)
}

export async function getLocalConflicts(ownerId) {
  return localDb.outbox
    .where('ownerId')
    .equals(ownerId)
    .filter((operation) => operation.status === 'conflict')
    .sortBy('createdAt')
}

export async function updateOutbox(operationId, changes) {
  await localDb.outbox.update(operationId, changes)
}

export async function markOperationSynced(operation, result) {
  await localDb.transaction('rw', localDb.inspections, localDb.outbox, localDb.attachments, async () => {
    await localDb.outbox.update(operation.operationId, { status: 'synced', result, syncedAt: Date.now() })
    const record = await localDb.inspections.get(operation.inspectionId)
    if (!record || record.ownerId !== operation.ownerId) return
    const later = await localDb.outbox
      .where('inspectionId')
      .equals(operation.inspectionId)
      .filter(
        (item) =>
          item.ownerId === operation.ownerId &&
          (['pending', 'syncing'].includes(item.status) ||
            (item.status === 'failed' && item.retryable !== false)),
      )
      .count()
    const files = await localDb.attachments
      .where('inspectionId')
      .equals(operation.inspectionId)
      .filter(
        (item) =>
          item.ownerId === operation.ownerId &&
          ['pending', 'syncing', 'failed', 'conflict'].includes(item.status),
      )
      .count()
    const server = result.server_record
    await localDb.inspections.put({
      ...record,
      ...(later === 0 && server
        ? {
            siteId: server.site_id,
            siteName: server.site_name,
            templateId: server.template_id,
            assigneeId: server.assignee_id,
            assigneeName: server.assignee_name,
            title: server.title,
            status: server.status,
            observations: server.observations,
            correctionNotes: server.correction_notes || '',
            responses: server.responses || [],
          }
        : {}),
      serverVersion: result.server_version,
      version: result.server_version,
      syncStatus: later === 0 && files === 0 ? 'synced' : 'pending',
      localUpdatedAt: server?.updated_at || record.localUpdatedAt,
      updatedAt: Date.now(),
    })
  })
}

export async function markOperationConflict(operation, result) {
  await localDb.transaction('rw', localDb.inspections, localDb.outbox, async () => {
    await localDb.outbox.update(operation.operationId, {
      status: 'conflict',
      result,
      retryable: false,
    })
    const record = await localDb.inspections.get(operation.inspectionId)
    if (record?.ownerId === operation.ownerId) {
      await localDb.inspections.update(operation.inspectionId, {
        syncStatus: 'conflict',
        conflictServerRecord: result.server_record,
        updatedAt: Date.now(),
      })
    }
  })
}

export async function markOperationFailed(operation, error, retryable = true) {
  const attempts = (operation.attempts || 0) + 1
  const delay = Math.min(300000, 1000 * (2 ** Math.min(attempts, 8)))
  await localDb.transaction('rw', localDb.inspections, localDb.outbox, async () => {
    await localDb.outbox.update(operation.operationId, {
      status: 'failed',
      attempts,
      retryable,
      error,
      nextAttemptAt: retryable ? Date.now() + delay : null,
    })
    const record = await localDb.inspections.get(operation.inspectionId)
    if (record?.ownerId === operation.ownerId) {
      await localDb.inspections.update(operation.inspectionId, { syncStatus: 'failed', updatedAt: Date.now() })
    }
  })
}

export async function pendingAttachments(ownerId) {
  const attachments = await localDb.attachments
    .where('ownerId')
    .equals(ownerId)
    .filter((attachment) => ['pending', 'failed'].includes(attachment.status) && attachment.retryable !== false)
    .sortBy('createdAt')
  const allowed = []
  for (const attachment of attachments) {
    const inspection = await localDb.inspections.get(attachment.inspectionId)
    if (inspection?.ownerId === ownerId && !inspection.authorizationRevoked) allowed.push(attachment)
  }
  return allowed
}

export async function updateAttachment(id, changes) {
  await localDb.attachments.update(id, changes)
}

export async function markAttachmentFailed(attachment, error, retryable) {
  const attempts = (attachment.attempts || 0) + 1
  const delay = Math.min(300000, 1000 * (2 ** Math.min(attempts, 8)))
  await localDb.transaction('rw', localDb.attachments, localDb.inspections, async () => {
    await localDb.attachments.update(attachment.id, {
      status: 'failed',
      attempts,
      retryable,
      error,
      nextAttemptAt: retryable ? Date.now() + delay : null,
    })
    await localDb.inspections.update(attachment.inspectionId, { syncStatus: 'failed' })
  })
}

export async function markAttachmentSynced(attachment) {
  await localDb.transaction('rw', localDb.attachments, localDb.inspections, localDb.outbox, async () => {
    await localDb.attachments.update(attachment.id, { status: 'synced', syncedAt: Date.now() })
    const outstandingOperations = await localDb.outbox
      .where('inspectionId')
      .equals(attachment.inspectionId)
      .filter(
        (operation) =>
          operation.ownerId === attachment.ownerId &&
          (['pending', 'syncing'].includes(operation.status) ||
            (operation.status === 'failed' && operation.retryable !== false)),
      )
      .count()
    const outstandingFiles = await localDb.attachments
      .where('inspectionId')
      .equals(attachment.inspectionId)
      .filter((item) => item.ownerId === attachment.ownerId && item.status !== 'synced')
      .count()
    if (outstandingOperations === 0 && outstandingFiles === 0) {
      await localDb.inspections.update(attachment.inspectionId, { syncStatus: 'synced' })
    }
  })
}

export async function deleteLocalAttachment(ownerId, attachmentId) {
  await localDb.transaction('rw', localDb.attachments, async () => {
    const attachment = await localDb.attachments.get(attachmentId)
    if (!attachment || attachment.ownerId !== ownerId || attachment.status === 'synced') return
    await localDb.attachments.delete(attachmentId)
  })
}
