import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Plus, Search, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import PageHeader from '../components/PageHeader'
import StatusBadge from '../components/StatusBadge'
import { cacheAssignments, getLocalInspections } from '../offline/database'
import { useSync } from '../offline/SyncContext'

function AssignmentDialog({ onClose, onCreated }) {
  const [sites, setSites] = useState([])
  const [staff, setStaff] = useState([])
  const [templates, setTemplates] = useState([])
  const [form, setForm] = useState({ title: '', site_id: '', assignee_id: '', template_id: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([api.get('/api/sites'), api.get('/api/users'), api.get('/api/templates')])
      .then(([siteResponse, userResponse, templateResponse]) => {
        setSites(siteResponse.data)
        setStaff(userResponse.data.filter((user) => user.role === 'staff' && user.is_active))
        setTemplates(templateResponse.data.filter((template) => template.is_active))
      })
      .catch((requestError) => setError(getErrorMessage(requestError)))
  }, [])

  async function submit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const { data } = await api.post('/api/inspections', {
        ...form,
        template_id: form.template_id || null,
      })
      onCreated(data)
      onClose()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/40 p-4" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="assignment-title" className="surface w-full max-w-[500px] p-5 shadow-xl sm:p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 id="assignment-title" className="text-base font-bold text-slate-900">Assign an inspection</h2>
            <p className="mt-1 text-xs text-slate-500">Select the field site, inspector and checklist.</p>
          </div>
          <button type="button" className="btn-quiet !p-2" onClick={onClose} aria-label="Close"><X size={17} /></button>
        </div>
        {error && <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{error}</div>}
        <form className="mt-5 space-y-4" onSubmit={submit}>
          <label className="block text-xs font-semibold text-slate-700">Inspection title
            <input className="field mt-2" required minLength="2" maxLength="200" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. North pump station — safety" />
          </label>
          <label className="block text-xs font-semibold text-slate-700">Site
            <select className="field mt-2" required value={form.site_id} onChange={(event) => setForm({ ...form, site_id: event.target.value })}>
              <option value="">Select a site</option>
              {sites.map((site) => <option key={site.id} value={site.id}>{site.name} · {site.address}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-700">Assign to
            <select className="field mt-2" required value={form.assignee_id} onChange={(event) => setForm({ ...form, assignee_id: event.target.value })}>
              <option value="">Select a staff member</option>
              {staff.map((person) => <option key={person.id} value={person.id}>{person.full_name} · {person.email}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-700">Checklist template
            <select className="field mt-2" value={form.template_id} onChange={(event) => setForm({ ...form, template_id: event.target.value })}>
              <option value="">No checklist template</option>
              {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !sites.length || !staff.length}>{busy ? 'Assigning…' : 'Create assignment'}</button>
          </div>
        </form>
      </section>
    </div>
  )
}

export default function InspectionsPage() {
  const { user, isSupervisor, hasToken, offlineOnly } = useAuth()
  const { online } = useSync()
  const [inspections, setInspections] = useState([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (hasToken && !offlineOnly && navigator.onLine) {
      try {
        const { data } = await api.get('/api/inspections')
        await cacheAssignments(user.id, data)
        setError('')
      } catch (requestError) {
        if (requestError.response?.status !== 401) setError(getErrorMessage(requestError))
      }
    }
    setInspections(await getLocalInspections(user.id))
  }, [hasToken, offlineOnly, user.id])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return inspections.filter((inspection) => {
      const matchesTerm = !term || [inspection.title, inspection.siteName, inspection.assigneeName].some((value) => value?.toLowerCase().includes(term))
      const matchesStatus = filter === 'all' || inspection.status === filter || inspection.syncStatus === filter
      return matchesTerm && matchesStatus
    })
  }, [filter, inspections, search])

  async function onCreated(created) {
    await cacheAssignments(user.id, [created])
    await load()
  }

  return (
    <>
      <PageHeader
        eyebrow={isSupervisor ? 'Operations' : 'Field work'}
        title={isSupervisor ? 'Inspections' : 'My inspections'}
        description={isSupervisor ? 'Assign work, monitor progress and review submissions.' : 'Open an assignment to complete its checklist and record observations.'}
        actions={isSupervisor && (
          <button type="button" className="btn-primary" onClick={() => setDialogOpen(true)} disabled={!online || offlineOnly}>
            <Plus size={16} /> New assignment
          </button>
        )}
      />
      {error && <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><AlertCircle size={15} />{error}</div>}
      {isSupervisor && (!online || offlineOnly) && (
        <div className="mb-4 rounded-lg bg-slate-100 px-4 py-3 text-xs text-slate-600">Assignments require a live server connection. Existing records remain available offline.</div>
      )}
      <section className="surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-[320px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="field !py-2 !pl-9 text-xs" placeholder="Search title, site or inspector" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <select className="field !w-auto !py-2 text-xs" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter inspections by status">
            <option value="all">All statuses</option>
            <option value="assigned">Assigned</option>
            <option value="in_progress">In progress</option>
            <option value="submitted">Awaiting review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Correction requested</option>
            <option value="pending">Pending sync</option>
            <option value="failed">Sync failed</option>
            <option value="conflict">Conflict</option>
          </select>
        </div>
        <div className="hidden grid-cols-[minmax(220px,1.3fr)_minmax(150px,1fr)_minmax(125px,0.7fr)_minmax(130px,0.8fr)_100px] gap-3 bg-slate-50 px-5 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-400 md:grid">
          <span>Inspection</span><span>Site / inspector</span><span>Status</span><span>Updated</span><span />
        </div>
        {filtered.length ? (
          <div className="divide-y divide-slate-100">
            {filtered.map((inspection) => (
              <div key={inspection.id} className="grid gap-2 px-4 py-4 hover:bg-slate-50/60 sm:px-5 md:grid-cols-[minmax(220px,1.3fr)_minmax(150px,1fr)_minmax(125px,0.7fr)_minmax(130px,0.8fr)_100px] md:items-center md:gap-3">
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-slate-800">{inspection.title}</div>
                  <div className="mt-1 text-[10px] text-slate-400">{inspection.id.slice(0, 8).toUpperCase()}</div>
                </div>
                <div className="min-w-0 text-[11px] text-slate-600">
                  <div className="truncate font-semibold">{inspection.siteName || 'Site'}</div>
                  <div className="mt-1 truncate text-slate-400">{isSupervisor ? inspection.assigneeName : 'Assigned to you'}</div>
                </div>
                <div className="flex gap-2">
                  <StatusBadge status={inspection.status} />
                  {inspection.syncStatus !== 'synced' && <StatusBadge status={inspection.syncStatus} />}
                </div>
                <div className="text-[11px] text-slate-500">{new Date(inspection.updatedAt || inspection.localUpdatedAt).toLocaleString()}</div>
                <Link className="text-xs font-bold text-[#315dcc] hover:text-blue-800 md:text-right" to={`/inspections/${inspection.id}`}>Open →</Link>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-14 text-center">
            <div className="text-sm font-semibold text-slate-700">No matching inspections</div>
            <p className="mt-1 text-xs text-slate-500">{search || filter !== 'all' ? 'Try another search or status filter.' : 'Assignments will appear here when available.'}</p>
          </div>
        )}
      </section>
      {dialogOpen && <AssignmentDialog onClose={() => setDialogOpen(false)} onCreated={onCreated} />}
    </>
  )
}
