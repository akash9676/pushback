import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { m } from 'motion/react';
import { ArrowRight, Bot, CalendarClock, Plus, RefreshCw, TriangleAlert, TrendingUp, X, Copy, Sparkles, Receipt, Landmark, Layers, CircleCheck } from 'lucide-react';
import { api, keys, useAct, useConnections, useInsights, useItemAction, useMe } from '../api';
import type { Alert, Insights } from '../api/types';
import { Badge, Button, Card, CountUp, Dialog, Empty, Field, Input, Monogram, SectionTitle, Skeleton, useToast, ease } from '../components/ui';
import { Page, stagger } from '../components/Shell';
import { AddSubscriptionDialog } from '../components/AddSubscription';
import { money, shortDate, inDays, ago, todayISO, ordinal } from '../lib/format';
import { cn } from '../lib/cn';

const ALERT_ICON: Record<string, typeof TriangleAlert> = {
  'charged-after-cancel': TriangleAlert, duplicate: Copy, hike: TrendingUp, trial: Sparkles, renewal: CalendarClock, seats: Bot, overlap: Layers, small: Receipt, fees: Landmark, once: CalendarClock,
};

function greeting(name?: string) {
  const h = new Date().getHours();
  const g = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${g}, ${name.split(' ')[0]}` : g;
}

function Stat({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <p className="text-[12px] text-muted">{label}</p>
      <CountUp value={value} format={(n) => money(n, { cents: false })} className={cn('mt-1 block text-[20px] font-semibold', tone === 'pos' && 'text-pos', tone === 'neg' && 'text-neg')} />
      {sub && <p className="mt-0.5 truncate text-[12px] text-muted">{sub}</p>}
    </div>
  );
}

function CategoryBar({ data }: { data: Insights }) {
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of [...data.subscriptions, ...data.bills.filter((b) => b.usage)]) if (s.status === 'active' && !s.dismissed) m.set(s.categoryLabel, (m.get(s.categoryLabel) || 0) + (s.inDisplay?.perYear ?? s.perYear ?? 0));
    const list = [...m].sort((a, b) => b[1] - a[1]);
    const top = list.slice(0, 5);
    const rest = list.slice(5).reduce((n, [, v]) => n + v, 0);
    if (rest > 0) top.push(['Everything else', rest]);
    return top;
  }, [data]);
  const total = cats.reduce((n, [, v]) => n + v, 0) || 1;
  const shades = [92, 70, 52, 36, 24, 14];
  return (
    <div>
      <div className="flex h-2.5 gap-[3px] overflow-hidden rounded-full">
        {cats.map(([k, v], i) => (
          <m.div key={k} title={`${k}: ${money(v, { cents: false })}/yr`} initial={{ flexGrow: 0 }} animate={{ flexGrow: v / total }} transition={{ duration: 0.9, ease, delay: 0.2 + i * 0.05 }}
            className="h-full min-w-[3px] rounded-full" style={{ flexBasis: 0, background: `color-mix(in oklab, var(--ink) ${shades[i]}%, var(--sunken))` }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
        {cats.map(([k, v], i) => (
          <li key={k} className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="size-2 shrink-0 rounded-full" style={{ background: `color-mix(in oklab, var(--ink) ${shades[i]}%, var(--sunken))` }} />
            <span className="truncate text-ink-2">{k}</span>
            <span className="num ml-auto text-muted">{money(v / 12, { cents: false })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AlertRow({ a, onOpen, index }: { a: Alert; onOpen: (id: string) => void; index: number }) {
  const toast = useToast();
  const dismiss = useItemAction('alert:' + a.key);
  const Icon = ALERT_ICON[a.type] || TriangleAlert;
  const urgent = a.type === 'charged-after-cancel' || a.type === 'duplicate';
  const target = a.itemId || a.itemIds?.[0];
  return (
    <li style={{ ['--i' as string]: index }}
      className="rise group relative flex gap-3.5 px-5 py-4">
      <div className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', urgent ? 'bg-neg-bg text-neg' : a.type === 'hike' || a.type === 'trial' || a.type === 'renewal' ? 'bg-warn-bg text-warn' : 'bg-sunken text-ink-2 hairline')}>
        <Icon className="size-4" />
      </div>
      <button className="min-w-0 flex-1 text-left" onClick={() => target && onOpen(target)} disabled={!target}>
        <p className="text-[14px] font-medium leading-snug">{a.title}</p>
        <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted">{a.body}</p>
      </button>
      {a.money ? <span className={cn('num hidden shrink-0 pt-0.5 text-[13px] sm:block', urgent ? 'text-neg' : 'text-ink-2')}>{money(a.money, { cents: false })}{a.type !== 'duplicate' && a.type !== 'charged-after-cancel' && a.type !== 'fees' && a.type !== 'once' && a.type !== 'renewal' ? '/yr' : ''}</span> : null}
      {a.type !== 'charged-after-cancel' && (
        <button aria-label="Dismiss" title="Dismiss" onClick={() => { dismiss.mutate({ dismissed: true }); toast({ tone: 'ok', text: 'Dismissed', action: { label: 'Undo', run: () => dismiss.mutate(null) } }); }}
          className="absolute right-2 top-2 grid size-7 place-items-center rounded-full text-faint opacity-100 transition-opacity hover:bg-sunken hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100">
          <X className="size-3.5" />
        </button>
      )}
    </li>
  );
}

function TrialDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [price, setPrice] = useState('');
  const add = useAct((t: { name: string; endsOn: string; price: number | null }) => api.addTrial(t));
  return (
    <Dialog open={open} onClose={onClose} title="Track a free trial">
      <p className="mb-5 text-sm text-muted">Trials don’t show on your statement until they charge you. Add one and it appears in Coming up and in your calendar feed, three days early.</p>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        add.mutate({ name: name.trim(), endsOn, price: price ? Number(price) : null }, { onSuccess: () => { toast({ tone: 'ok', text: `Tracking ${name}` }); setName(''); setEndsOn(''); setPrice(''); onClose(); } });
      }}>
        <Field label="Service">{(id) => <Input id={id} required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Duolingo Max" autoFocus />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Trial ends">{(id) => <Input id={id} type="date" required min={todayISO()} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
          <Field label="Then costs">{(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Optional" />}</Field>
        </div>
        <Button type="submit" variant="primary" className="w-full" loading={add.isPending} disabled={!name.trim() || !endsOn}>Add trial</Button>
      </form>
    </Dialog>
  );
}

export function Overview() {
  const { data: me } = useMe();
  const { data, isLoading } = useInsights();
  const { data: conns } = useConnections();
  const [, setParams] = useSearchParams();
  const [showAll, setShowAll] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const syncAll = useAct(async () => { for (const c of conns || []) await api.sync(c.id); }, [keys.insights, keys.connections]);
  const removeTrial = useAct((id: string) => api.removeTrial(id));
  const open = (id: string) => setParams({ item: id });

  if (isLoading || !data || !conns) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 w-full rounded-2xl" />
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]"><Skeleton className="h-80 rounded-2xl" /><Skeleton className="h-80 rounded-2xl" /></div>
      </div>
    );
  }

  if (!conns.length && !data.subscriptions.length) {
    return (
      <Page title={greeting(me?.name)} subtitle="Let’s find out what you’re paying for.">
        <Card>
          <Empty icon={<Landmark className="size-5" />} title="Two ways to start"
            body="Link a bank or upload a statement, from any country and in any currency, and Pushback finds every recurring charge. It can’t move money. Or add your subscriptions yourself, no bank needed."
            action={<div className="flex flex-wrap justify-center gap-2">
              <Link to="/accounts"><Button variant="primary">Link an account<ArrowRight className="size-4" /></Button></Link>
              <Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add them yourself</Button>
            </div>} />
        </Card>
        <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
      </Page>
    );
  }

  const t = data.totals;
  const alerts = data.alerts;
  const visibleAlerts = showAll ? alerts : alerts.slice(0, 5);
  const seatServices = data.services.filter((s) => s.category === 'ai' || s.seats > 1);
  const syncing = conns.some((c) => c.status === 'syncing') || syncAll.isPending;

  return (
    <Page
      title={greeting(me?.name)}
      subtitle={conns.length
        ? <>Synced {ago(data.lastSyncedAt)} · {conns.reduce((n, c) => n + c.accounts.length, 0)} accounts · {data.range.months} months of history</>
        : <>{t.activeCount} subscription{t.activeCount === 1 ? '' : 's'} added by you · <Link to="/accounts" className="underline-offset-4 hover:text-ink hover:underline">link a bank</Link> to find the rest</>}
      actions={<div className="flex gap-2">
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Add</Button>
        {conns.length > 0 && <Button size="sm" icon={<RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />} disabled={syncing} onClick={() => syncAll.mutate(undefined, { onSuccess: () => toast({ tone: 'ok', text: 'Up to date' }) })}>{syncing ? 'Syncing' : 'Sync'}</Button>}
      </div>}
    >
      <m.div variants={stagger.container} initial="hidden" animate="show" className="space-y-10">
        {/* Hero numbers */}
        <m.div variants={stagger.item}>
          <Card className="overflow-hidden">
            <div className="grid md:grid-cols-[1.25fr_2fr]">
              <div className="border-b border-line p-6 md:border-b-0 md:border-r">
                <p className="text-[13px] text-muted">Subscriptions each month</p>
                <CountUp value={t.perMonth} format={(n) => money(n)} className="mt-2 block text-[40px] font-semibold leading-none tracking-[-0.03em] sm:text-[44px]" />
                <p className="mt-3 text-[13px] text-muted"><span className="num text-ink-2">{money(t.perYear, { cents: false })}</span> a year · {t.activeCount} active</p>
                {data.currencies && data.currencies.length > 1 && (
                  <p className="mt-1.5 text-[12px] text-faint" title={data.currencies.join(', ')}>
                    {data.currencies.length} currencies, shown in {data.currency} at {data.rates?.approximate || !data.rates?.date ? 'approximate rates' : `ECB rates of ${shortDate(data.rates.date)}`}
                  </p>
                )}
              </div>
              {/* Bills and bank fees come only from bank data, so without a bank there are just two tiles. */}
              <div className={conns.length
                ? 'grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x [&>*:nth-child(-n+2)]:border-b [&>*:nth-child(-n+2)]:border-line sm:[&>*]:border-b-0'
                : 'grid grid-cols-2 divide-x divide-line'}>
                <Stat label="Saved" value={t.saved.perYear} sub={t.saved.count ? `per year · ${money(t.saved.soFar, { cents: false })} so far` : 'Cancel something to start'} tone={t.saved.perYear ? 'pos' : undefined} />
                <Stat label="AI tools" value={t.ai.perMonth} sub={t.ai.seats ? `${t.ai.seats} plan${t.ai.seats === 1 ? '' : 's'} · per month` : 'per month'} />
                {conns.length > 0 && <>
                  <Stat label="Bills" value={t.billsPerYear / 12} sub="utilities, phone, insurance" />
                  <Stat label="Bank fees" value={data.feeTotal} sub={`over ${data.range.months} months`} tone={data.feeTotal ? 'neg' : undefined} />
                </>}
              </div>
            </div>
            <div className="border-t border-line px-6 py-5"><CategoryBar data={data} /></div>
          </Card>
        </m.div>

        <div className="grid gap-10 lg:grid-cols-[1.45fr_1fr]">
          {/* Attention */}
          <m.section variants={stagger.item}>
            <SectionTitle action={alerts.length > 5 && <button onClick={() => setShowAll((v) => !v)} className="text-[13px] text-muted hover:text-ink">{showAll ? 'Show less' : `All ${alerts.length}`}</button>}>Needs a look</SectionTitle>
            <Card>
              {alerts.length ? (
                <ul className="divide-y divide-line">
                  {visibleAlerts.map((a, i) => <AlertRow key={a.key} a={a} index={i} onOpen={open} />)}
                </ul>
              ) : <Empty icon={<CircleCheck className="size-5" />} title="Nothing needs you right now" body="No price hikes, duplicates or surprise renewals. We’ll flag the next one." />}
            </Card>
          </m.section>

          <div className="space-y-10">
            {/* Coming up */}
            <m.section variants={stagger.item}>
              <SectionTitle action={<button onClick={() => setTrialOpen(true)} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><Plus className="size-3.5" />Track a trial</button>}>Coming up</SectionTitle>
              <Card className="p-1.5">
                {data.upcoming.length ? (
                  <ul>
                    {data.upcoming.slice(0, 7).map((u) => (
                      <li key={u.itemId + u.date}>
                        <button onClick={() => !u.itemId.startsWith('trial:') && open(u.itemId)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sunken">
                          <div className="num w-11 shrink-0 text-center leading-tight">
                            <p className="text-[10px] uppercase tracking-wider text-muted">{new Date(u.date + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</p>
                            <p className="text-[17px] font-semibold">{Number(u.date.slice(8))}</p>
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className={cn('truncate text-sm font-medium', u.cancelling && 'text-muted line-through decoration-1')}>{u.name}</p>
                            <p className="truncate text-[12px] text-muted">{u.kind === 'trial' ? 'Free trial ends' : u.plan || inDays(u.inDays)}{u.kind !== 'trial' && u.plan ? ` · ${inDays(u.inDays)}` : ''}</p>
                          </div>
                          {u.kind === 'trial' ? (
                            <span role="button" tabIndex={0} aria-label="Remove trial" onClick={(e) => { e.stopPropagation(); removeTrial.mutate(u.itemId.slice(6)); }} className="grid size-7 place-items-center rounded-full text-faint hover:bg-surface hover:text-ink"><X className="size-3.5" /></span>
                          ) : <span className="num text-sm">{money(u.amount, { currency: u.currency })}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="px-4 py-6 text-center text-sm text-muted">No charges expected in the next six weeks.</p>}
              </Card>
            </m.section>

            {/* AI & seats */}
            {seatServices.length > 0 && (
              <m.section variants={stagger.item}>
                <SectionTitle>AI tools and seats</SectionTitle>
                <Card className="divide-y divide-line">
                  {seatServices.map((s) => (
                    <button key={s.id} onClick={() => open(s.itemIds[0])} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-sunken/60">
                      <Monogram name={s.name} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium">{s.name}</p>
                          {s.seats > 1 && <Badge tone="ink">{s.seats} seats</Badge>}
                          {s.usage && <Badge>usage</Badge>}
                        </div>
                        <p className="mt-0.5 truncate text-[12px] text-muted">
                          {s.plans.length ? s.plans.join(' + ') : 'Pay as you go'}
                          {s.renewals.length > 1 ? ` · renews ${s.renewals.map((r) => ordinal(r.billingDay)).join(', ')}` : s.renewals[0] ? ` · next ${shortDate(s.renewals[0].date)}` : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="num text-sm">{money(s.perMonth)}</p>
                        <p className="text-[11px] text-faint">a month</p>
                      </div>
                    </button>
                  ))}
                </Card>
              </m.section>
            )}
          </div>
        </div>

        {data.warnings.length > 0 && <p className="text-[13px] text-muted">{data.warnings[0]}</p>}
      </m.div>
      <TrialDialog open={trialOpen} onClose={() => setTrialOpen(false)} />
      <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}
