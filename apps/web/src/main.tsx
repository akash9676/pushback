import { Component, StrictMode, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, MotionConfig } from 'motion/react';
import { queryClient, useMe, prefetchInsights, IS_CLOUD, IS_EMBED, IS_MARKETING } from './api';
import { Backend } from '@backend';
import { Shell } from './components/Shell';
import { ToastProvider, Skeleton } from './components/ui';
import './styles.css';

// Each screen is its own chunk, so the first visit downloads only what it shows.
// Unlike React.lazy, a screen that has already been prefetched renders synchronously: no Suspense
// round-trip, so React never holds back the reveal (it throttles fallbacks to ~300ms).
function screen<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  type C = M[K] extends ComponentType<infer P> ? ComponentType<P> : never;
  let Loaded: C | null = null;
  let pending: Promise<void> | null = null;
  const preload = () => (pending ??= load().then((m) => { Loaded = m[name] as C; }));
  const Screen = ((props: object) => {
    if (!Loaded) throw preload();
    const L = Loaded as ComponentType<object>;
    return <L {...props} />;
  }) as unknown as C & { preload: () => Promise<void> };
  Screen.preload = preload;
  return Screen;
}
const Landing = screen(() => import('./pages/Landing'), 'Landing');
const Auth = screen(() => import('./pages/Auth'), 'Auth');
const Overview = screen(() => import('./pages/Overview'), 'Overview');
const Subscriptions = screen(() => import('./pages/Subscriptions'), 'Subscriptions');
const Accounts = screen(() => import('./pages/Accounts'), 'Accounts');
const Settings = screen(() => import('./pages/Settings'), 'Settings');
const ItemSheetHost = screen(() => import('./components/ItemSheet'), 'ItemSheetHost');
const loadFeatures = () => import('./lib/motion-features').then((m) => m.default);

/** Once the first screen is up, quietly fetch the other screens so navigation is instant. */
function usePrefetchScreens(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    // Right after first paint, not on idle: count-up animations can keep the page "busy" for a second.
    let t = 0;
    const raf = requestAnimationFrame(() => { t = window.setTimeout(() => { for (const s of [Overview, Subscriptions, ItemSheetHost, Accounts, Settings]) s.preload(); }, 50); });
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [signedIn]);
}

function Boot() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Skeleton className="h-1 w-24 rounded-full" />
    </div>
  );
}
function PageFallback() {
  return <div className="space-y-6"><Skeleton className="h-8 w-56" /><Skeleton className="h-64 w-full rounded-2xl" /></div>;
}

function App({ children }: { children: ReactNode }) {
  return (
    <Shell>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
      <Suspense fallback={null}><ItemSheetHost /></Suspense>
    </Shell>
  );
}

function Private({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  const loc = useLocation();
  usePrefetchScreens(!!me);
  if (isLoading) return <Boot />;
  if (!me) return <Navigate to="/signin" replace state={{ from: loc.pathname }} />;
  return <App>{children}</App>;
}

function Home() {
  const { data: me, isLoading } = useMe();
  usePrefetchScreens(!!me);
  if (isLoading) return <Boot />;
  if (me) return <App><Overview /></App>;
  // Pushback Cloud has a separate marketing site, so signed out, the app goes straight to sign-in.
  return IS_CLOUD ? <Navigate to="/signin" replace /> : <Landing />;
}

/** In the marketing page's live preview, links to the landing page open on the page itself. */
function OnSite({ hash }: { hash: string }) {
  useEffect(() => { try { window.top!.location.hash = hash; } catch { /* not same-origin */ } }, [hash]);
  return <Navigate to="/" replace />;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <Boot />;
  return me ? <Navigate to="/" replace /> : <>{children}</>;
}

/** Last line of defence: an error that escapes every screen shows a way back instead of a blank page. */
class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center px-4">
        <div className="max-w-sm text-center">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-ink-2">Pushback hit an error it couldn't recover from. Reloading usually fixes it.</p>
          <button className="mt-5 rounded-full bg-ink px-4 py-2 text-sm font-medium text-bg" onClick={() => { location.hash = '#/'; location.reload(); }}>Reload</button>
        </div>
      </div>
    );
  }
}

// Start loading data in parallel with the code for the first screen.
if (!IS_MARKETING) prefetchInsights();

const routes = IS_MARKETING ? (
  // The public site: just the landing page. The demo app runs inside its live preview.
  <Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/pricing" element={<Landing section="pricing" />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
) : (
  <Routes>
    <Route path="/" element={<Home />} />
    {/* The public landing page, reachable even when signed in. */}
    <Route path="/home" element={IS_EMBED ? <OnSite hash="#/" /> : <Landing />} />
    <Route path="/pricing" element={IS_EMBED ? <OnSite hash="#/pricing" /> : <Landing section="pricing" />} />
    <Route path="/signin" element={<PublicOnly><Auth mode="signin" /></PublicOnly>} />
    <Route path="/signup" element={<PublicOnly><Auth mode="signup" /></PublicOnly>} />
    <Route path="/subscriptions" element={<Private><Subscriptions /></Private>} />
    <Route path="/accounts" element={<Private><Accounts /></Private>} />
    <Route path="/settings" element={<Private><Settings /></Private>} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Crash>
      <Backend>
      <LazyMotion features={loadFeatures} strict>
        <MotionConfig reducedMotion="user">
          <ToastProvider>
            <HashRouter>
              <Suspense fallback={<Boot />}>
                {routes}
              </Suspense>
            </HashRouter>
          </ToastProvider>
        </MotionConfig>
      </LazyMotion>
      </Backend>
      </Crash>
    </QueryClientProvider>
  </StrictMode>,
);
