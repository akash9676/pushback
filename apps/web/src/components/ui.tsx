import { forwardRef, useEffect, useId, useRef, useState, createContext, useContext, useCallback, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { Check, CircleAlert, LoaderCircle, X } from 'lucide-react';
import { cn } from '../lib/cn';

export const spring = { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 } as const;
export const ease = [0.22, 1, 0.36, 1] as const;

// ---------- Buttons

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode };
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-medium transition-[background,color,box-shadow,transform,opacity] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-5 text-[15px]',
        variant === 'primary' && 'bg-ink text-bg hover:opacity-90',
        variant === 'secondary' && 'bg-surface text-ink shadow-card hairline hover:bg-sunken',
        variant === 'ghost' && 'text-ink-2 hover:bg-sunken hover:text-ink',
        variant === 'danger' && 'bg-neg text-white hover:opacity-90',
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ---------- Surfaces

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-2xl bg-surface shadow-card hairline', className)} {...rest}>{children}</div>;
}

export function SectionTitle({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-end justify-between gap-4', className)}>
      <h2 className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">{children}</h2>
      {action}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'pos' | 'neg' | 'warn' | 'ink'; children: ReactNode; className?: string }) {
  return (
    <span className={cn(
      'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-none',
      tone === 'neutral' && 'bg-sunken text-ink-2 hairline',
      tone === 'pos' && 'bg-pos-bg text-pos',
      tone === 'neg' && 'bg-neg-bg text-neg',
      tone === 'warn' && 'bg-warn-bg text-warn',
      tone === 'ink' && 'bg-ink text-bg',
      className,
    )}>{children}</span>
  );
}

/** A quiet two-letter mark for each service. Same name → same shade, so seats line up visually. */
export function Monogram({ name, size = 36, className }: { name: string; size?: number; className?: string }) {
  const letters = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const shade = [6, 10, 14, 18][h % 4];
  return (
    <div
      aria-hidden
      className={cn('grid shrink-0 place-items-center rounded-[10px] font-semibold text-ink hairline', className)}
      style={{ width: size, height: size, fontSize: size * 0.36, background: `color-mix(in oklab, var(--ink) ${shade}%, var(--surface))` }}
    >
      {letters}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('shimmer rounded-lg', className)} />;
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon && <div className="mb-4 grid size-11 place-items-center rounded-full bg-sunken text-muted hairline">{icon}</div>}
      <p className="font-medium">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ---------- Numbers that count up once, then settle

export function CountUp({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(reduce ? value : 0);
  const first = useRef(true);
  const fmt = useRef(format);
  fmt.current = format;
  useEffect(() => {
    const format = fmt.current;
    const el = ref.current;
    if (!el) return;
    if (reduce) { shown.current = value; el.textContent = format(value); return; }
    // Write straight to the DOM each frame: no React re-render per frame.
    const from = shown.current, dur = first.current ? 1000 : 450, t0 = performance.now();
    first.current = false;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 4);
      shown.current = from + (value - from) * e;
      el.textContent = format(shown.current);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);
  return <span ref={ref} className={cn('num', className)}>{format(shown.current)}</span>;
}

// ---------- Form fields

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cn('h-10 w-full rounded-[10px] bg-surface px-3 text-sm shadow-card outline-none hairline transition-shadow placeholder:text-faint focus:shadow-[inset_0_0_0_1.5px_var(--ink)]', className)}
      {...rest}
    />
  );
});

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium text-ink-2">{label}</label>
      {children(id)}
      {error ? <p className="text-[13px] text-neg">{error}</p> : hint ? <p className="text-[13px] text-muted">{hint}</p> : null}
    </div>
  );
}

// ---------- Segmented control with a sliding indicator

export function Tabs<T extends string>({ value, onChange, items, layoutId }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number }[]; layoutId: string }) {
  return (
    <div role="tablist" className="scrollbar-none -mx-1 flex gap-1 overflow-x-auto px-1">
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={cn('relative h-8 shrink-0 rounded-lg px-3 text-[13px] font-medium transition-colors', active ? 'text-ink' : 'text-muted hover:text-ink')}
          >
            {active && <m.span layoutId={layoutId} transition={spring} className="absolute inset-0 rounded-lg bg-surface shadow-card hairline" />}
            <span className="relative flex items-center gap-1.5">
              {it.label}
              {it.count !== undefined && <span className="num text-[11px] text-faint">{it.count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- Overlay primitives: side sheet (desktop) / bottom sheet (mobile), and a centered dialog

function useLockScroll(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);
}
function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    // A control that handles Escape itself (e.g. closing a dropdown) marks it handled.
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
}
export function useIsDesktop() {
  const q = '(min-width: 768px)';
  const [d, setD] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => setD(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return d;
}

export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const desktop = useIsDesktop();
  useLockScroll(open);
  useEscape(open, onClose);
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={label}>
          <m.div className="absolute inset-0 bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
          <m.div
            className={cn('absolute flex flex-col overflow-hidden bg-bg shadow-pop', desktop ? 'inset-y-2 right-2 w-[min(560px,calc(100vw-16px))] rounded-2xl hairline' : 'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-[22px]')}
            initial={desktop ? { x: '104%' } : { y: '100%' }}
            animate={desktop ? { x: 0 } : { y: 0 }}
            exit={desktop ? { x: '104%' } : { y: '100%' }}
            transition={spring}
            drag={desktop ? false : 'y'}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) onClose(); }}
          >
            {!desktop && <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-2" />}
            <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-sunken hover:text-ink"><X className="size-4" /></button>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useLockScroll(open);
  useEscape(open, onClose);
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-end p-0 sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
          <m.div className="absolute inset-0 bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <m.div
            className={cn('relative w-full overflow-hidden rounded-t-[22px] bg-bg shadow-pop hairline sm:rounded-2xl', wide ? 'sm:max-w-xl' : 'sm:max-w-md')}
            initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.98 }} transition={spring}
          >
            <div className="flex items-center justify-between px-5 pb-1 pt-5">
              <h2 className="text-[17px] font-semibold tracking-tight">{title}</h2>
              <button onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-ink"><X className="size-4" /></button>
            </div>
            {/* Bottom padding that also clears the iPhone home indicator ("safe-bottom" alone would reset it to 0). */}
            <div className="max-h-[80dvh] overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">{children}</div>
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// ---------- Toasts

type Toast = { id: number; text: string; tone: 'ok' | 'error'; action?: { label: string; run: () => void } };
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-2), { ...t, id }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), t.action ? 6000 : 3600);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6" aria-live="polite">
          <AnimatePresence initial={false}>
            {list.map((t) => (
              <m.div
                key={t.id} layout
                initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.96 }} transition={spring}
                className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl bg-ink py-2.5 pl-3.5 pr-2.5 text-sm text-bg shadow-pop"
              >
                {t.tone === 'ok' ? <Check className="size-4 shrink-0" /> : <CircleAlert className="size-4 shrink-0 text-[#f87171]" />}
                <span className="min-w-0 flex-1">{t.text}</span>
                {t.action && <button className="rounded-md px-2 py-1 font-medium underline-offset-2 hover:underline" onClick={() => { t.action!.run(); setList((l) => l.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
              </m.div>
            ))}
          </AnimatePresence>
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

// ---------- Brand

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-semibold tracking-tight', className)}>
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden><rect width="32" height="32" rx="9" fill="var(--ink)" /><path d="M19.5 9.5 13 16l6.5 6.5" fill="none" stroke="var(--bg)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Pushback
    </span>
  );
}

export function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export const REPO_URL = 'https://github.com/akash9676/pushback';
