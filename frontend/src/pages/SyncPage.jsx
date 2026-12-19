import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Clock3, RefreshCw, ShieldCheck, Wifi, WifiOff } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import PageHeader from '../components/PageHeader'
import StatusBadge from '../components/StatusBadge'
import { getLocalConflicts, localDb } from '../offline/database'
import { useSync } from '../offline/SyncContext'

export default function SyncPage() {
  const { user, isSupervisor, hasToken, offlineOnly } = useAuth()
  const { online, status, pending, syncNow } = useSync()
  const [history, setHistory] = useState([])
  const [conflicts, setConflicts] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const localOperations = await localDb.outbox
      .where('ownerId')
      .equals(user.id)
      .reverse()
      .sortBy('createdAt')
    const localConflicts = await getLocalConflicts(user.id)
    if (isSupervisor && hasToken && !offlineOnly && navigator.onLine) {
      try {
        const [historyResponse, conflictsResponse] = await Promise.all([
          api.get('/api/sync/history?limit=100'),
          api.get('/api/sync/conflicts'),
        ])
        setHistory(historyResponse.data)
        setConflicts(conflictsResponse.data)
        setError('')
        return
      } catch (requestError) {
        setError(getErrorMessage(requestError))
      }
    } else if (hasToken && !offlineOnly && navigator.onLine) {
      try {
        const { data } = await api.get('/api/sync/history?limit=100')
        setHistory(data)
      } catch (requestError) {
        if (requestError.response?.status !== 401) setError(getErrorMessage(requestError))
      }
    }
    setHistory(localOperations.map((operation) => ({
      operation_id: operation.operationId,
      inspection_id: operation.inspectionId,
      status: operation.status,
      detail: operation.error ? { error: operation.error } : {},
      created_at: new Date(operation.createdAt).toISOString(),
    })))
    setConflicts(localConflicts.map((operation) => ({
      operation_id: operation.operationId,
      inspection_id: operation.inspectionId,
      inspection_title: 'Inspection update',
      server_version: operation.result?.server_version,
      server_record: operation.result?.server_record,
      submitted_payload: operation.payload,
      created_at: new Date(operation.createdAt).toISOString(),
      local: true,
    })))
  }, [hasToken, isSupervisor, offlineOnly, user.id])

  useEffect(() => { load() }, [load, status])

  async function resolve(conflict, choice) {
    setBusy(conflict.operation_id)
    setError('')
    setNotice('')
    try {
      await api.post(`/api/sync/operations/${conflict.operation_id}/resolve`, {
        choice,
        expected_version: conflict.server_version,
      })
      setNotice(choice === 'server' ? 'The server version was retained.' : 'The inspector’s saved changes were applied.')
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Data integrity"
        title={isSupervisor ? 'Synchronization & conflicts' : 'Synchronization'}
        description={isSupervisor ? 'Review activity across the team and resolve updates that changed on the server.' : 'Track your device outbox and the status of each protected update.'}
        actions={<button type="button" className="btn-secondary" onClick={syncNow} disabled={!online || status === 'syncing'}><RefreshCw size={15} className={status === 'syncing' ? 'animate-spin' : ''} />Sync now</button>}
      />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">{notice}</div>}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="surface flex items-center gap-3 p-4">
          <div className={`grid h-9 w-9 place-items-center rounded-lg ${online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{online ? <Wifi size={16} /> : <WifiOff size={16} />}</div>
          <div><div className="text-[11px] text-slate-500">Network</div><div className="mt-1 text-xs font-bold capitalize text-slate-800">{online ? 'Online' : 'Offline'}</div></div>
        </div>
        <div className="surface flex items-center gap-3 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-blue-700"><Clock3 size={16} /></div>
          <div><div className="text-[11px] text-slate-500">Local outbox</div><div className="mt-1 text-xs font-bold text-slate-800">{pending} pending item{pending === 1 ? '' : 's'}</div></div>
        </div>
        <div className="surface flex items-center gap-3 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-50 text-violet-700"><ShieldCheck size={16} /></div>
          <div><div className="text-[11px] text-slate-500">Sync state</div><div className="mt-1 text-xs font-bold capitalize text-slate-800">{status.replaceAll('-', ' ')}</div></div>
        </div>
      </div>

      {isSupervisor && (
        <section className="surface mb-5 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Conflicts requiring review</h2>
              <p className="mt-1 text-[11px] text-slate-500">Choose whether to retain the server record or accept the inspector&apos;s queued changes.</p>
            </div>
            <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-rose-700">{conflicts.length} open</span>
          </div>
          {conflicts.length ? (
            <div className="divide-y divide-slate-100">
              {conflicts.map((conflict) => (
                <article key={conflict.operation_id} className="p-5">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900"><AlertTriangle size={15} className="text-rose-600" />{conflict.inspection_title}</div>
                      <div className="mt-1 text-[11px] text-slate-500">{conflict.user_name || 'Inspector'} · server version {conflict.server_version} · {new Date(conflict.created_at).toLocaleString()}</div>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" className="btn-secondary !py-2 text-[11px]" onClick={() => resolve(conflict, 'server')} disabled={!online || Boolean(busy)}><Check size={13} />Keep server</button>
                      <button type="button" className="btn-primary !py-2 text-[11px]" onClick={() => resolve(conflict, 'client')} disabled={!online || Boolean(busy)}>{busy === conflict.operation_id ? 'Applying…' : 'Keep inspector changes'}</button>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Current server version</div>
                      <div className="whitespace-pre-wrap text-xs leading-5 text-slate-700">{conflict.server_record?.observations || 'No server observations recorded.'}</div>
                    </div>
                    <div className="rounded-lg bg-blue-50/60 p-3">
                      <div className="mb-2 text-[10px] font-bold uppercase tracking-wide text-blue-500">Inspector&apos;s local update</div>
                      <div className="whitespace-pre-wrap text-xs leading-5 text-slate-700">{conflict.submitted_payload?.observations || 'No local observations recorded.'}</div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="px-5 py-8 text-center text-xs text-slate-500">No conflicts need review.</div>}
        </section>
      )}

      <section className="surface overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-bold text-slate-900">Recent synchronization activity</h2>
          <p className="mt-1 text-[11px] text-slate-500">Operation identifiers make safe retries idempotent.</p>
        </div>
        <div className="divide-y divide-slate-100">
          {history.map((item, index) => (
            <div key={`${item.operation_id}-${index}`} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[10px] text-slate-600">{item.operation_id}</div>
                <div className="mt-1 text-[10px] text-slate-400">{item.inspection_id ? `Inspection ${item.inspection_id.slice(0, 8)}` : 'Attachment / local change'} · {new Date(item.created_at).toLocaleString()}</div>
                {item.detail?.error && <div className="mt-1 text-[10px] text-rose-600">{typeof item.detail.error === 'string' ? item.detail.error : JSON.stringify(item.detail.error)}</div>}
              </div>
              <StatusBadge status={item.status} />
            </div>
          ))}
          {!history.length && <div className="px-5 py-10 text-center text-xs text-slate-500">No synchronization operations have been recorded.</div>}
        </div>
      </section>
    </>
  )
}
