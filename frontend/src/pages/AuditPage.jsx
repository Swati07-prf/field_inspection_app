import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'
import PageHeader from '../components/PageHeader'

export default function AuditPage() {
  const [entries, setEntries] = useState([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/audit-logs?limit=100')
      setEntries(data)
      setError('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }, [])

  useEffect(() => { load() }, [load])

  return (
    <>
      <PageHeader eyebrow="Governance" title="Audit trail" description="Review important account, inspection workflow and synchronization events." />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      <section className="surface overflow-hidden">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-50 text-violet-700"><ShieldCheck size={16} /></div>
          <div><h2 className="text-sm font-bold text-slate-900">Recent audit events</h2><p className="mt-1 text-[11px] text-slate-500">Latest 100 recorded changes</p></div>
        </div>
        <div className="divide-y divide-slate-100">
          {entries.map((entry) => (
            <div key={entry.id} className="grid gap-2 px-5 py-3.5 sm:grid-cols-[minmax(160px,0.8fr)_minmax(200px,1fr)_minmax(120px,0.6fr)_minmax(150px,0.8fr)] sm:items-center">
              <div className="text-xs font-bold text-slate-800">{entry.action.replaceAll('_', ' ')}</div>
              <div className="truncate font-mono text-[10px] text-slate-500">{entry.entity_type} · {entry.entity_id}</div>
              <div className="truncate text-[10px] text-slate-400">{entry.actor_id || 'System'}</div>
              <div className="text-[10px] text-slate-500">{new Date(entry.created_at).toLocaleString()}</div>
            </div>
          ))}
          {!entries.length && <div className="px-5 py-10 text-center text-xs text-slate-500">No audit activity is available.</div>}
        </div>
      </section>
    </>
  )
}
