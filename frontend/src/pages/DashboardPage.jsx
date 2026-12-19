import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ArrowRight, CheckCircle2, ClipboardList, Clock3, MapPin, RotateCw, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import PageHeader from '../components/PageHeader'
import StatusBadge from '../components/StatusBadge'
import { cacheAssignments, getLocalInspections } from '../offline/database'
import { useSync } from '../offline/SyncContext'

function MetricCard({ label, value, note, icon: Icon, tone }) {
  return (
    <div className="surface min-w-0 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-slate-500">{label}</div>
          <div className="mt-2 text-[28px] font-bold leading-none tracking-tight text-slate-900">{value}</div>
        </div>
        <div className={`grid h-9 w-9 place-items-center rounded-lg ${tone}`}>
          <Icon size={17} />
        </div>
      </div>
      <div className="mt-3 text-[11px] text-slate-400">{note}</div>
    </div>
  )
}

export default function DashboardPage() {
  const { user, isSupervisor, hasToken, offlineOnly } = useAuth()
  const { online, status, pending, syncNow } = useSync()
  const [inspections, setInspections] = useState([])
  const [staffCount, setStaffCount] = useState(null)
  const [apiStats, setApiStats] = useState(null)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (hasToken && !offlineOnly && navigator.onLine) {
      try {
        const [inspectionResponse, statsResponse] = await Promise.all([
          api.get('/api/inspections'),
          api.get('/api/dashboard'),
        ])
        setApiStats(statsResponse.data)
        if (isSupervisor) {
          const usersResponse = await api.get('/api/users')
          setStaffCount(usersResponse.data.filter((person) => person.role === 'staff').length)
        }
        await cacheAssignments(user.id, inspectionResponse.data)
        setError('')
      } catch (requestError) {
        if (requestError.response?.status !== 401) setError(getErrorMessage(requestError))
      }
    }
    setInspections(await getLocalInspections(user.id))
  }, [hasToken, isSupervisor, offlineOnly, user.id])

  useEffect(() => {
    refresh()
  }, [refresh, status])

  const counts = useMemo(() => {
    if (apiStats) return apiStats
    const count = (state) => inspections.filter((inspection) => inspection.status === state).length
    return {
      total_inspections: inspections.length,
      assigned: count('assigned'),
      in_progress: count('in_progress'),
      submitted: count('submitted'),
      approved: count('approved'),
      rejected: count('rejected'),
    }
  }, [apiStats, inspections])

  const metrics = isSupervisor
    ? [
        { label: 'Total inspections', value: counts.total_inspections, note: 'Active inspection records', icon: ClipboardList, tone: 'bg-blue-50 text-blue-700' },
        { label: 'Total staff', value: staffCount ?? '—', note: 'Inspector accounts', icon: Users, tone: 'bg-slate-100 text-slate-700' },
        { label: 'Assigned', value: counts.assigned, note: 'Waiting to be started', icon: Users, tone: 'bg-violet-50 text-violet-700' },
        { label: 'In progress', value: counts.in_progress, note: 'Currently in the field', icon: Clock3, tone: 'bg-amber-50 text-amber-700' },
        { label: 'Awaiting review', value: counts.submitted, note: 'Submitted by staff', icon: Activity, tone: 'bg-sky-50 text-sky-700' },
        { label: 'Completed', value: counts.approved, note: 'Reviewed and accepted', icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-700' },
        { label: 'Rejected', value: counts.rejected, note: 'Returned for corrections', icon: RotateCw, tone: 'bg-rose-50 text-rose-700' },
      ]
    : [
        { label: 'My assignments', value: counts.total_inspections, note: 'Assigned to your account', icon: ClipboardList, tone: 'bg-blue-50 text-blue-700' },
        { label: 'Pending', value: counts.assigned, note: 'Ready to start', icon: Clock3, tone: 'bg-violet-50 text-violet-700' },
        { label: 'In progress', value: counts.in_progress, note: 'Saved drafts included', icon: Activity, tone: 'bg-amber-50 text-amber-700' },
        { label: 'Needs correction', value: counts.rejected, note: 'Review notes from supervisor', icon: RotateCw, tone: 'bg-rose-50 text-rose-700' },
        { label: 'Completed', value: counts.approved, note: 'Approved inspections', icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-700' },
        { label: 'Offline records', value: inspections.filter((item) => item.syncStatus !== 'synced').length, note: `${pending} changes waiting to sync`, icon: MapPin, tone: 'bg-slate-100 text-slate-700' },
      ]

  return (
    <>
      <PageHeader
        eyebrow={new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        title={`Good day, ${user.full_name.split(' ')[0]}`}
        description={isSupervisor ? 'Here is the current picture across your field teams.' : 'Your assigned work and field progress at a glance.'}
        actions={
          pending > 0 && (
            <button type="button" className="btn-secondary" onClick={syncNow} disabled={!online || status === 'syncing'}>
              <RotateCw size={15} className={status === 'syncing' ? 'animate-spin' : ''} />
              Sync {pending} change{pending === 1 ? '' : 's'}
            </button>
          )
        }
      />
      {error && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{error}</div>}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {metrics.map((metric) => <MetricCard key={metric.label} {...metric} />)}
      </section>

      <div className="mt-6 grid gap-5 xl:grid-cols-[1.65fr_0.85fr]">
        <section className="surface overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">{isSupervisor ? 'Recent inspection activity' : 'Your recent inspections'}</h2>
              <p className="mt-1 text-[11px] text-slate-500">The latest records available to this account</p>
            </div>
            <Link to="/inspections" className="inline-flex items-center gap-1 text-xs font-bold text-[#315dcc] hover:text-blue-800">
              View all <ArrowRight size={14} />
            </Link>
          </div>
          {inspections.length ? (
            <div className="divide-y divide-slate-100">
              {inspections.slice(0, 6).map((inspection) => (
                <Link
                  key={inspection.id}
                  to={`/inspections/${inspection.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-800">{inspection.title}</div>
                    <div className="mt-1 truncate text-[11px] text-slate-500">
                      {inspection.siteName || 'Field site'}{isSupervisor && inspection.assigneeName ? ` · ${inspection.assigneeName}` : ''}
                    </div>
                  </div>
                  <StatusBadge status={inspection.syncStatus !== 'synced' ? inspection.syncStatus : inspection.status} />
                </Link>
              ))}
            </div>
          ) : (
            <div className="px-5 py-12 text-center">
              <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-slate-50 text-slate-400"><ClipboardList size={20} /></div>
              <div className="mt-3 text-sm font-semibold text-slate-700">No inspections yet</div>
              <div className="mt-1 text-xs text-slate-500">{isSupervisor ? 'Create a site and assign an inspection to get started.' : 'Your supervisor will assign inspections here.'}</div>
            </div>
          )}
        </section>

        <section className="space-y-4">
          <div className="surface p-5">
            <div className="flex items-center gap-3">
              <div className={`grid h-10 w-10 place-items-center rounded-xl ${online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                {online ? <Activity size={18} /> : <MapPin size={18} />}
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">{online ? 'Connection available' : 'Working offline'}</div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {pending ? `${pending} local change${pending === 1 ? '' : 's'} awaiting synchronization` : 'Your local workspace is up to date'}
                </div>
              </div>
            </div>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full transition-all ${pending ? 'w-2/3 bg-amber-400' : 'w-full bg-emerald-500'}`} />
            </div>
            <div className="mt-3 flex items-center justify-between text-[10px] font-medium text-slate-400">
              <span>{status === 'syncing' ? 'Uploading protected changes…' : online ? 'Automatic sync is enabled' : 'Saved on this device'}</span>
              {online && pending > 0 && <button type="button" onClick={syncNow} className="font-bold text-[#315dcc]">Sync now</button>}
            </div>
          </div>
          <div className="rounded-xl bg-[#162544] p-5 text-white">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-blue-200">{isSupervisor ? 'Supervisor tools' : 'Field tip'}</div>
            <div className="mt-2 text-sm font-bold">{isSupervisor ? 'Keep the team moving' : 'Your work is protected'}</div>
            <p className="mt-1.5 text-xs leading-5 text-slate-300">
              {isSupervisor
                ? 'Review submitted inspections and resolve synchronization conflicts from your workspace.'
                : 'Drafts and checklist responses remain on this device while you are offline. Sign in again before uploading if your session expires.'}
            </p>
            <Link to={isSupervisor ? '/sync' : '/inspections'} className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-blue-200 hover:text-white">
              {isSupervisor ? 'Open synchronization' : 'Open my inspections'} <ArrowRight size={14} />
            </Link>
          </div>
        </section>
      </div>
    </>
  )
}
