import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowRight, Landmark, Plus, Search, TrendingUp, ChevronRight } from 'lucide-react';
import { useConnections, useInsights } from '../api';
import type { Item } from '../api/types';
import { Badge, Button, Card, Empty, Input, Monogram, Skeleton, Tabs } from '../components/ui';
import { Page } from '../components/Shell';
import { subtitle } from '../components/ItemSheet';
import { AddSubscriptionDialog } from '../components/AddSubscription';
import { Select } from '../components/Select';
import { money, shortDate } from '../lib/format';
import { cn } from '../lib/cn';

type Filter = 'active' | 'cancelling' | 'stopped' | 'bills' | 'hidden';
type Sort = 'cost' | 'next' | 'name';

const isCancelling = (i: Item) => i.action?.decision === 'cancel';
function bucket(i: Item): Filter {
  if (i.dismissed) return 'hidden';
  if (i.kind === 'bill') return 'bills';
  if (isCancelling(i) && i.verification?.state !== 'confirmed') return 'cancelling';
  if (i.status === 'stopped' || i.verification?.state === 'confirmed') return 'stopped';
  return 'active';
}

function Row({ item, onOpen, inGroup }: { item: Item; onOpen: () => void; inGroup?: boolean }) {
  const v = item.verification;
  const monthly = item.perYear ? item.perYear / 12 : item.amount;
  const cur = { currency: item.currency };
  return (
    <button onClick={onOpen} className={cn('group flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-sunken/70 sm:px-5', inGroup && 'pl-6 sm:pl-[68px]')}>
      {!inGroup && <Monogram name={item.manual ? item.name : item.merchant?.name || item.name} />}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className={cn('truncate text-[14px] font-medium', item.status === 'stopped' && 'text-muted')}>{inGroup ? (item.plan?.name || 'Plan') + (item.seat ? ` · seat ${item.seat.n}` : '') : item.manual ? item.name : item.merchant?.name || item.name}</p>
          {v?.state === 'charged-after-cancel' && <Badge tone="neg">Charged after cancel</Badge>}
          {v?.state === 'watching' && <Badge>Cancelling</Badge>}
          {v?.state === 'confirmed' && <Badge tone="pos">Stopped</Badge>}
          {!v && item.hikes.length > 0 && <Badge tone="warn" className="hidden sm:inline-flex"><TrendingUp className="size-3" />Price up</Badge>}
          {!v && item.duplicates.length > 0 && <Badge tone="neg" className="hidden sm:inline-flex">Double charge</Badge>}
          {item.confidence === 'low' && <Badge className="hidden sm:inline-flex">Possible</Badge>}
        </div>
        <p className="mt-0.5 truncate text-[12px] text-muted">
          {inGroup ? [item.label, item.account, item.cadence?.label].filter(Boolean).join(' · ') : subtitle(item)}
          {item.nextDate && item.status === 'active' && !v ? ` · next ${shortDate(item.nextDate)}` : item.status === 'stopped' ? ` · last ${shortDate(item.lastDate)}` : ''}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className={cn('num text-[14px]', item.status === 'stopped' && 'text-faint')}>{money(item.amount, cur)}</p>
        <p className="text-[11px] text-faint">{item.cadence && item.cadence.id !== 'monthly' && !item.usage ? `${money(monthly, cur)}/mo` : item.usage ? 'avg /mo' : ''}</p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

export function Subscriptions() {
  const { data, isLoading } = useInsights();
  const { data: conns } = useConnections();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  // Typing stays responsive: filtering the list renders at lower priority than the keystroke.
  const dq = useDeferredValue(q);
  const [sort, setSort] = useState<Sort>('cost');
  const filter = (params.get('f') as Filter) || 'active';
  const setFilter = (f: Filter) => { const p = new URLSearchParams(params); p.set('f', f); setParams(p, { replace: true }); };
  const open = (id: string) => { const p = new URLSearchParams(params); p.set('item', id); setParams(p); };

  const all = useMemo(() => (data ? [...data.subscriptions, ...data.bills] : []), [data]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { active: 0, cancelling: 0, stopped: 0, bills: 0, hidden: 0 };
    for (const i of all) c[bucket(i)]++;
    return c;
  }, [all]);

  // Group parallel seats of one service so "Claude × 2" reads as one block.
  const groups = useMemo(() => {
    const term = dq.trim().toLowerCase();
    const list = all.filter((i) => bucket(i) === filter && (!term || [i.name, i.merchant?.name, i.plan?.name, i.label, i.categoryLabel, i.sample].some((x) => x?.toLowerCase().includes(term))));
    const by = new Map<string, Item[]>();
    for (const i of list) {
      const k = i.seat ? 'svc:' + (i.merchant?.id || i.name) : i.id;
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(i);
    }
    const arr = [...by.values()].map((items) => ({ items: items.sort((a, b) => (a.seat?.n || 0) - (b.seat?.n || 0)), perYear: items.reduce((n, i) => n + (i.inDisplay?.perYear ?? i.perYear ?? 0), 0), next: Math.min(...items.map((i) => i.nextDay ?? Infinity)), name: items[0].merchant?.name || items[0].name }));
    arr.sort((a, b) => sort === 'cost' ? b.perYear - a.perYear : sort === 'next' ? a.next - b.next : a.name.localeCompare(b.name));
    return arr;
  }, [all, filter, dq, sort]);

  const total = groups.reduce((n, g) => n + g.perYear, 0);

  if (!isLoading && conns && !conns.length && data && !data.subscriptions.length) {
    return (
      <Page title="Subscriptions">
        <Card><Empty icon={<Landmark className="size-5" />} title="Nothing here yet" body="Link a bank or card and every recurring charge shows up here. Or add your subscriptions yourself, no bank needed."
          action={<div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add a subscription</Button>
            <Link to="/accounts"><Button>Link an account<ArrowRight className="size-4" /></Button></Link>
          </div>} /></Card>
        <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
      </Page>
    );
  }

  return (
    <Page title="Subscriptions" subtitle={data ? <><span className="num">{money(total / 12)}</span> a month across {groups.reduce((n, g) => n + g.items.length, 0)} {filter === 'bills' ? 'bills' : 'items'}</> : ' '}>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs layoutId="subs-filter" value={filter} onChange={setFilter} items={[
          { value: 'active', label: 'Active', count: counts.active },
          { value: 'cancelling', label: 'Cancelling', count: counts.cancelling },
          { value: 'stopped', label: 'Stopped', count: counts.stopped },
          { value: 'bills', label: 'Bills', count: counts.bills },
          ...(counts.hidden ? [{ value: 'hidden' as const, label: 'Hidden', count: counts.hidden }] : []),
        ]} />
        <div className="flex gap-2">
          <Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)} aria-label="Add a subscription"><span className="hidden sm:inline">Add</span></Button>
          <div className="relative flex-1 sm:w-56 sm:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="pl-9" aria-label="Search subscriptions" />
          </div>
          <Select label="Sort" value={sort} onChange={setSort} className="w-[150px] shrink-0" options={[{ value: 'cost', label: 'Highest cost' }, { value: 'next', label: 'Next charge' }, { value: 'name', label: 'Name' }]} />
        </div>
      </div>

      {isLoading || !data ? (
        <Card className="divide-y divide-line">{Array.from({ length: 7 }, (_, i) => <div key={i} className="flex items-center gap-3.5 px-5 py-4"><Skeleton className="size-9" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-40" /><Skeleton className="h-3 w-24" /></div><Skeleton className="h-4 w-14" /></div>)}</Card>
      ) : groups.length ? (
        <Card className="overflow-hidden">
          <ul key={filter + sort} className="divide-y divide-line">
              {groups.map((g, gi) => (
                <li key={g.items.map((i) => i.id).join('|')} className="rise" style={{ ['--i' as string]: Math.min(gi, 12) }}>
                  {g.items.length > 1 ? (
                    <div>
                      <div className="flex items-center gap-3.5 px-4 pb-1 pt-3.5 sm:px-5">
                        <Monogram name={g.name} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2"><p className="truncate text-[14px] font-medium">{g.name}</p><Badge tone="ink">{g.items.length} seats</Badge></div>
                          <p className="mt-0.5 text-[12px] text-muted">{g.items[0].categoryLabel}</p>
                        </div>
                        <div className="text-right"><p className="num text-[14px] font-medium">{money(g.perYear / 12)}</p><p className="text-[11px] text-faint">together /mo</p></div>
                        <span className="w-4" />
                      </div>
                      {g.items.map((i) => <Row key={i.id} item={i} inGroup onOpen={() => open(i.id)} />)}
                    </div>
                  ) : <Row item={g.items[0]} onOpen={() => open(g.items[0].id)} />}
                </li>
              ))}
          </ul>
        </Card>
      ) : (
        <Card>
          <Empty
            title={q ? 'Nothing matches that search' : filter === 'cancelling' ? 'Nothing being cancelled' : filter === 'stopped' ? 'Nothing stopped yet' : filter === 'hidden' ? 'Nothing hidden' : 'Nothing here'}
            body={filter === 'cancelling' ? 'Open a subscription and choose “Cancel it” to start. Pushback then watches your bank to make sure it stops.' : undefined}
          />
        </Card>
      )}

      {data && filter === 'active' && data.seenOnce.length > 0 && !q && (
        <div className="mt-10">
          <h2 className="mb-1 text-[13px] font-medium uppercase tracking-[0.08em] text-muted">Charged once</h2>
          <p className="mb-3 text-[13px] text-muted">Known subscription services seen only once. Often a yearly plan, so check whether it auto-renews.</p>
          <Card className="divide-y divide-line">
            {data.seenOnce.slice(0, 8).map((o) => (
              <div key={o.id} className="flex items-center gap-3.5 px-4 py-3 sm:px-5">
                <Monogram name={o.name} size={32} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{o.name}</p><p className="text-[12px] text-muted">{shortDate(o.date)}{o.likelyAnnual ? ' · probably yearly' : ''}</p></div>
                <span className="num text-sm">{money(o.amount, { currency: o.currency })}</span>
                {o.merchant?.url && <a href={o.merchant.url} target="_blank" rel="noreferrer" className="text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline">Check</a>}
              </div>
            ))}
          </Card>
        </div>
      )}
      <AddSubscriptionDialog open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}
