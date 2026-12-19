import { useCallback, useEffect, useState } from 'react'
import { MapPin, Plus, ToggleLeft, ToggleRight } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'
import PageHeader from '../components/PageHeader'
import { useSync } from '../offline/SyncContext'

export default function SitesPage() {
  const { online } = useSync()
  const [sites, setSites] = useState([])
  const [form, setForm] = useState({ name: '', address: '', description: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/sites?include_inactive=true')
      setSites(data)
      setError('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function createSite(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.post('/api/sites', form)
      setForm({ name: '', address: '', description: '' })
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function toggleSite(site) {
    try {
      await api.patch(`/api/sites/${site.id}`, { is_active: !site.is_active })
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Inspection sites" description="Manage locations available for new inspection assignments." />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.65fr)]">
        <section className="surface overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-bold text-slate-900">Managed locations</h2>
            <p className="mt-1 text-[11px] text-slate-500">{sites.length} site{sites.length === 1 ? '' : 's'} in the directory</p>
          </div>
          <div className="divide-y divide-slate-100">
            {sites.map((site) => (
              <div key={site.id} className="flex items-center gap-3 px-5 py-4">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><MapPin size={17} /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-slate-800">{site.name}</div>
                  <div className="mt-1 truncate text-[11px] text-slate-500">{site.address}</div>
                  {site.description && <div className="mt-1 line-clamp-1 text-[10px] text-slate-400">{site.description}</div>}
                </div>
                <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${site.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {site.is_active ? 'Active' : 'Inactive'}
                </span>
                <button type="button" className="btn-quiet !p-2" onClick={() => toggleSite(site)} title={site.is_active ? 'Deactivate site' : 'Activate site'} disabled={!online}>
                  {site.is_active ? <ToggleRight size={19} className="text-emerald-600" /> : <ToggleLeft size={19} />}
                </button>
              </div>
            ))}
            {!sites.length && <div className="px-5 py-12 text-center text-xs text-slate-500">No sites have been created yet.</div>}
          </div>
        </section>

        <form className="surface p-5" onSubmit={createSite}>
          <div className="mb-5">
            <h2 className="text-sm font-bold text-slate-900">Add a site</h2>
            <p className="mt-1 text-[11px] text-slate-500">New sites can be selected in assignments.</p>
          </div>
          <div className="space-y-4">
            <label className="block text-xs font-semibold text-slate-700">Site name
              <input className="field mt-2" required minLength="2" maxLength="160" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="North pump station" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Address
              <input className="field mt-2" required minLength="3" maxLength="500" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Address or location description" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Description <span className="font-normal text-slate-400">Optional</span>
              <textarea className="field mt-2 min-h-24 resize-y" maxLength="4000" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Access notes, safety guidance…" />
            </label>
            <button type="submit" className="btn-primary w-full" disabled={busy || !online}><Plus size={15} />{busy ? 'Saving…' : 'Create site'}</button>
          </div>
        </form>
      </div>
    </>
  )
}
