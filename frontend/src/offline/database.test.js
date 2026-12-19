import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cacheAssignments,
  cacheTemplates,
  getCachedTemplate,
  getLocalInspection,
  getLocalInspections,
  getPendingCount,
  localDb,
  readyOutboxBatch,
  saveInspectionDraft,
} from './database'

const userId = 'user-staff-1'
const inspectionId = 'inspection-1'

const assignedInspection = {
  id: inspectionId,
  site_id: 'site-1',
  site_name: 'North site',
  site_address: 'Access road 2',
  site_description: null,
  template_id: null,
  assignee_id: userId,
  assignee_name: 'Field Inspector',
  title: 'Pump station safety check',
  status: 'assigned',
  observations: '',
  correction_notes: null,
  version: 7,
  updated_at: '2026-01-01T10:00:00Z',
  responses: [],
}

describe('offline inspection persistence', () => {
  beforeEach(async () => {
    await localDb.delete()
    await localDb.open()
    localStorage.clear()
  })

  afterEach(() => {
    localDb.close()
  })

  it('saves edits and ordered unique operations locally across a database reopen', async () => {
    await cacheAssignments(userId, [assignedInspection])

    await saveInspectionDraft(userId, inspectionId, { observations: 'First pass' })
    await saveInspectionDraft(userId, inspectionId, { observations: 'Updated pass' })

    const queued = await localDb.outbox.orderBy('createdAt').toArray()
    expect(queued).toHaveLength(2)
    expect(new Set(queued.map((operation) => operation.operationId)).size).toBe(2)
    expect(queued.map((operation) => operation.baseVersion)).toEqual([7, 8])
    expect(await getPendingCount(userId)).toBe(2)

    localDb.close()
    await localDb.open()
    const saved = await getLocalInspection(userId, inspectionId)
    expect(saved.observations).toBe('Updated pass')
    expect(saved.syncStatus).toBe('pending')
  })

  it('does not expose a cached assignment to a different local account', async () => {
    await cacheAssignments(userId, [assignedInspection])

    expect(await getLocalInspection('another-user', inspectionId)).toBeNull()
    expect(await getPendingCount('another-user')).toBe(0)
  })

  it('rejects attempts to mutate an inspection owned by another user', async () => {
    await cacheAssignments(userId, [assignedInspection])

    await expect(
      saveInspectionDraft('another-user', inspectionId, { observations: 'Not allowed' }),
    ).rejects.toThrow('not assigned')
    expect(await getPendingCount(userId)).toBe(0)
  })

  it('hides revoked assignments but preserves their unsynchronized work locally', async () => {
    await cacheAssignments(userId, [assignedInspection])
    await saveInspectionDraft(userId, inspectionId, { observations: 'Keep this pending draft' })

    await cacheAssignments(userId, [])

    expect(await getLocalInspections(userId)).toEqual([])
    expect(await getLocalInspection(userId, inspectionId)).toBeNull()
    expect(await getPendingCount(userId)).toBe(1)
    expect(await readyOutboxBatch(userId)).toEqual([])
  })

  it('scopes cached checklist templates to the authenticated account', async () => {
    await cacheTemplates(userId, [{ id: 'template-1', name: 'Safety checklist' }])

    expect(await getCachedTemplate(userId, 'template-1')).toMatchObject({ name: 'Safety checklist' })
    expect(await getCachedTemplate('another-user', 'template-1')).toBeNull()
  })
})
