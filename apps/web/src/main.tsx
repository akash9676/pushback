import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { queryClient, useMe } from './api';
import { Shell } from './components/Shell';
import { ToastProvider, Skeleton } from './components/ui';
import { ItemSheetHost } from './components/ItemSheet';
import { Landing } from './pages/Landing';
import { Auth } from './pages/Auth';
import { Overview } from './pages/Overview';
import { Subscriptions } from './pages/Subscriptions';
import { Accounts } from './pages/Accounts';
import { Settings } from './pages/Settings';
import './styles.css';

function Boot() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Skeleton className="h-1 w-24 rounded-full" />
    </div>
  );
}

function Private({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  const loc = useLocation();
  if (isLoading) return <Boot />;
  if (!me) return <Navigate to="/signin" replace state={{ from: loc.pathname }} />;
  return <Shell>{children}<ItemSheetHost /></Shell>;
}

function Home() {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <Boot />;
  return me ? <Shell><Overview /><ItemSheetHost /></Shell> : <Landing />;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <Boot />;
  return me ? <Navigate to="/" replace /> : <>{children}</>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <HashRouter>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/signin" element={<PublicOnly><Auth mode="signin" /></PublicOnly>} />
              <Route path="/signup" element={<PublicOnly><Auth mode="signup" /></PublicOnly>} />
              <Route path="/subscriptions" element={<Private><Subscriptions /></Private>} />
              <Route path="/accounts" element={<Private><Accounts /></Private>} />
              <Route path="/settings" element={<Private><Settings /></Private>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </HashRouter>
        </ToastProvider>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
