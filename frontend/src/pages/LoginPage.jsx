import { useState } from 'react'
import { ArrowRight, ClipboardCheck, Eye, EyeOff, ShieldCheck, Wifi, WifiOff } from 'lucide-react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { getErrorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'

export default function LoginPage() {
  const { user, offlineOnly, needsReauthentication, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [online] = useState(navigator.onLine)

  if (user && !offlineOnly && !needsReauthentication) return <Navigate to="/" replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await login({ email, password })
      navigate(location.state?.from || '/', { replace: true })
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Check your email and password, then try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden bg-[#101c35] px-12 py-10 text-white lg:flex lg:flex-col lg:justify-between xl:px-20">
        <div className="absolute -right-32 top-20 h-96 w-96 rounded-full border border-white/10" />
        <div className="absolute -right-12 top-40 h-64 w-64 rounded-full border border-white/10" />
        <div className="absolute bottom-[-200px] left-[-120px] h-[520px] w-[520px] rounded-full bg-blue-500/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#4c78ed]">
            <ClipboardCheck size={22} />
          </div>
          <div className="text-lg font-bold tracking-tight">Fieldline</div>
        </div>
        <div className="relative max-w-[540px] pb-10">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-blue-100">
            <ShieldCheck size={14} /> Built for the field, ready offline
          </div>
          <h1 className="max-w-[530px] text-[42px] font-semibold leading-[1.12] tracking-[-0.04em] xl:text-[52px]">
            Reliable inspections, wherever the work takes you.
          </h1>
          <p className="mt-5 max-w-[430px] text-sm leading-7 text-slate-300">
            Keep assignments, checklist answers and evidence close at hand. Your work is saved locally and safely synchronized when connectivity returns.
          </p>
          <div className="mt-9 flex items-center gap-2 text-xs text-slate-300">
            {online ? <Wifi size={15} className="text-emerald-300" /> : <WifiOff size={15} className="text-amber-300" />}
            {online ? 'Connected to network' : 'Offline · sign in after reconnecting'}
          </div>
        </div>
        <div className="relative flex items-center justify-between text-[10px] text-slate-400">
          <span>FIELD INSPECTION MANAGEMENT</span>
          <span>SECURE ACCESS</span>
        </div>
      </section>

      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-[390px]">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#315dcc] text-white">
              <ClipboardCheck size={21} />
            </div>
            <span className="font-bold text-slate-900">Fieldline</span>
          </div>
          <div className="mb-8">
            <div className="text-xs font-bold uppercase tracking-[0.15em] text-[#315dcc]">Welcome back</div>
            <h2 className="mt-2 text-[28px] font-bold tracking-tight text-slate-900">Sign in to your workspace</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">Use the account assigned by your supervisor.</p>
          </div>
          {location.state?.logoutWarning && (
            <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
              You were signed out on this device, but the server could not revoke the token. Sign out again once connected.
            </div>
          )}
          {error && (
            <div role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-800">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-5">
            <label className="block">
              <span className="mb-2 block text-xs font-semibold text-slate-700">Email address</span>
              <input
                className="field"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
                required
              />
            </label>
            <label className="block">
              <span className="mb-2 block text-xs font-semibold text-slate-700">Password</span>
              <span className="relative block">
                <input
                  className="field pr-11"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  required
                />
                <button
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-400 hover:bg-slate-50"
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
            <button className="btn-primary mt-2 w-full !py-3" type="submit" disabled={busy || !online}>
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy && <ArrowRight size={16} />}
            </button>
            {!online && (
              <p className="text-center text-xs leading-5 text-amber-700">
                New sign-ins need a connection. Previously loaded work remains saved on this device.
              </p>
            )}
          </form>
          <div className="mt-10 border-t border-slate-100 pt-5 text-center text-[11px] text-slate-400">
            Need access? Contact your system supervisor.
          </div>
        </div>
      </section>
    </div>
  )
}
