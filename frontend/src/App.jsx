import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import AppShell from './components/AppShell'
import ProtectedRoute from './components/ProtectedRoute'
import { AuthProvider, useAuth } from './auth/AuthContext'
import { SyncProvider } from './offline/SyncContext'

const AuditPage = lazy(() => import('./pages/AuditPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const InspectionDetailPage = lazy(() => import('./pages/InspectionDetailPage'))
const InspectionsPage = lazy(() => import('./pages/InspectionsPage'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const SitesPage = lazy(() => import('./pages/SitesPage'))
const SyncPage = lazy(() => import('./pages/SyncPage'))
const TemplatesPage = lazy(() => import('./pages/TemplatesPage'))
const UsersPage = lazy(() => import('./pages/UsersPage'))

function GuestRoute() {
  const { user, loading, offlineOnly, needsReauthentication } = useAuth()
  if (loading) return <div className="grid min-h-screen place-items-center text-sm text-slate-500">Restoring your workspace…</div>
  return user && !offlineOnly && !needsReauthentication ? <Navigate to="/" replace /> : <LoginPage />
}

function NotFound() {
  return (
    <div className="surface mx-auto max-w-lg p-10 text-center">
      <div className="text-sm font-bold text-slate-900">Page not found</div>
      <p className="mt-2 text-xs text-slate-500">This workspace route does not exist.</p>
    </div>
  )
}

function RoutedApp() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SyncProvider>
          <Suspense fallback={<div className="grid min-h-screen place-items-center text-sm text-slate-500">Loading workspace…</div>}>
            <Routes>
              <Route path="/login" element={<GuestRoute />} />
              <Route element={<ProtectedRoute />}>
                <Route element={<AppShell />}>
                  <Route index element={<DashboardPage />} />
                  <Route path="inspections" element={<InspectionsPage />} />
                  <Route path="inspections/:inspectionId" element={<InspectionDetailPage />} />
                  <Route path="sync" element={<SyncPage />} />
                  <Route element={<ProtectedRoute roles={['supervisor']} />}>
                    <Route path="sites" element={<SitesPage />} />
                    <Route path="team" element={<UsersPage />} />
                    <Route path="templates" element={<TemplatesPage />} />
                    <Route path="audit" element={<AuditPage />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            </Routes>
          </Suspense>
        </SyncProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default function App() {
  return <RoutedApp />
}
