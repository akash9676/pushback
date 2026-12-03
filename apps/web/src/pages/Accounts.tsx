import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { m, AnimatePresence } from 'motion/react';
import { ArrowUpRight, Building2, Check, CircleAlert, FileUp, FlaskConical, Globe, KeyRound, Landmark, PenLine, Plus, RefreshCw, Search, ShieldCheck, Trash2, ChevronRight, ArrowLeft } from 'lucide-react';
import { api, keys, useAct, useConfig, useConnections, IS_CLOUD, IS_DEMO } from '../api';
import { ApiError, type Bank, type Connection } from '../api/types';
import { Badge, Button, Card, Dialog, Empty, Field, Input, Skeleton, useToast, ease } from '../components/ui';
import { Page, stagger } from '../components/Shell';
import { AddSubscriptionDialog } from '../components/AddSubscription';
import { UploadStatement } from '../components/UploadStatement';
import { Select } from '../components/Select';
import { COUNTRIES, ENABLE_BANKING_COUNTRIES, NO_FEED, SIMPLEFIN_COUNTRIES, countryOf, guessCountry, rememberCountry } from '../lib/countries';
import { ago, money, shortDate } from '../lib/format';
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

const PROVIDER_LABEL: Record<Connection['provider'], string> = { plaid: 'Plaid', simplefin: 'SimpleFIN', enablebanking: 'Open banking', demo: 'Demo', upload: 'Statement' };

function Problem({ text, upsell }: { text: string; upsell?: boolean }) {
  return (
    <p className="flex gap-2 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span>{text}{upsell && <> <Link to="/settings" className="font-medium underline underline-offset-2">See Pro</Link></>}</span>
    </p>
  );
}

const slide = (dir: 1 | -1) => ({ initial: { opacity: 0, x: 12 * dir }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 12 * dir }, transition: { duration: 0.2, ease } });

/** European banks: search, pick one, and log in at the bank. It sends you back here when done. */
function BankPicker({ country, onBack }: { country: string; onBack: () => void }) {
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBanks(null); setError(null);
    api.banks(country).then((b) => live && setBanks(b), (e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [country]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (banks ?? []).filter((b) => !s || b.name.toLowerCase().includes(s)).slice(0, 60);
  }, [banks, q]);
  const go = async (b: Bank) => {
    setGoing(b.name); setError(null);
    try {
      const { url } = await api.startBankLink({ country, bank: b.name, maxConsentDays: b.maxConsentDays });
      window.location.assign(url);
    } catch (e) { setError((e as Error).message); setGoing(null); }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Pick your bank. You’ll log in on your bank’s own site and approve read-only access (usually for 180 days). Pushback never sees your password.</p>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <Input aria-label="Search banks" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${banks?.length ?? ''} banks in ${countryOf(country).name}`} className="pl-9" autoFocus />
      </div>
      <div className="max-h-[46vh] overflow-y-auto rounded-xl bg-surface p-1 shadow-card hairline">
        {!banks && !error && <div className="space-y-1 p-1">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11 rounded-lg" />)}</div>}
        {banks && !shown.length && <p className="px-3 py-6 text-center text-sm text-muted">No bank matches “{q}”. Upload a statement instead.</p>}
        {shown.map((b) => (
          <button key={b.name} type="button" disabled={!!going} onClick={() => go(b)}
            className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-sunken disabled:opacity-60">
            {b.logo ? <img src={b.logo} alt="" className="size-7 rounded-md bg-white object-contain p-0.5 hairline" loading="lazy" /> : <span className="grid size-7 place-items-center rounded-md bg-sunken hairline"><Landmark className="size-3.5" /></span>}
            <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
            {b.beta && <Badge>Beta</Badge>}
            {going === b.name ? <RefreshCw className="size-4 animate-spin text-muted" /> : <ChevronRight className="size-4 text-faint" />}
          </button>
        ))}
      </div>
      {error && <Problem text={error} />}
      <Button type="button" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={onBack}>Back</Button>
    </div>
  );
}

type Step = 'pick' | 'simplefin' | 'banks' | 'upload';

function LinkDialog({ open, onClose, onManual }: { open: boolean; onClose: () => void; onManual: () => void }) {
  const { data: config } = useConfig();
  const { data: conns } = useConnections();
  const toast = useToast();
  const nav = useNavigate();
  const [step, setStep] = useState<Step>('pick');
  const [country, setCountry] = useState(guessCountry);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upsell, setUpsell] = useState(false);
  useEffect(() => { if (open) { setStep('pick'); setError(null); setToken(''); } }, [open]);
  const link = useAct(async (fn: () => Promise<{ ok: boolean; error?: string } | null>) => fn(), [keys.connections, keys.insights]);
  const hasDemo = conns?.some((c) => c.provider === 'demo');
  const pickCountry = (c: string) => { setCountry(c); rememberCountry(c); setError(null); };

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

  const p = config?.providers;
  const plaidHere = (p?.plaidCountries ?? ['US', 'CA']).includes(country);
  const euHere = ENABLE_BANKING_COUNTRIES.has(country);
  const live = (plaidHere && !!p?.plaid) || (SIMPLEFIN_COUNTRIES.has(country) && !!p?.simplefin) || (euHere && !!p?.enablebanking);
  const notHere = IS_DEMO ? 'Works when you self-host Pushback' : IS_CLOUD ? 'Coming soon to Pushback Cloud' : null;

  const options = [
    euHere && {
      id: 'eu', icon: Landmark, title: 'Log in to your bank', sub: `Open banking (PSD2) through Enable Banking. Most banks in ${countryOf(country).name}, including cards and savings, in their own currency.`,
      badge: 'Direct', disabled: !p?.enablebanking,
      why: notHere ? `${notHere}. Upload a statement meanwhile.` : 'Not set up on this server yet: add Enable Banking keys (free for your own accounts). See the README.',
      go: () => setStep('banks'),
    },
    plaidHere && {
      id: 'plaid', icon: Building2, title: 'Bank or credit card', sub: 'Through Plaid. Over 12,000 US and Canadian banks. Sign in to your bank in a secure Plaid window.',
      badge: p?.plaid === 'sandbox' ? 'Sandbox' : null,
      disabled: !p?.plaid, why: notHere ? `${notHere}. Use SimpleFIN for now.` : 'Ask the server admin to add Plaid keys',
      go: () => run('plaid', async () => {
        const { linkToken } = await api.plaidLinkToken();
        const r = await runPlaid(linkToken);
        return r ? api.plaidExchange(r.publicToken, r.institution) : null;
      }),
    },
    SIMPLEFIN_COUNTRIES.has(country) && {
      id: 'simplefin', icon: KeyRound, title: 'SimpleFIN Bridge', sub: 'You own the connection (about $15 a year at simplefin.org) and can revoke it any time. The most private option.',
      badge: 'Most private', disabled: !p?.simplefin, why: 'Works when you self-host Pushback',
      go: () => setStep('simplefin'),
    },
    {
      id: 'upload', icon: FileUp, title: 'Upload a statement', sub: 'Any bank, any country, any currency. A CSV or OFX export from online banking, or text copied out of a PDF statement.',
      badge: live ? null : 'Works everywhere', disabled: p?.upload === false, why: 'Turned off on this server',
      go: () => setStep('upload'),
    },
    {
      id: 'manual', icon: PenLine, title: 'Add subscriptions yourself', sub: 'No bank needed. Type in what you pay, in any currency, and when it renews.',
      badge: 'No bank', disabled: false, why: '',
      go: () => { onClose(); onManual(); },
    },
    p?.demo && {
      id: 'demo', icon: FlaskConical, title: 'Demo Bank', sub: 'Two years of realistic made-up transactions, including stacked AI plans. Good for a look around.',
      badge: null, disabled: hasDemo, why: 'Already linked',
      go: () => run('demo', () => api.linkDemo()),
    },
  ].filter(Boolean) as { id: string; icon: typeof Landmark; title: string; sub: string; badge: string | null; disabled: boolean | undefined; why: string; go: () => void }[];

  const title = step === 'pick' ? 'Link an account' : step === 'simplefin' ? 'Connect SimpleFIN' : step === 'banks' ? `Banks in ${countryOf(country).name}` : 'Upload a statement';
  return (
    <Dialog open={open} onClose={onClose} title={title} wide>
      <AnimatePresence mode="wait" initial={false}>
        {step === 'pick' && (
          <m.div key="pick" {...slide(-1)}>
            <div className="mb-4 grid items-center gap-2 sm:grid-cols-[auto_1fr]">
              <label className="flex items-center gap-1.5 text-[13px] font-medium text-ink-2" htmlFor="link-country"><Globe className="size-3.5" />Where is the account?</label>
              <Select id="link-country" label="Country" value={country} onChange={pickCountry} options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))} />
            </div>
            {!live && (NO_FEED[country] || !euHere) && !SIMPLEFIN_COUNTRIES.has(country) && (
              <p className="mb-3 rounded-lg bg-sunken px-3 py-2 text-[13px] leading-relaxed text-ink-2">
                {NO_FEED[country] ?? `There’s no bank feed for ${countryOf(country).name} that an independent app can use yet.`} Uploading a statement takes a minute and works with every bank.
              </p>
            )}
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
            {error && <div className="mt-4"><Problem text={error} upsell={upsell} /></div>}
            <p className="mt-5 flex items-center gap-1.5 text-[12px] text-faint"><ShieldCheck className="size-3.5" />Read-only. {IS_CLOUD ? 'Bank access tokens are encrypted with AES-256-GCM before they are stored.' : 'Bank credentials are encrypted at rest with your server’s key.'}</p>
          </m.div>
        )}
        {step === 'banks' && (
          <m.div key="banks" {...slide(1)}><BankPicker country={country} onBack={() => setStep('pick')} /></m.div>
        )}
        {step === 'upload' && (
          <m.div key="upload" {...slide(1)}>
            <UploadStatement
              defaultCurrency={countryOf(country).currency}
              onBack={() => setStep('pick')}
              onDone={(r, name) => {
                toast({ tone: 'ok', text: `Added ${r.added} transactions from ${name} (${r.currency}, ${shortDate(r.from)} – ${shortDate(r.to)})` });
                onClose(); nav('/');
              }}
            />
          </m.div>
        )}
        {step === 'simplefin' && (
          <m.form key="sf" {...slide(1)}
            onSubmit={(e) => { e.preventDefault(); run('simplefin', () => api.linkSimpleFin(token)); }} className="space-y-4">
            <ol className="space-y-2 text-sm text-ink-2">
              <li>1. Sign up at <a className="underline underline-offset-2" href="https://beta-bridge.simplefin.org/" target="_blank" rel="noreferrer">SimpleFIN Bridge<ArrowUpRight className="inline size-3" /></a> and connect your banks there.</li>
              <li>2. Choose <span className="font-medium">New connection → Setup token</span> and copy it.</li>
              <li>3. Paste it below. It works once, and Pushback stores the resulting access encrypted.</li>
            </ol>
            <Field label="Setup token">{(id) => <Input id={id} value={token} onChange={(e) => setToken(e.target.value)} placeholder="aHR0cHM6Ly9iZXRhLWJyaWRnZS5zaW1wbGVmaW4ub3Jn…" className="mono text-[12px]" autoFocus />}</Field>
            {error && <Problem text={error} upsell={upsell} />}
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
  const [adding, setAdding] = useState(false);
  const sync = useAct(() => api.sync(c.id), [keys.connections, keys.insights]);
  const unlink = useAct(() => api.unlink(c.id), [keys.connections, keys.insights]);
  const reauth = useAct(async () => {
    if (c.provider === 'enablebanking') {
      const { url } = await api.startBankLink({ country: guessCountry(), bank: c.institution, connectionId: c.id });
      window.location.assign(url);
      return;
    }
    const { linkToken } = await api.plaidLinkToken(c.id);
    const r = await runPlaid(linkToken);
    if (r) await api.sync(c.id);
  }, [keys.connections, keys.insights]);
  const syncing = c.status === 'syncing' || sync.isPending;
  const upload = c.provider === 'upload';
  const currencies = [...new Set(c.accounts.map((a) => a.currency).filter(Boolean))];
  return (
    <m.div variants={stagger.item} layout>
      <Card>
        <div className="flex flex-wrap items-center gap-3.5 px-5 py-4">
          <div className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-sunken hairline">{upload ? <FileUp className="size-4" /> : <Landmark className="size-4" />}</div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="truncate font-medium">{c.institution || 'Bank'}</p>
              <Badge>{PROVIDER_LABEL[c.provider]}</Badge>
              {currencies.length > 0 && <span className="num text-[11px] text-faint">{currencies.join(' · ')}</span>}
              {c.status === 'error' && <Badge tone="neg">Sync failed</Badge>}
              {c.status === 'reauth' && <Badge tone="warn">Sign in again</Badge>}
            </div>
            <p className="mt-0.5 text-[12px] text-muted">{upload ? `Updated ${ago(c.lastSyncedAt)}` : syncing ? 'Syncing…' : `Synced ${ago(c.lastSyncedAt)}`} · added {new Date(c.createdAt).toLocaleDateString()}</p>
          </div>
          <div className="flex gap-1.5">
            {c.status === 'reauth' && (c.provider === 'plaid' || c.provider === 'enablebanking') && (
              <Button size="sm" variant="primary" loading={reauth.isPending} onClick={() => reauth.mutate(undefined, { onError: (e) => toast({ tone: 'error', text: (e as Error).message }) })}>Reconnect</Button>
            )}
            {upload ? (
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Add statement</Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={syncing} icon={<RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />}
                onClick={() => sync.mutate(undefined, { onSuccess: (r) => toast(r.ok ? { tone: 'ok', text: `${c.institution} is up to date` } : { tone: 'error', text: r.error || 'Sync failed' }) })}>Sync</Button>
            )}
            <Button size="sm" variant="ghost" aria-label="Remove" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirm(true)} />
          </div>
        </div>
        {c.error && c.status !== 'active' && <p className="mx-5 mb-3 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg">{c.error}</p>}
        {c.accounts.length > 0 && !upload && (
          <ul className="divide-y divide-line border-t border-line">
            {c.accounts.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate text-ink-2">{a.name}{a.mask && <span className="num text-muted"> ••{a.mask}</span>}</span>
                {a.type && <span className="hidden text-[12px] capitalize text-faint sm:inline">{a.type}</span>}
                {a.balance !== null ? <span className="num w-28 text-right">{money(a.balance, { currency: a.currency || 'USD' })}</span> : a.currency && <span className="num text-[12px] text-faint">{a.currency}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={`Remove ${c.institution}?`}>
        <p className="text-sm text-muted">This deletes its accounts and transactions from Pushback{c.provider === 'plaid' ? ' and revokes Plaid’s access' : c.provider === 'enablebanking' ? ' and ends the bank’s permission' : ''}. Your decisions and notes on subscriptions stay.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>Keep it</Button>
          <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate(undefined, { onSuccess: () => { setConfirm(false); toast({ tone: 'ok', text: `${c.institution} removed` }); } })}>Remove</Button>
        </div>
      </Dialog>
      {upload && (
        <Dialog open={adding} onClose={() => setAdding(false)} title={`Add a statement to ${c.institution}`} wide>
          <UploadStatement
            connectionId={c.id} defaultName={c.institution} defaultCurrency={currencies[0] || 'USD'}
            onDone={(r) => { setAdding(false); toast({ tone: 'ok', text: `Added ${r.added} transactions (${shortDate(r.from)} – ${shortDate(r.to)})` }); }}
          />
        </Dialog>
      )}
    </m.div>
  );
}

export function Accounts() {
  const { data, isLoading } = useConnections();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const welcome = params.get('welcome') === '1';
  useEffect(() => { if (welcome && data && !data.length) setOpen(true); }, [welcome, data]);
  // Back from a bank login (European banks redirect here when done).
  const linked = params.get('linked'), bankError = params.get('bank_error');
  useEffect(() => {
    if (!linked && !bankError) return;
    toast(linked ? { tone: 'ok', text: `${linked} is linked. Finding your subscriptions…` } : { tone: 'error', text: bankError! });
    setParams({}, { replace: true });
  }, [linked, bankError]); // eslint-disable-line react-hooks/exhaustive-deps -- once per return
  const close = () => { setOpen(false); if (welcome) setParams({}, { replace: true }); };

  return (
    <Page title="Accounts" subtitle="Banks, cards and statements Pushback reads from, in any country and currency. Read-only, always." actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>Link account</Button>}>
      {isLoading || !data ? (
        <div className="space-y-3"><Skeleton className="h-28 rounded-2xl" /><Skeleton className="h-28 rounded-2xl" /></div>
      ) : data.length ? (
        <m.div variants={stagger.container} initial="hidden" animate="show" className="space-y-3">
          {data.map((c) => <ConnectionCard key={c.id} c={c} />)}
        </m.div>
      ) : (
        <Card>
          <Empty icon={<Landmark className="size-5" />} title={welcome ? 'Welcome! Link your first account' : 'No accounts yet'}
            body="Link the cards and bank accounts your subscriptions are charged to, from any country. Linking more than one also helps spot the same plan paid twice."
            action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>Link account</Button>} />
        </Card>
      )}
      <div className="mt-10 grid gap-4 text-[13px] text-muted sm:grid-cols-3">
        {[
          ['Read-only', 'No one, including Pushback, can move money through these connections.'],
          ['Encrypted', 'Access tokens are sealed with AES-256-GCM using your server’s own key.'],
          ['Yours to cut', 'Remove a connection and its data is deleted, and the bank’s access is revoked.'],
        ].map(([t, b]) => (
          <div key={t} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-ink" /><p><span className="font-medium text-ink">{t}.</span> {b}</p></div>
        ))}
      </div>
      <LinkDialog open={open} onClose={close} onManual={() => setAdding(true)} />
      <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}
