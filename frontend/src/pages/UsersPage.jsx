import { useCallback, useEffect, useState } from 'react'
import { UserPlus, Users } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'
import PageHeader from '../components/PageHeader'
import { useAuth } from '../auth/AuthContext'
import { useSync } from '../offline/SyncContext'

const initialForm = { full_name: '', email: '', password: '', role: 'staff' }

export default function UsersPage() {
  const { user: currentUser } = useAuth()
  const { online } = useSync()
  const [users, setUsers] = useState([])
  const [form, setForm] = useState(initialForm)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/users')
      setUsers(data)
      setError('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function createUser(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.post('/api/users', form)
      setForm(initialForm)
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function toggleUser(person) {
    try {
      await api.patch(`/api/users/${person.id}`, { is_active: !person.is_active })
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }

  async function changeRole(person, role) {
    try {
      await api.patch(`/api/users/${person.id}`, { role })
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Staff & users" description="Create accounts, assign roles and manage access to the field workspace." />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(310px,0.65fr)]">
        <section className="surface overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Application accounts</h2>
              <p className="mt-1 text-[11px] text-slate-500">{users.length} user{users.length === 1 ? '' : 's'}</p>
            </div>
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-50 text-violet-700"><Users size={17} /></div>
          </div>
          <div className="divide-y divide-slate-100">
            {users.map((person) => (
              <div key={person.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{person.full_name[0]?.toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-slate-800">{person.full_name}{person.id === currentUser.id ? ' (you)' : ''}</div>
                  <div className="mt-1 truncate text-[11px] text-slate-500">{person.email}</div>
                </div>
                <select
                  className="field !w-auto !py-2 text-[11px]"
                  value={person.role}
                  onChange={(event) => changeRole(person, event.target.value)}
                  disabled={!online}
                  aria-label={`Role for ${person.full_name}`}
                >
                  <option value="staff">Staff</option>
                  <option value="supervisor">Supervisor</option>
                </select>
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${person.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {person.is_active ? 'Active' : 'Inactive'}
                </span>
                <button
                  type="button"
                  className="btn-secondary !px-3 !py-2 text-[11px]"
                  onClick={() => toggleUser(person)}
                  disabled={!online || person.id === currentUser.id}
                >
                  {person.is_active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            ))}
            {!users.length && <div className="px-5 py-12 text-center text-xs text-slate-500">No accounts are available.</div>}
          </div>
        </section>

        <form className="surface p-5" onSubmit={createUser}>
          <h2 className="text-sm font-bold text-slate-900">Create an account</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">Passwords must be at least 12 characters. Users can change them after sign-in in a later account-management release.</p>
          <div className="mt-5 space-y-4">
            <label className="block text-xs font-semibold text-slate-700">Full name
              <input className="field mt-2" required minLength="2" maxLength="160" value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Email
              <input className="field mt-2" type="email" autoComplete="off" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Temporary password
              <input className="field mt-2" type="password" autoComplete="new-password" minLength="12" maxLength="128" required value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Role
              <select className="field mt-2" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
                <option value="staff">Staff inspector</option>
                <option value="supervisor">Supervisor</option>
              </select>
            </label>
            <button type="submit" className="btn-primary w-full" disabled={busy || !online}><UserPlus size={15} />{busy ? 'Creating…' : 'Create user'}</button>
          </div>
        </form>
      </div>
    </>
  )
}
