import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { m, AnimatePresence } from 'motion/react';
import { ArrowUpRight, Building2, Check, CircleAlert, FlaskConical, KeyRound, Landmark, PenLine, Plus, RefreshCw, ShieldCheck, Trash2, ChevronRight, ArrowLeft } from 'lucide-react';
import { api, keys, useAct, useConfig, useConnections, IS_CLOUD, IS_DEMO } from '../api';
import { ApiError, type Connection } from '../api/types';
import { Badge, Button, Card, Dialog, Empty, Field, Input, Skeleton, useToast, ease } from '../components/ui';
import { Page, stagger } from '../components/Shell';
import { AddSubscriptionDialog } from '../components/AddSubscription';
import { ago, money } from '../lib/format';
import { cn } from '../lib/cn';

// ---------- Plaid Link (loaded only when someone actually links a bank)

declare global { interface Window { Plaid?: { create: (o: object) => { open: () => void; destroy: () => void } } } }
function loadPlaid(): Promise<NonNullable<Window['Plaid']>> {
  if (window.Plaid) return Promise.resolve(window.Plaid);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.async = true;
    s.onload = () => (window.Plaid ? resolve(window.Plaid) : reject(new Error('Plaid failed to load')));
    s.onerror = () => reject(new Error('Could not load Plaid. Check your connection or ad blocker.'));
    document.head.appendChild(s);
  });
}
async function runPlaid(token: string): Promise<{ publicToken: string; institution: string } | null> {
  const Plaid = await loadPlaid();
  return new Promise((resolve) => {
    const h = Plaid.create({
      token,
      onSuccess: (publicToken: string, meta: { institution?: { name?: string } }) => { resolve({ publicToken, institution: meta?.institution?.name || 'Bank' }); h.destroy(); },
      onExit: () => { resolve(null); h.destroy(); },
    });
    h.open();
  });
}

const PROVIDER_LABEL: Record<Connection['provider'], string> = { plaid: 'Plaid', simplefin: 'SimpleFIN', demo: 'Demo', upload: 'File' };

function LinkDialog({ open, onClose, onManual }: { open: boolean; onClose: () => void; onManual: () => void }) {
  const { data: config } = useConfig();
  const { data: conns } = useConnections();
  const toast = useToast();
  const nav = useNavigate();
  const [step, setStep] = useState<'pick' | 'simplefin'>('pick');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upsell, setUpsell] = useState(false);
  useEffect(() => { if (open) { setStep('pick'); setError(null); setToken(''); } }, [open]);
  const link = useAct(async (fn: () => Promise<{ ok: boolean; error?: string } | null>) => fn(), [keys.connections, keys.insights]);
  const hasDemo = conns?.some((c) => c.provider === 'demo');

  const run = (id: string, fn: () => Promise<{ ok: boolean; error?: string } | null>) => {
    setBusy(id); setError(null);
    link.mutate(fn, {
      onSuccess: (r) => {
        if (!r) return; // closed Plaid without linking
        if (r.ok) { toast({ tone: 'ok', text: 'Linked. Finding your subscriptions…' }); onClose(); nav('/'); }
        else setError(r.error || 'Linked, but the first sync failed. Try Sync in a minute.');
      },
      onError: (e) => { setUpsell(e instanceof ApiError && e.status === 402); setError(e instanceof ApiError ? e.message : (e as Error).message); },
      onSettled: () => setBusy(null),
    });
  };

  const options = [
    {
      id: 'plaid', icon: Building2, title: 'Bank or credit card', sub: 'Through Plaid. Over 12,000 US and Canadian banks. Sign in to your bank in a secure Plaid window.',
      badge: config?.providers.plaid === 'sandbox' ? 'Sandbox' : null,
      disabled: !config?.providers.plaid, why: IS_DEMO ? 'Available when you self-host' : IS_CLOUD ? 'Coming soon. Use SimpleFIN for now.' : 'Ask the server admin to add Plaid keys',
      go: () => run('plaid', async () => {
        const { linkToken } = await api.plaidLinkToken();
        const r = await runPlaid(linkToken);
        return r ? api.plaidExchange(r.publicToken, r.institution) : null;
      }),
    },
    {
      id: 'simplefin', icon: KeyRound, title: 'SimpleFIN Bridge', sub: 'You own the connection (about $15 a year at simplefin.org) and can revoke it any time. The most private option.',
      badge: 'Most private', disabled: !config?.providers.simplefin, why: 'Available when you self-host',
      go: () => setStep('simplefin'),
    },
    {
      id: 'demo', icon: FlaskConical, title: 'Demo Bank', sub: 'Two years of realistic made-up transactions, including stacked AI plans. Good for a look around.',
      badge: null, disabled: !config?.providers.demo || hasDemo, why: hasDemo ? 'Already linked' : 'Turned off on this server',
      go: () => run('demo', () => api.linkDemo()),
    },
    {
      id: 'manual', icon: PenLine, title: 'Add subscriptions yourself', sub: 'No bank needed. Type in what you pay and when it renews. Works anywhere, including countries Plaid doesn’t cover.',
      badge: 'No bank', disabled: false, why: '',
      go: () => { onClose(); onManual(); },
    },
  ].filter((o) => o.id !== 'demo' || config?.providers.demo); // a real account never sees the made-up bank

  return (
    <Dialog open={open} onClose={onClose} title={step === 'pick' ? 'Link an account' : 'Connect SimpleFIN'} wide>
      <AnimatePresence mode="wait" initial={false}>
        {step === 'pick' ? (
          <m.div key="pick" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2, ease }}>
            <p className="mb-4 text-sm text-muted">Read-only. Pushback can see transactions and balances. It can’t move money or change anything at your bank.</p>
            <div className="space-y-2">
              {options.map((o) => (
                <button key={o.id} disabled={o.disabled || !!busy} onClick={o.go}
                  className={cn('flex w-full items-start gap-3.5 rounded-xl bg-surface p-4 text-left shadow-card hairline transition-[background,transform] active:scale-[0.99]', o.disabled ? 'opacity-55' : 'hover:bg-sunken')}>
                  <div className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-sunken hairline"><o.icon className="size-4" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><p className="font-medium">{o.title}</p>{o.badge && <Badge>{o.badge}</Badge>}</div>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{o.disabled ? o.why : o.sub}</p>
                  </div>
                  {busy === o.id ? <RefreshCw className="mt-2 size-4 animate-spin text-muted" /> : !o.disabled && <ChevronRight className="mt-2 size-4 text-faint" />}
                </button>
              ))}
            </div>
            {error && <p className="mt-4 flex gap-2 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert"><CircleAlert className="mt-0.5 size-3.5 shrink-0" /><span>{error}{upsell && <> <Link to="/settings" className="font-medium underline underline-offset-2">See Pro</Link></>}</span></p>}
            <p className="mt-5 flex items-center gap-1.5 text-[12px] text-faint"><ShieldCheck className="size-3.5" />{IS_CLOUD ? 'Bank access tokens are encrypted with AES-256-GCM before they are stored.' : 'Bank credentials are encrypted at rest with your server’s key.'}</p>
          </m.div>
        ) : (
          <m.form key="sf" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={{ duration: 0.2, ease }}
            onSubmit={(e) => { e.preventDefault(); run('simplefin', () => api.linkSimpleFin(token)); }} className="space-y-4">
            <ol className="space-y-2 text-sm text-ink-2">
              <li>1. Sign up at <a className="underline underline-offset-2" href="https://beta-bridge.simplefin.org/" target="_blank" rel="noreferrer">SimpleFIN Bridge<ArrowUpRight className="inline size-3" /></a> and connect your banks there.</li>
              <li>2. Choose <span className="font-medium">New connection → Setup token</span> and copy it.</li>
              <li>3. Paste it below. It works once, and Pushback stores the resulting access encrypted.</li>
            </ol>
            <Field label="Setup token">{(id) => <Input id={id} value={token} onChange={(e) => setToken(e.target.value)} placeholder="aHR0cHM6Ly9iZXRhLWJyaWRnZS5zaW1wbGVmaW4ub3Jn…" className="mono text-[12px]" autoFocus />}</Field>
            {error && <p className="flex gap-2 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert"><CircleAlert className="mt-0.5 size-3.5 shrink-0" /><span>{error}{upsell && <> <Link to="/settings" className="font-medium underline underline-offset-2">See Pro</Link></>}</span></p>}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => setStep('pick')}>Back</Button>
              <Button type="submit" variant="primary" className="flex-1" loading={busy === 'simplefin'} disabled={token.trim().length < 20}>Connect</Button>
            </div>
          </m.form>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

function ConnectionCard({ c }: { c: Connection }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const sync = useAct(() => api.sync(c.id), [keys.connections, keys.insights]);
  const unlink = useAct(() => api.unlink(c.id), [keys.connections, keys.insights]);
  const reauth = useAct(async () => {
    const { linkToken } = await api.plaidLinkToken(c.id);
    const r = await runPlaid(linkToken);
    if (r) await api.sync(c.id);
  }, [keys.connections, keys.insights]);
  const syncing = c.status === 'syncing' || sync.isPending;
  return (
    <m.div variants={stagger.item} layout>
      <Card>
        <div className="flex flex-wrap items-center gap-3.5 px-5 py-4">
          <div className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-sunken hairline"><Landmark className="size-4" /></div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="truncate font-medium">{c.institution || 'Bank'}</p>
              <Badge>{PROVIDER_LABEL[c.provider]}</Badge>
              {c.status === 'error' && <Badge tone="neg">Sync failed</Badge>}
              {c.status === 'reauth' && <Badge tone="warn">Sign in again</Badge>}
            </div>
            <p className="mt-0.5 text-[12px] text-muted">{syncing ? 'Syncing…' : `Synced ${ago(c.lastSyncedAt)}`} · linked {new Date(c.createdAt).toLocaleDateString()}</p>
          </div>
          <div className="flex gap-1.5">
            {c.status === 'reauth' && c.provider === 'plaid' && <Button size="sm" variant="primary" loading={reauth.isPending} onClick={() => reauth.mutate(undefined)}>Reconnect</Button>}
            <Button size="sm" variant="ghost" disabled={syncing} icon={<RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />}
              onClick={() => sync.mutate(undefined, { onSuccess: (r) => toast(r.ok ? { tone: 'ok', text: `${c.institution} is up to date` } : { tone: 'error', text: r.error || 'Sync failed' }) })}>Sync</Button>
            <Button size="sm" variant="ghost" aria-label="Remove" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirm(true)} />
          </div>
        </div>
        {c.error && c.status !== 'active' && <p className="mx-5 mb-3 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg">{c.error}</p>}
        {c.accounts.length > 0 && (
          <ul className="divide-y divide-line border-t border-line">
            {c.accounts.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate text-ink-2">{a.name}{a.mask && <span className="num text-muted"> ••{a.mask}</span>}</span>
                {a.type && <span className="hidden text-[12px] capitalize text-faint sm:inline">{a.type}</span>}
                {a.balance !== null && <span className="num w-28 text-right">{money(a.balance, { currency: a.currency || 'USD' })}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={`Remove ${c.institution}?`}>
        <p className="text-sm text-muted">This deletes its accounts and transactions from Pushback{c.provider === 'plaid' ? ' and revokes Plaid’s access' : ''}. Your decisions and notes on subscriptions stay.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>Keep it</Button>
          <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate(undefined, { onSuccess: () => { setConfirm(false); toast({ tone: 'ok', text: `${c.institution} removed` }); } })}>Remove</Button>
        </div>
      </Dialog>
    </m.div>
  );
}

export function Accounts() {
  const { data, isLoading } = useConnections();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const welcome = params.get('welcome') === '1';
  useEffect(() => { if (welcome && data && !data.length) setOpen(true); }, [welcome, data]);
  const close = () => { setOpen(false); if (welcome) setParams({}, { replace: true }); };

  return (
    <Page title="Accounts" subtitle="Banks and cards Pushback reads from. Read-only, always." actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>Link account</Button>}>
      {isLoading || !data ? (
        <div className="space-y-3"><Skeleton className="h-28 rounded-2xl" /><Skeleton className="h-28 rounded-2xl" /></div>
      ) : data.length ? (
        <m.div variants={stagger.container} initial="hidden" animate="show" className="space-y-3">
          {data.map((c) => <ConnectionCard key={c.id} c={c} />)}
        </m.div>
      ) : (
        <Card>
          <Empty icon={<Landmark className="size-5" />} title={welcome ? 'Welcome! Link your first account' : 'No accounts yet'}
            body="Link the card or bank account your subscriptions are charged to. Linking more than one also helps spot the same plan paid twice from different cards."
            action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>Link account</Button>} />
        </Card>
      )}
      <div className="mt-10 grid gap-4 text-[13px] text-muted sm:grid-cols-3">
        {[
          ['Read-only', 'No one, including Pushback, can move money through these connections.'],
          ['Encrypted', 'Access tokens are sealed with AES-256-GCM using your server’s own key.'],
          ['Yours to cut', 'Remove a connection and its data is deleted, and Plaid access is revoked.'],
        ].map(([t, b]) => (
          <div key={t} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-ink" /><p><span className="font-medium text-ink">{t}.</span> {b}</p></div>
        ))}
      </div>
      <LinkDialog open={open} onClose={close} onManual={() => setAdding(true)} />
      <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}
