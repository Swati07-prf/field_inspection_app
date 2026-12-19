import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileText, MapPin, Paperclip, Play, Save, Send, ShieldCheck, Upload } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import PageHeader from '../components/PageHeader'
import StatusBadge from '../components/StatusBadge'
import { cacheAssignments, getCachedTemplate, getLocalAttachments, getLocalInspection, saveInspectionDraft, storeAttachment } from '../offline/database'
import { useSync } from '../offline/SyncContext'

function responseValue(responses, questionId) {
  return responses.find((item) => (item.question_id || item.questionId) === questionId)?.value
}

function updateResponse(responses, questionId, value) {
  const found = responses.some((item) => (item.question_id || item.questionId) === questionId)
  return found
    ? responses.map((item) =>
        (item.question_id || item.questionId) === questionId ? { question_id: questionId, value } : item,
      )
    : [...responses, { question_id: questionId, value }]
}

export default function InspectionDetailPage() {
  const { inspectionId } = useParams()
  const { user, isSupervisor, hasToken, offlineOnly } = useAuth()
  const { online, syncNow } = useSync()
  const [inspection, setInspection] = useState(null)
  const [template, setTemplate] = useState(null)
  const [attachments, setAttachments] = useState([])
  const [observations, setObservations] = useState('')
  const [responses, setResponses] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reviewNote, setReviewNote] = useState('')

  const load = useCallback(async () => {
    let record = await getLocalInspection(user.id, inspectionId)
    if (hasToken && !offlineOnly && navigator.onLine) {
      try {
        const { data } = await api.get(`/api/inspections/${inspectionId}`)
        await cacheAssignments(user.id, [data])
        record = await getLocalInspection(user.id, inspectionId)
        const serverAttachments = await api.get(`/api/inspections/${inspectionId}/attachments`)
        setAttachments(serverAttachments.data.map((item) => ({ ...item, source: 'server', status: 'synced' })))
      } catch (requestError) {
        if (requestError.response?.status === 404) {
          setError(getErrorMessage(requestError, 'This inspection is not available to your account.'))
          setInspection(null)
          return
        }
        if (requestError.response?.status !== 401) setError(getErrorMessage(requestError))
      }
    }
    if (!record) {
      setError('This inspection is not stored for the signed-in user on this device.')
      setInspection(null)
      return
    }
    setInspection(record)
    setObservations(record.observations || '')
    setResponses(record.responses || [])
    if (record.templateId) {
      let savedTemplate = await getCachedTemplate(user.id, record.templateId)
      if (hasToken && !offlineOnly && navigator.onLine) {
        try {
          const { data } = await api.get('/api/templates')
          savedTemplate = data.find((item) => item.id === record.templateId) || savedTemplate
        } catch {
          // A cached template remains available for offline checklist work.
        }
      }
      setTemplate(savedTemplate || null)
    } else {
      setTemplate(null)
    }
    const localFiles = await getLocalAttachments(user.id, inspectionId)
    setAttachments((current) => {
      const remote = current.filter((file) => file.source === 'server')
      return [...remote, ...localFiles.map((file) => ({ ...file, source: 'local' }))]
    })
  }, [hasToken, inspectionId, offlineOnly, user.id])

  useEffect(() => { load() }, [load])

  const editable = useMemo(
    () =>
      !isSupervisor &&
      inspection &&
      !['submitted', 'approved'].includes(inspection.status) &&
      inspection.syncStatus !== 'conflict',
    [inspection, isSupervisor],
  )

  async function saveDraft(values = {}) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await saveInspectionDraft(user.id, inspection.id, {
        observations,
        responses,
        ...values,
      })
      setInspection(saved)
      setNotice(online ? 'Draft saved locally. Synchronization is starting.' : 'Draft saved securely on this device.')
      if (online && !offlineOnly) syncNow()
    } catch (saveError) {
      setError(saveError.message || 'The draft could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function handleStart() {
    await saveDraft({ status: 'in_progress' })
  }

  async function handleSubmit() {
    const missing = (template?.questions || []).find(
      (question) =>
        question.required &&
        (responseValue(responses, question.id) === undefined ||
          responseValue(responses, question.id) === null ||
          responseValue(responses, question.id) === ''),
    )
    if (missing) {
      setError(`Complete the required item: ${missing.prompt}`)
      return
    }
    await saveDraft({ submit: true })
  }

  async function addFiles(event) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    setError('')
    try {
      for (const file of files) await storeAttachment(user.id, inspection.id, file)
      await load()
      setNotice(`${files.length} attachment${files.length === 1 ? '' : 's'} saved locally.`)
      if (online && !offlineOnly) syncNow()
    } catch (uploadError) {
      setError(uploadError.message || 'Attachment could not be stored.')
    }
  }

  async function downloadAttachment(attachment) {
    try {
      if (attachment.source === 'local') {
        const url = URL.createObjectURL(attachment.blob)
        const link = document.createElement('a')
        link.href = url
        link.download = attachment.name
        link.click()
        URL.revokeObjectURL(url)
        return
      }
      const { data } = await api.get(
        `/api/inspections/${inspection.id}/attachments/${attachment.id}`,
        { responseType: 'blob' },
      )
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      link.download = attachment.file_name
      link.click()
      URL.revokeObjectURL(url)
    } catch (downloadError) {
      setError(getErrorMessage(downloadError, 'The attachment could not be downloaded.'))
    }
  }

  async function review(outcome) {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.post(
        `/api/inspections/${inspection.id}/${outcome}`,
        outcome === 'reject' ? { correction_notes: reviewNote } : {},
      )
      await cacheAssignments(user.id, [data])
      await load()
      setNotice(outcome === 'approve' ? 'Inspection approved.' : 'Correction instructions sent to the inspector.')
      setReviewNote('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function reopenInspection() {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.post(
        `/api/inspections/${inspection.id}/reopen`,
        { reason: reviewNote },
      )
      await cacheAssignments(user.id, [data])
      await load()
      setNotice('Inspection reopened for authorized corrections.')
      setReviewNote('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  if (!inspection && !error) {
    return <div className="py-16 text-center text-sm text-slate-500">Loading inspection…</div>
  }
  if (!inspection) {
    return (
      <div className="surface mx-auto max-w-xl p-8 text-center">
        <AlertTriangle className="mx-auto text-amber-600" size={22} />
        <div className="mt-3 text-sm font-bold text-slate-900">Inspection unavailable</div>
        <p className="mt-1 text-xs text-slate-500">{error}</p>
        <Link to="/inspections" className="btn-secondary mt-5"><ArrowLeft size={14} /> Back to inspections</Link>
      </div>
    )
  }

  return (
    <>
      <div className="mb-5">
        <Link to="/inspections" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> Back to inspections</Link>
      </div>
      <PageHeader
        eyebrow={inspection.id.slice(0, 8).toUpperCase()}
        title={inspection.title}
        description={isSupervisor ? `Assigned to ${inspection.assigneeName || 'field staff'}` : 'Your assigned inspection workspace'}
        actions={<><StatusBadge status={inspection.status} /><StatusBadge status={inspection.syncStatus} /></>}
      />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">{notice}</div>}
      {inspection.correctionNotes && inspection.status === 'rejected' && (
        <div className="mb-5 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 shrink-0 text-amber-700" size={17} />
          <div><div className="text-xs font-bold text-amber-900">Supervisor requested corrections</div><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-amber-800">{inspection.correctionNotes}</p></div>
        </div>
      )}
      {inspection.syncStatus === 'conflict' && (
        <div className="mb-5 flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs leading-5 text-rose-800">
          <AlertTriangle className="mt-0.5 shrink-0" size={17} />
          Your local version is preserved while a supervisor resolves a newer server update. Further editing is paused to prevent overwriting either copy.
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.65fr)]">
        <section className="space-y-5">
          <div className="surface p-5">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><MapPin size={18} /></div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900">{inspection.siteName}</h2>
                <p className="mt-1 text-xs text-slate-500">{inspection.siteAddress || 'Site address unavailable offline'}</p>
                {inspection.siteDescription && <p className="mt-2 text-xs leading-5 text-slate-600">{inspection.siteDescription}</p>}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-[11px]">
              <div><div className="text-slate-400">Inspector</div><div className="mt-1 font-semibold text-slate-700">{inspection.assigneeName}</div></div>
              <div><div className="text-slate-400">Last updated</div><div className="mt-1 font-semibold text-slate-700">{new Date(inspection.updatedAt || inspection.localUpdatedAt).toLocaleString()}</div></div>
            </div>
          </div>

          <section className="surface overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-bold text-slate-900">Inspection checklist</h2>
              <p className="mt-1 text-[11px] text-slate-500">{template?.name || 'No checklist template assigned'}{template?.questions?.length ? ` · ${template.questions.length} items` : ''}</p>
            </div>
            {template?.questions?.length ? (
              <div className="divide-y divide-slate-100">
                {template.questions.map((question, index) => {
                  const value = responseValue(responses, question.id)
                  return (
                    <label key={question.id} className="block px-5 py-4">
                      <span className="mb-2 flex items-start gap-2 text-xs font-semibold leading-5 text-slate-800">
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-100 text-[9px] text-slate-500">{index + 1}</span>
                        <span>{question.prompt}{question.required && <span className="ml-1 text-rose-500">*</span>}</span>
                      </span>
                      {question.question_type === 'boolean' ? (
                        <select disabled={!editable} className="field ml-7 !w-[calc(100%-1.75rem)] text-xs" value={value === undefined || value === null ? '' : String(value)} onChange={(event) => setResponses(updateResponse(responses, question.id, event.target.value === '' ? null : event.target.value === 'true'))}>
                          <option value="">Select an answer</option><option value="true">Yes</option><option value="false">No</option>
                        </select>
                      ) : question.question_type === 'choice' ? (
                        <select disabled={!editable} className="field ml-7 !w-[calc(100%-1.75rem)] text-xs" value={value ?? ''} onChange={(event) => setResponses(updateResponse(responses, question.id, event.target.value))}>
                          <option value="">Select an answer</option>{question.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                      ) : question.question_type === 'number' ? (
                        <input disabled={!editable} className="field ml-7 !w-[calc(100%-1.75rem)] text-xs" type="number" value={value ?? ''} onChange={(event) => setResponses(updateResponse(responses, question.id, event.target.value === '' ? null : Number(event.target.value)))} />
                      ) : (
                        <textarea disabled={!editable} className="field ml-7 min-h-20 !w-[calc(100%-1.75rem)] resize-y text-xs" value={value ?? ''} onChange={(event) => setResponses(updateResponse(responses, question.id, event.target.value))} placeholder="Enter your finding…" />
                      )}
                    </label>
                  )
                })}
              </div>
            ) : (
              <div className="px-5 py-8 text-center text-xs text-slate-500">This assignment does not include checklist questions.</div>
            )}
          </section>

          <section className="surface p-5">
            <h2 className="text-sm font-bold text-slate-900">Observations & comments</h2>
            <p className="mt-1 text-[11px] text-slate-500">Record conditions, findings and follow-up details.</p>
            <textarea disabled={!editable} className="field mt-4 min-h-36 resize-y text-xs leading-5" maxLength="20000" value={observations} onChange={(event) => setObservations(event.target.value)} placeholder="Add field observations…" />
            <div className="mt-2 text-right text-[10px] text-slate-400">{observations.length.toLocaleString()} / 20,000</div>
          </section>

          <section className="surface p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Photos & documents</h2>
                <p className="mt-1 text-[11px] text-slate-500">JPEG, PNG, WebP or PDF · maximum 10 MB per file</p>
              </div>
              {editable && <label className="btn-secondary cursor-pointer !py-2 text-[11px]"><Upload size={14} />Add files<input className="hidden" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={addFiles} /></label>}
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {attachments.map((attachment) => (
                <div key={attachment.id} className="flex items-center gap-3 py-3">
                  <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-50 text-slate-500"><FileText size={15} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-slate-700">{attachment.name || attachment.file_name}</div>
                    <div className="mt-1 text-[10px] capitalize text-slate-400">{attachment.status || 'synced'}</div>
                  </div>
                  <button type="button" className="btn-quiet !p-2" onClick={() => downloadAttachment(attachment)} aria-label={`Download ${attachment.name || attachment.file_name}`}><Download size={15} /></button>
                </div>
              ))}
              {!attachments.length && <div className="py-5 text-center text-xs text-slate-400"><Paperclip className="mx-auto mb-2" size={16} />No attachments yet</div>}
            </div>
          </section>
        </section>

        <aside className="space-y-4 xl:sticky xl:top-[100px]">
          {editable && (
            <section className="surface p-5">
              <h2 className="text-sm font-bold text-slate-900">Field actions</h2>
              <p className="mt-1 text-[11px] leading-5 text-slate-500">Your changes are written to this device first, then synchronized when you are connected.</p>
              <div className="mt-4 space-y-2.5">
                {inspection.status === 'assigned' || inspection.status === 'rejected' ? (
                  <button type="button" className="btn-primary w-full" onClick={handleStart} disabled={busy}><Play size={15} />{busy ? 'Saving…' : inspection.status === 'rejected' ? 'Start corrections' : 'Start inspection'}</button>
                ) : (
                  <>
                    <button type="button" className="btn-secondary w-full" onClick={() => saveDraft()} disabled={busy}><Save size={15} />{busy ? 'Saving…' : 'Save draft'}</button>
                    <button type="button" className="btn-primary w-full" onClick={handleSubmit} disabled={busy}><Send size={15} />Submit for review</button>
                  </>
                )}
              </div>
              <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4 text-[10px] text-slate-400">
                <ShieldCheck size={14} /> Only your assigned records are editable.
              </div>
            </section>
          )}

          {isSupervisor && inspection.status === 'submitted' && (
            <section className="surface p-5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><CheckCircle2 size={17} className="text-emerald-600" />Supervisor review</div>
              <p className="mt-2 text-xs leading-5 text-slate-500">Approve the completed inspection, or return it to the inspector with clear correction instructions.</p>
              <textarea className="field mt-4 min-h-24 resize-y text-xs" maxLength="4000" value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Required when requesting corrections…" />
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className="btn-primary !bg-emerald-700 !border-emerald-700" onClick={() => review('approve')} disabled={busy}><CheckCircle2 size={14} />Approve</button>
                <button type="button" className="btn-secondary !border-rose-200 !text-rose-700" onClick={() => review('reject')} disabled={busy || !reviewNote.trim()}><AlertTriangle size={14} />Request corrections</button>
              </div>
            </section>
          )}

          {inspection.status === 'approved' && (
            <section className="surface p-5">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="shrink-0 text-emerald-600" size={19} />
                <div><div className="text-xs font-bold text-slate-800">Inspection approved</div><div className="mt-1 text-[11px] text-slate-500">This record is read-only.</div></div>
              </div>
              {isSupervisor && (
                <>
                  <p className="mt-4 text-xs leading-5 text-slate-500">Reopening returns the inspection to the assigned inspector for authorized corrections and records the reason in the audit trail.</p>
                  <textarea className="field mt-3 min-h-20 resize-y text-xs" maxLength="4000" value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Reason for reopening (required)…" />
                  <button type="button" className="btn-secondary mt-3 w-full" onClick={reopenInspection} disabled={busy || reviewNote.trim().length < 5}><AlertTriangle size={14} />Reopen for corrections</button>
                </>
              )}
            </section>
          )}

          {!isSupervisor && inspection.status === 'submitted' && (
            <div className="surface p-5 text-xs leading-5 text-slate-600">Submitted for supervisor review. This inspection is read-only until approved or returned for corrections.</div>
          )}
        </aside>
      </div>
    </>
  )
}
