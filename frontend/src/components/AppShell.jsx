import {
  Activity,
  ClipboardCheck,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useSync } from '../offline/SyncContext'

const staffLinks = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/inspections', label: 'My inspections', icon: ClipboardCheck },
  { to: '/sync', label: 'Sync history', icon: Activity },
]

const supervisorLinks = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/inspections', label: 'Inspections', icon: ClipboardCheck },
  { to: '/sites', label: 'Sites', icon: MapPin },
  { to: '/team', label: 'Staff & users', icon: Users },
  { to: '/templates', label: 'Form templates', icon: FileText },
  { to: '/sync', label: 'Synchronization', icon: Activity },
  { to: '/audit', label: 'Audit trail', icon: ShieldCheck },
]

function statusLabel(status, online, pending) {
  if (!online) return pending ? `Offline · ${pending} saved` : 'Offline'
  if (status === 'syncing') return 'Synchronizing'
  if (status === 'failed') return 'Sync needs attention'
  if (status === 'conflict') return 'Conflict review'
  if (status === 'reauthentication-required') return 'Sign in to sync'
  if (status === 'complete') return 'Sync complete'
  return pending ? `${pending} changes pending` : 'Online'
}

export default function AppShell() {
  const { user, isSupervisor, offlineOnly, needsReauthentication, logout } = useAuth()
  const { online, status, pending, lastSyncedAt, message, syncNow } = useSync()
  const navigate = useNavigate()
  const location = useLocation()
  const links = isSupervisor ? supervisorLinks : staffLinks
  const initial = user?.full_name?.trim()?.[0]?.toUpperCase() || 'U'

  async function handleLogout() {
    const result = await logout()
    navigate('/login', {
      replace: true,
      state: { logoutWarning: !result.serverRevoked },
    })
  }

  return (
    <div className="min-h-screen bg-[#f6f7f9] text-slate-800">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] border-r border-slate-200 bg-white lg:flex lg:flex-col">
        <div className="flex h-[76px] items-center gap-3 border-b border-slate-100 px-6">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#315dcc] text-white">
            <ClipboardCheck size={21} strokeWidth={2.2} />
          </div>
          <div>
            <div className="text-[14px] font-bold tracking-tight text-slate-900">Fieldline</div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Inspection system</div>
          </div>
        </div>
        <div className="px-4 pt-6">
          <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.15em] text-slate-400">Workspace</div>
          <nav className="space-y-1">
            {links.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-semibold transition ${
                    isActive
                      ? 'bg-blue-50 text-[#315dcc]'
                      : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                  }`
                }
              >
                <Icon size={17} strokeWidth={1.9} />
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="mt-auto border-t border-slate-100 p-4">
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <div className="grid h-9 w-9 place-items-center rounded-full bg-[#dce7ff] text-sm font-bold text-[#315dcc]">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-slate-800">{user?.full_name}</div>
              <div className="mt-0.5 text-[10px] font-medium capitalize text-slate-500">{user?.role}</div>
            </div>
            <button type="button" className="btn-quiet !p-2" onClick={handleLogout} title="Sign out" aria-label="Sign out">
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="flex min-h-[76px] items-center justify-between gap-4 px-4 sm:px-7">
            <div className="flex min-w-0 items-center gap-3">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#315dcc] text-white lg:hidden">
                <ClipboardCheck size={19} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-slate-900">
                  {location.pathname === '/' ? 'Operations overview' : 'Field operations'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {isSupervisor ? 'Supervisor workspace' : 'Inspector workspace'}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-4">
              <div className="hidden items-center gap-2 sm:flex">
                {online ? <Wifi size={14} className="text-emerald-600" /> : <WifiOff size={14} className="text-amber-600" />}
                <span className={`text-xs font-semibold ${online ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {statusLabel(status, online, pending)}
                </span>
              </div>
              <button
                type="button"
                className="btn-primary !px-3 !py-2"
                onClick={syncNow}
                disabled={!online || status === 'syncing'}
              >
                <RefreshCw size={14} className={status === 'syncing' ? 'animate-spin' : ''} />
                <span className="hidden sm:inline">{status === 'syncing' ? 'Syncing' : 'Sync now'}</span>
              </button>
              <div className="hidden text-right xl:block">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Last sync</div>
                <div className="text-[11px] font-medium text-slate-600">
                  {lastSyncedAt ? lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                </div>
              </div>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto border-t border-slate-100 px-3 py-2 lg:hidden">
            {links.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${
                    isActive ? 'bg-blue-50 text-[#315dcc]' : 'text-slate-500'
                  }`
                }
              >
                <Icon size={14} />
                {label}
              </NavLink>
            ))}
            <button type="button" onClick={handleLogout} className="btn-quiet ml-auto shrink-0 !px-3 !py-2 text-xs">
              Sign out
            </button>
          </nav>
        </header>

        {(offlineOnly || needsReauthentication) && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900 sm:px-7">
            You are working from this device&apos;s cached account. Changes stay local until you sign in again.
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="ml-2 font-bold underline underline-offset-2"
            >
              Sign in
            </button>
          </div>
        )}
        {(!online || message) && (
          <div className={`px-4 py-2.5 text-xs sm:px-7 ${online ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-900'}`}>
            {message || 'You are offline. Drafts are stored on this device and will sync when reconnected.'}
          </div>
        )}

        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-7 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
