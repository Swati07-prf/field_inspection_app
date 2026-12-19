import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import { rememberIdentity, restoreIdentity, retryAfterReauthentication } from '../offline/database'

const AuthContext = createContext(null)
const TOKEN_KEY = 'fieldInspectionToken'
const USER_KEY = 'fieldInspectionUserId'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [offlineOnly, setOfflineOnly] = useState(false)
  const [needsReauthentication, setNeedsReauthentication] = useState(false)

  const restoreOfflineUser = useCallback(async () => {
    const userId = localStorage.getItem(USER_KEY)
    const identity = await restoreIdentity(userId)
    if (!identity) return false
    setUser({
      id: identity.userId,
      full_name: identity.fullName,
      email: identity.email,
      role: identity.role,
    })
    setOfflineOnly(true)
    return true
  }, [])

  const establishSession = useCallback(async (profile) => {
    const identity = await rememberIdentity(profile)
    await retryAfterReauthentication(profile.id)
    setUser({
      id: identity.userId,
      full_name: identity.fullName,
      email: identity.email,
      role: identity.role,
    })
    setOfflineOnly(false)
    setNeedsReauthentication(false)
  }, [])

  useEffect(() => {
    let active = true
    async function initialize() {
      const token = sessionStorage.getItem(TOKEN_KEY)
      if (token) {
        try {
          const { data } = await api.get('/api/auth/me')
          if (active) await establishSession(data)
        } catch (error) {
          if (!active) return
          if (error.response?.status === 401) {
            sessionStorage.removeItem(TOKEN_KEY)
            setNeedsReauthentication(true)
          }
          await restoreOfflineUser()
        }
      } else if (!navigator.onLine) {
        await restoreOfflineUser()
      }
      if (active) setLoading(false)
    }
    initialize().catch((error) => {
      console.error('Unable to restore the saved inspection session', error)
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [establishSession, restoreOfflineUser])

  useEffect(() => {
    const onExpired = async () => {
      sessionStorage.removeItem(TOKEN_KEY)
      setNeedsReauthentication(true)
      if (user) await restoreOfflineUser()
    }
    window.addEventListener('field-inspection:auth-expired', onExpired)
    return () => window.removeEventListener('field-inspection:auth-expired', onExpired)
  }, [restoreOfflineUser, user])

  const login = useCallback(async (credentials) => {
    const { data } = await api.post('/api/auth/login', credentials)
    sessionStorage.setItem(TOKEN_KEY, data.access_token)
    const profile = await api.get('/api/auth/me')
    await establishSession(profile.data)
    return profile.data
  }, [establishSession])

  const logout = useCallback(async () => {
    let serverRevoked = true
    if (sessionStorage.getItem(TOKEN_KEY) && navigator.onLine) {
      try {
        await api.post('/api/auth/logout')
      } catch {
        serverRevoked = false
      }
    } else if (sessionStorage.getItem(TOKEN_KEY)) {
      serverRevoked = false
    }
    sessionStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    setUser(null)
    setOfflineOnly(false)
    setNeedsReauthentication(false)
    return { serverRevoked }
  }, [])

  const value = useMemo(
    () => ({
      user,
      loading,
      offlineOnly,
      needsReauthentication,
      hasToken: Boolean(sessionStorage.getItem(TOKEN_KEY)),
      isSupervisor: user?.role === 'supervisor',
      login,
      logout,
      refreshProfile: async () => {
        const { data } = await api.get('/api/auth/me')
        await establishSession(data)
        return data
      },
    }),
    [user, loading, offlineOnly, needsReauthentication, login, logout, establishSession],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
