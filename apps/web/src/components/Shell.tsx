import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { m } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { House, Layers, Landmark, Settings, LogOut, Moon, Sun, Monitor, ArrowUpRight, Gem } from 'lucide-react';
import { api, IS_DEMO, useMe } from '../api';
import { cn } from '../lib/cn';
import { Logo, spring, REPO_URL, GithubMark } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: House },
  { to: '/subscriptions', label: 'Subscriptions', icon: Layers },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/settings', label: 'Settings', icon: Settings },
];

type Theme = 'system' | 'light' | 'dark';
function readTheme(): Theme { try { return (localStorage.getItem('pb-theme') as Theme) || 'system'; } catch { return 'system'; } }
function applyTheme(t: Theme) {
  try { if (t === 'system') localStorage.removeItem('pb-theme'); else localStorage.setItem('pb-theme', t); } catch { /* ignore */ }
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}

export function ThemeToggle({ className }: { className?: string }) {
  const [t, setT] = useState<Theme>(readTheme);
  const opts: { v: Theme; icon: typeof Sun; label: string }[] = [{ v: 'light', icon: Sun, label: 'Light' }, { v: 'system', icon: Monitor, label: 'System' }, { v: 'dark', icon: Moon, label: 'Dark' }];
  return (
    <div className={cn('inline-flex rounded-lg bg-sunken p-0.5 hairline', className)} role="radiogroup" aria-label="Theme">
      {opts.map((o) => (
        <button key={o.v} role="radio" aria-checked={t === o.v} aria-label={o.label} title={o.label}
          onClick={() => { setT(o.v); applyTheme(o.v); }}
          className={cn('relative grid h-7 w-8 place-items-center rounded-md text-muted transition-colors hover:text-ink', t === o.v && 'text-ink')}>
          {t === o.v && <m.span layoutId="theme-pill" transition={spring} className="absolute inset-0 rounded-md bg-surface shadow-card hairline" />}
          <o.icon className="relative size-3.5" />
        </button>
      ))}
    </div>
  );
}

function isActive(path: string, to: string) { return to === '/' ? path === '/' : path.startsWith(to); }

export function DemoBanner() {
  if (!IS_DEMO) return null;
  return (
    <div className="relative z-30 flex items-center justify-center gap-2 bg-ink px-4 py-1.5 text-center text-[12px] text-bg">
      <span className="opacity-80"><span className="sm:hidden">Demo data, in your browser.</span><span className="hidden sm:inline">Live demo with made-up data. Nothing leaves your browser.</span></span>
      <a href={REPO_URL + '#self-host'} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"><span className="sm:hidden">Self-host</span><span className="hidden sm:inline">Self-host to link real banks</span><ArrowUpRight className="size-3" /></a>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  const signOut = async () => {
    const r = await api.signOut();
    qc.clear();
    if (r.redirect) window.location.href = r.redirect; else nav('/');
  };

  return (
    <div className="min-h-dvh">
      <DemoBanner />
      {/* Desktop sidebar */}
      <aside className="fixed bottom-0 left-0 top-auto hidden w-[232px] flex-col border-r border-line px-3 pb-4 pt-5 md:flex" style={{ top: IS_DEMO ? 30 : 0 }}>
        <NavLink to="/" className="mb-7 px-2.5"><Logo /></NavLink>
        <nav className="flex flex-col gap-0.5">
          {NAV.map(({ to, label, icon: Icon }) => {
            const active = isActive(pathname, to);
            return (
              <NavLink key={to} to={to} className={cn('relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors', active ? 'font-medium text-ink' : 'text-muted hover:text-ink')}>
                {active && <m.span layoutId="nav-pill" transition={spring} className="absolute inset-0 rounded-lg bg-surface shadow-card hairline" />}
                <Icon className="relative size-4" strokeWidth={active ? 2.2 : 1.8} />
                <span className="relative">{label}</span>
              </NavLink>
            );
          })}
        </nav>
        <div className="mt-auto space-y-3 px-1">
          <ThemeToggle />
          {me && (
            <div className="flex items-center gap-2.5 rounded-xl p-1.5">
              <div className="grid size-8 shrink-0 place-items-center rounded-full bg-ink text-[12px] font-semibold text-bg">{(me.name || me.email)[0]?.toUpperCase()}</div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{me.name || 'Your account'}</p>
                <p className="truncate text-[12px] text-muted">{me.email}</p>
              </div>
              <button onClick={signOut} title="Sign out" aria-label="Sign out" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink"><LogOut className="size-4" /></button>
            </div>
          )}
          <NavLink to="/pricing" className="flex items-center gap-2 px-1.5 text-[12px] text-muted hover:text-ink"><Gem className="size-3.5" />Plans and pricing</NavLink>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-1.5 text-[12px] text-faint hover:text-muted"><GithubMark className="size-3.5" />Open source · MIT</a>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-bg/95 px-4 md:hidden">
        <NavLink to="/"><Logo /></NavLink>
        {me && <NavLink to="/settings" aria-label="Settings" className="grid size-8 place-items-center rounded-full bg-ink text-[12px] font-semibold text-bg">{(me.name || me.email)[0]?.toUpperCase()}</NavLink>}
      </header>

      <main className="md:pl-[232px]">
        <div className="mx-auto w-full max-w-[1080px] px-4 pb-28 pt-6 sm:px-6 md:px-10 md:pb-16 md:pt-10">{children}</div>
      </main>

      {/* Mobile tab bar */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 md:hidden">
        <div className="grid h-16 grid-cols-4">
          {NAV.map(({ to, label, icon: Icon }) => {
            const active = isActive(pathname, to);
            return (
              <NavLink key={to} to={to} className={cn('relative flex flex-col items-center justify-center gap-1 text-[11px] transition-colors', active ? 'text-ink' : 'text-faint')}>
                {active && <m.span layoutId="tab-dot" transition={spring} className="absolute top-0 h-[2px] w-8 rounded-full bg-ink" />}
                <Icon className="size-5" strokeWidth={active ? 2.2 : 1.8} />
                {label}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/** Each page fades and lifts in; content inside staggers via <Stagger>. */
export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <m.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.025em] sm:text-[30px]">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </m.div>
  );
}

export const stagger = {
  container: { hidden: {}, show: { transition: { staggerChildren: 0.04, delayChildren: 0.05 } } },
  item: { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] as const } } },
};
