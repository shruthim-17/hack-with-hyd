import { lazy, Suspense, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { useAuth } from '@/app/authContext';
import { AuthProvider } from '@/app/AuthProvider';
import { createQueryClient } from '@/app/queryClient';
import { SocketProvider } from '@/app/SocketProvider';
import { AppShell } from '@/components/shell/app-shell';
import { PhoenixMark } from '@/components/shell/phoenix-mark';
import { SkeletonGrid } from '@/components/ui/skeleton';
import { useTheme } from '@/lib/theme';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const MonitoringPage = lazy(() => import('./pages/MonitoringPage'));
const IncidentsPage = lazy(() => import('./pages/IncidentsPage'));
const IncidentDetailsPage = lazy(() => import('./pages/IncidentDetailsPage'));
const InvestigationPage = lazy(() => import('./pages/InvestigationPage'));
const MemoryPage = lazy(() => import('./pages/MemoryPage'));
const SelfHealingPage = lazy(() => import('./pages/SelfHealingPage'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const StageModePage = lazy(() => import('./pages/StageModePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function FullScreenLoader() {
  return (
    <div className="grid min-h-full place-items-center" role="status" aria-label="Loading Phoenix">
      <PhoenixMark size={40} />
    </div>
  );
}

/** Route guard: waits for the refresh-cookie bootstrap, then redirects anonymous users to /login. */
function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

function ThemedToaster() {
  const [theme] = useTheme();
  return <Toaster theme={theme} position="bottom-right" closeButton richColors={false} />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<RequireAuth />}>
          <Route
            path="/stage"
            element={
              <Suspense fallback={<SkeletonGrid count={6} />}>
                <StageModePage />
              </Suspense>
            }
          />
          <Route element={<AppShell />}>
            <Route index element={<OverviewPage />} />
            <Route path="/monitoring" element={<MonitoringPage />} />
            <Route path="/incidents" element={<IncidentsPage />} />
            <Route path="/incidents/:id" element={<IncidentDetailsPage />} />
            <Route path="/investigation" element={<InvestigationPage />} />
            <Route path="/investigation/:id" element={<InvestigationPage />} />
            <Route path="/memory" element={<MemoryPage />} />
            <Route path="/self-healing" element={<SelfHealingPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/security" element={<Navigate to="/settings?tab=security" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}

export function Providers({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <SocketProvider>
          {children}
          <ThemedToaster />
        </SocketProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export function App() {
  const [client] = useState(createQueryClient);
  return (
    <Providers client={client}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  );
}
