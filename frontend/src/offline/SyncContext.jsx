import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { cacheAssignments, cacheTemplates, getPendingCount } from './database'
import { requestBackgroundSync, synchronize } from './syncService'

const SyncContext = createContext(null)

export function SyncProvider({ children }) {
  const { user, loading: authLoading, hasToken, offlineOnly } = useAuth()
  const [online, setOnline] = useState(navigator.onLine)
  const [status, setStatus] = useState(navigator.onLine ? 'online' : 'offline')
  const [pending, setPending] = useState(0)
  const [lastSyncedAt, setLastSyncedAt] = useState(null)
  const [message, setMessage] = useState('')

  const updatePending = useCallback(async () => {
    if (!user?.id) {
      setPending(0)
      return 0
    }
    const count = await getPendingCount(user.id)
    setPending(count)
    return count
  }, [user?.id])

  const refreshAssignments = useCallback(async () => {
    if (!user || !hasToken || offlineOnly || !navigator.onLine) return
    try {
      const [inspections, templates] = await Promise.all([
        api.get('/api/inspections'),
        api.get('/api/templates'),
      ])
      await cacheAssignments(user.id, inspections.data)
      await cacheTemplates(user.id, templates.data)
      await updatePending()
    } catch (error) {
      if (error.response?.status !== 401) {
        setMessage('Server unavailable. Showing saved inspections; local work remains safe.')
        if (navigator.onLine) setStatus('failed')
      }
    }
  }, [hasToken, offlineOnly, updatePending, user])

  const syncNow = useCallback(async () => {
    if (!user) return
    if (!hasToken || offlineOnly) {
      setStatus('reauthentication-required')
      setMessage('Sign in again before pending changes can be uploaded. Local data is preserved.')
      await updatePending()
      return
    }
    if (!navigator.onLine) {
      setOnline(false)
      setStatus('offline')
      setMessage('Offline. Changes are saved on this device.')
      await updatePending()
      return
    }
    setStatus('syncing')
    setMessage('')
    const result = await synchronize(user.id)
    setStatus(result.state)
    setPending(result.pending ?? await updatePending())
    if (result.state === 'complete') {
      setLastSyncedAt(new Date())
      setMessage(result.attempted ? 'All pending changes are synchronized.' : 'Everything is up to date.')
    } else if (result.state === 'conflict') {
      setMessage('A change conflict needs supervisor review. Your local version is preserved.')
    } else if (result.state === 'failed') {
      setMessage(`${result.failed || 0} item(s) could not be synchronized. They will be retried automatically.`)
    } else if (result.state === 'reauthentication-required') {
      setMessage('Sign in again before pending changes can be uploaded. Local data is preserved.')
    }
    if (result.pending > 0) requestBackgroundSync().catch((error) => console.warn('Background sync unavailable', error))
  }, [hasToken, offlineOnly, updatePending, user])

  useEffect(() => {
    if (authLoading || !user) return
    updatePending()
    refreshAssignments().finally(() => {
      if (navigator.onLine && hasToken && !offlineOnly) syncNow()
    })
  }, [authLoading, hasToken, offlineOnly, refreshAssignments, syncNow, updatePending, user])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      setStatus('online')
      setMessage('')
      refreshAssignments().finally(syncNow)
    }
    const onOffline = () => {
      setOnline(false)
      setStatus('offline')
      setMessage('Offline. Changes are saved on this device.')
      updatePending()
    }
    const onWorkerMessage = (event) => {
      if (event.data?.type === 'FIELD_INSPECTION_SYNC_REQUEST') syncNow()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage)
    const timer = window.setInterval(() => {
      updatePending()
      if (navigator.onLine && hasToken && !offlineOnly) syncNow()
    }, 30000)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage)
      window.clearInterval(timer)
    }
  }, [hasToken, offlineOnly, refreshAssignments, syncNow, updatePending])

  const value = useMemo(
    () => ({ online, status, pending, lastSyncedAt, message, syncNow, refreshAssignments }),
    [online, status, pending, lastSyncedAt, message, syncNow, refreshAssignments],
  )

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>
}

export function useSync() {
  const context = useContext(SyncContext)
  if (!context) throw new Error('useSync must be used within SyncProvider')
  return context
}
