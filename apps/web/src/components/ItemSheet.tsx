import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, CircleCheck, Clock, Copy, Mail, TriangleAlert, Check, Undo2, EyeOff, TrendingUp, Trash2 } from 'lucide-react';
import { buildLetter, LETTERS, type LetterKind } from '@pushback/core';
import { api, keys, useAct, useInsights, useItemAction, useMe } from '../api';
import type { Item } from '../api/types';
import { money, shortDate, longDate, todayISO, ordinal, displayCurrency } from '../lib/format';
import { cn } from '../lib/cn';
import { Badge, Button, Input, Monogram, Sheet, Tabs, useToast, ease } from './ui';
import { Select } from './Select';

export function ItemSheetHost() {
  const [params, setParams] = useSearchParams();
  const id = params.get('item');
  const { data } = useInsights(!!id);
  const item = useMemo(() => (id && data ? [...data.subscriptions, ...data.bills].find((i) => i.id === id) ?? null : null), [id, data]);
  const [last, setLast] = useState<Item | null>(null);
  useEffect(() => { if (item) setLast(item); }, [item]);
  const close = () => { const p = new URLSearchParams(params); p.delete('item'); setParams(p, { replace: true }); };
  const shown = item ?? last;
  return (
    <Sheet open={!!id && !!item} onClose={close} label={shown ? shown.name : 'Subscription'}>
      {shown && <ItemDetail item={shown} onClose={close} />}
    </Sheet>
  );
}

export function subtitle(i: Item) {
  return [i.plan?.name, i.seat ? `Seat ${i.seat.n} of ${i.seat.of}` : null, i.label, i.usage ? 'Usage-based' : i.cadence?.label].filter(Boolean).join(' · ');
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: 'pos' | 'neg' | 'warn' }) {
  return (
    <div className="rounded-xl bg-surface p-3 hairline">
      <p className="text-[12px] text-muted">{label}</p>
      <p className={cn('num mt-1 text-[15px] font-medium', tone === 'pos' && 'text-pos', tone === 'neg' && 'text-neg', tone === 'warn' && 'text-warn')}>{value}</p>
    </div>
  );
}

function History({ item }: { item: Item }) {
  const charges = item.charges.slice(-18);
  const max = Math.max(...charges.map((c) => c.amount), 1);
  const [hover, setHover] = useState<number | null>(null);
  const h = hover !== null ? charges[hover] : charges[charges.length - 1];
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-[12px] text-muted">
        <span>{hover !== null ? shortDate(h.date) : `Last ${charges.length} charges`}</span>
        <span className="num text-ink">{money(h.amount, { currency: item.currency })}</span>
      </div>
      <div className="flex h-24 items-end gap-[3px]" onMouseLeave={() => setHover(null)}>
        {charges.map((c, i) => {
          const dup = item.duplicates.some((d) => d.date === c.date);
          const after = item.verification?.state === 'charged-after-cancel' && item.verification.charges.some((x) => x.date === c.date);
          return (
            <m.button
              key={c.date + i}
              aria-label={`${shortDate(c.date)}: ${money(c.amount, { currency: item.currency })}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)}
              initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.5, ease, delay: i * 0.02 }}
              style={{ height: `${Math.max(6, (c.amount / max) * 100)}%`, transformOrigin: 'bottom' }}
              className={cn('min-w-0 flex-1 rounded-[3px] transition-opacity', after || dup ? 'bg-neg' : 'bg-ink', hover !== null && hover !== i ? 'opacity-25' : i === charges.length - 1 ? 'opacity-100' : 'opacity-70')}
            />
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-faint"><span>{shortDate(charges[0]?.date)}</span><span>{shortDate(charges[charges.length - 1]?.date)}</span></div>
    </div>
  );
}

function VerificationBanner({ item }: { item: Item }) {
  const v = item.verification;
  if (!v || !item.action) return null;
  if (v.state === 'charged-after-cancel') {
    return (
      <div className="flex gap-3 rounded-xl bg-neg-bg p-4 text-neg">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <div className="text-sm">
          <p className="font-medium">Charged {money(v.amount, { currency: item.currency })} after you cancelled</p>
          <p className="mt-0.5 opacity-90">{v.charges.map((c) => `${shortDate(c.date)} (${money(c.amount, { currency: item.currency })})`).join(', ')}. You cancelled on {longDate(item.action.cancelledOn)}. Send the dispute letter below.</p>
        </div>
      </div>
    );
  }
  if (v.state === 'confirmed' && item.manual) {
    return (
      <div className="flex gap-3 rounded-xl bg-pos-bg p-4 text-pos">
        <CircleCheck className="mt-0.5 size-4 shrink-0" />
        <div className="text-sm">
          <p className="font-medium">Cancelled</p>
          <p className="mt-0.5 opacity-90">You cancelled on {longDate(item.action.cancelledOn)}, so it counts toward what you’ve saved. With no bank linked, check your next statement to be sure the charges stopped.</p>
        </div>
      </div>
    );
  }
  if (v.state === 'confirmed') {
    return (
      <div className="flex gap-3 rounded-xl bg-pos-bg p-4 text-pos">
        <CircleCheck className="mt-0.5 size-4 shrink-0" />
        <div className="text-sm">
          <p className="font-medium">Confirmed stopped</p>
          <p className="mt-0.5 opacity-90">The charge expected around {shortDate(v.since)} never came. You cancelled on {longDate(item.action.cancelledOn)}.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3 rounded-xl bg-sunken p-4 text-ink-2 hairline">
      <Clock className="mt-0.5 size-4 shrink-0" />
      <div className="text-sm">
        <p className="font-medium text-ink">Watching your bank feed</p>
        <p className="mt-0.5">You cancelled on {longDate(item.action.cancelledOn)}. If no charge lands by {shortDate(v.expectedBy)}, it’s confirmed. If one does, you’ll see it here.</p>
      </div>
    </div>
  );
}

const METHODS = ['Website', 'App', 'App Store / Google Play', 'Phone', 'Email', 'Chat', 'Bank / card'];

function CancelFlow({ item }: { item: Item }) {
  const toast = useToast();
  const [date, setDate] = useState(todayISO());
  const [method, setMethod] = useState('Website');
  const [confirmation, setConfirmation] = useState('');
  const save = useItemAction(item.id);
  const m = item.merchant;
  const diff = m?.diff;
  return (
    <div className="space-y-5">
      {m && (
        <div>
          <div className="mb-3 flex items-center gap-2">
            <p className="text-sm font-medium">How to cancel</p>
            {diff && <Badge tone={diff === 'hard' ? 'neg' : diff === 'medium' ? 'warn' : 'pos'}>{diff === 'easy' ? 'Easy' : diff === 'medium' ? 'Takes a few steps' : 'They make it hard'}</Badge>}
          </div>
          <ol className="space-y-2.5">
            {m.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-sm text-ink-2">
                <span className="num grid size-5 shrink-0 place-items-center rounded-full bg-sunken text-[11px] text-muted hairline">{i + 1}</span>
                <span className="pt-px">{s}</span>
              </li>
            ))}
          </ol>
          {m.note && <p className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-[13px] text-warn">{m.note}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {m.url && <a href={m.url} target="_blank" rel="noreferrer noopener"><Button size="sm" variant="primary">Open {m.name} billing<ArrowUpRight className="size-3.5" /></Button></a>}
            <a href={m.searchUrl} target="_blank" rel="noreferrer noopener"><Button size="sm" variant="ghost">Search other ways<ArrowUpRight className="size-3.5" /></Button></a>
          </div>
        </div>
      )}
      {!m && (
        <p className="text-sm text-ink-2">We don’t have a guide for this one. Look for “Billing”, “Subscription” or “Membership” in your account settings. If you can’t find a way out, send the cancel letter below and keep the email.</p>
      )}
      <div className="rounded-xl bg-surface p-4 hairline">
        <p className="text-sm font-medium">Done? Log it as proof</p>
        <p className="mt-0.5 text-[13px] text-muted">The date and confirmation number go into any letter you send later. {item.manual ? 'Pushback then counts it toward what you’ve saved.' : 'Pushback then watches your bank to make sure the charges stop.'}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-[12px] text-muted">Cancelled on<Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="space-y-1 text-[12px] text-muted">How
            <Select label="How you cancelled" value={method} onChange={setMethod} options={METHODS.map((x) => ({ value: x, label: x }))} className="text-ink" />
          </label>
          <label className="space-y-1 text-[12px] text-muted">Confirmation # <Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} placeholder="Optional" /></label>
        </div>
        <Button className="mt-4" variant="primary" icon={<Check className="size-4" />}
          onClick={() => { save.mutate({ decision: 'cancel', cancelledOn: date, method, confirmation: confirmation || null }); toast({ tone: 'ok', text: item.manual ? `Logged ${item.name} as cancelled` : `Logged. Watching for the next ${item.name} charge.` }); }}>
          I cancelled it
        </Button>
      </div>
    </div>
  );
}

function Letters({ item }: { item: Item }) {
  const { data: me } = useMe();
  const toast = useToast();
  const charged = item.verification?.state === 'charged-after-cancel';
  const [kind, setKind] = useState<LetterKind>(charged ? 'dispute' : item.action?.decision === 'cancel' ? 'refund' : 'cancel');
  const letter = useMemo(() => buildLetter(kind, {
    item: { ...item, charges: item.charges.map((c) => ({ ...c, desc: c.desc })) } as never,
    profile: { name: me?.preferences.letterName || me?.name || undefined, email: me?.email, last4: me?.preferences.last4 || undefined, cardType: me?.preferences.cardType },
    log: { date: item.action?.cancelledOn, method: item.action?.method, confirmation: item.action?.confirmation },
    todayISO: todayISO(),
    badCharges: item.verification?.state === 'charged-after-cancel'
      ? item.verification.charges.map((c) => ({ ...c, desc: item.sample }))
      : item.duplicates.length ? item.duplicates.map((d) => ({ date: d.date, amount: d.amount, desc: item.sample })) : undefined,
  }), [kind, item, me]);
  const meta = LETTERS.find((l) => l.id === kind)!;
  return (
    <div>
      <Tabs layoutId={`letter-${item.id}`} value={kind} onChange={setKind} items={LETTERS.map((l) => ({ value: l.id, label: l.title }))} />
      <p className="mt-3 text-[13px] text-muted"><span className="text-ink-2">{meta.to}.</span> {meta.when}</p>
      {letter.deadline && <p className="mt-2 text-[13px] text-warn">{letter.deadline}</p>}
      <AnimatePresence mode="wait">
        <m.pre key={kind} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
          className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-surface p-4 font-sans text-[13px] leading-relaxed text-ink-2 hairline">
          <span className="font-medium text-ink">Subject: {letter.subject}</span>{'\n\n'}{letter.body}
        </m.pre>
      </AnimatePresence>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => { navigator.clipboard?.writeText(`Subject: ${letter.subject}\n\n${letter.body}`); toast({ tone: 'ok', text: 'Letter copied' }); }}>Copy</Button>
        <a href={`mailto:?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(letter.body)}`}><Button size="sm" variant="ghost" icon={<Mail className="size-3.5" />}>Open in email</Button></a>
      </div>
      {!me?.preferences.last4 && <p className="mt-3 text-[12px] text-faint">Add your name and card’s last 4 digits in Settings to fill in the blanks.</p>}
    </div>
  );
}

function SeatLabel({ item }: { item: Item }) {
  const [v, setV] = useState(item.label ?? '');
  const save = useItemAction(item.id);
  useEffect(() => setV(item.label ?? ''), [item.label]);
  return (
    <label className="block space-y-1.5">
      <span className="text-[13px] font-medium text-ink-2">Whose account is this?</span>
      <Input value={v} placeholder="e.g. work@company.com, or “proxy seat 2”" maxLength={80}
        onChange={(e) => setV(e.target.value)} onBlur={() => { if ((item.label ?? '') !== v.trim()) save.mutate({ label: v.trim() || null }); }} />
      <span className="block text-[12px] text-muted">Helps you tell seats apart when several logins share one card.</span>
    </label>
  );
}

export function ItemDetail({ item, onClose }: { item: Item; onClose: () => void }) {
  const toast = useToast();
  const act = useItemAction(item.id);
  const decision = item.action?.decision ?? null;
  const [mode, setMode] = useState<'cancel' | null>(null);
  const remove = useAct((id: string) => api.removeManual(id), [keys.insights]);
  const v = item.verification;
  // Manual entries keep the name the person typed ("Claude Max"); detected ones use the service name.
  const title = item.manual ? item.name : item.merchant?.name || item.name;
  const statusBadge = v?.state === 'charged-after-cancel' ? <Badge tone="neg">Charged after cancel</Badge>
    : v?.state === 'confirmed' ? <Badge tone="pos">Stopped</Badge>
    : v?.state === 'watching' ? <Badge>Cancelling</Badge>
    : item.status === 'stopped' ? <Badge>No recent charges</Badge> : null;

  return (
    <div className="pb-10">
      <div className="border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div className="flex items-start gap-3.5 pr-8">
          <Monogram name={title} size={44} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[19px] font-semibold tracking-tight">{title}</h2>
            <p className="truncate text-[13px] text-muted">{subtitle(item) || item.categoryLabel}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <span className="num text-[34px] font-semibold tracking-tight">{money(item.amount, { currency: item.currency })}</span>
          {item.currency !== displayCurrency() && item.inDisplay && <span className="num text-[13px] text-muted">≈ {money(item.inDisplay.amount)}</span>}
          <span className="text-sm text-muted">{item.usage ? 'a month on average' : item.cadence ? item.cadence.label.toLowerCase() : ''}</span>
          <span className="flex flex-wrap gap-1.5">
            {statusBadge}
            {item.hikes.length > 0 && <Badge tone="warn"><TrendingUp className="size-3" />Price up</Badge>}
            {item.trial && <Badge tone="warn">Trial ended</Badge>}
            {item.confidence === 'low' && <Badge>Possible</Badge>}
            {item.manual && <Badge>Added by you</Badge>}
          </span>
        </div>
      </div>

      <div className="space-y-7 px-5 pt-5 sm:px-6">
        <VerificationBanner item={item} />

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Fact label="Next charge" value={item.nextDate && !(v && v.state !== 'charged-after-cancel') ? shortDate(item.nextDate) : '—'} />
          <Fact label="Per year" value={money(item.perYear, { currency: item.currency })} />
          {item.manual ? <Fact label="Per month" value={money((item.perYear ?? 0) / 12, { currency: item.currency })} /> : <Fact label="Paid so far" value={money(item.total, { cents: false, currency: item.currency })} />}
          <Fact label={item.billingDay ? 'Bills on the' : 'Charges'} value={item.billingDay ? ordinal(item.billingDay) : String(item.count)} />
        </div>
        {item.account && <p className="-mt-4 text-[12px] text-muted">Charged to {item.account} · since {shortDate(item.firstDate)}</p>}

        {item.hikes.map((h) => (
          <div key={h.date} className="flex items-center justify-between rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
            <span>Went from <span className="num">{money(h.from, { currency: item.currency })}</span> to <span className="num">{money(h.to, { currency: item.currency })}</span> on {shortDate(h.date)}</span>
            <span className="num font-medium">+{money((h.to - h.from) * (item.cadence?.perYear || 12), { cents: false, currency: item.currency })}/yr</span>
          </div>
        ))}

        {item.charges.length > 1 && <History item={item} />}

        {(item.seat || item.category === 'ai' || item.label) && <SeatLabel item={item} />}

        {/* Decide */}
        <section>
          {decision === 'keep' && (
            <div className="flex items-center justify-between rounded-xl bg-surface p-4 hairline">
              <p className="text-sm"><span className="font-medium">You’re keeping this.</span> <span className="text-muted">It stays out of your to-do list.</span></p>
              <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={() => act.mutate(null)}>Undo</Button>
            </div>
          )}
          {decision === 'cancel' && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-surface p-4 hairline">
              <p className="text-sm text-ink-2">Logged as cancelled {item.action?.method ? `by ${item.action.method.toLowerCase()} ` : ''}on {shortDate(item.action?.cancelledOn)}{item.action?.confirmation ? ` · #${item.action.confirmation}` : ''}.</p>
              <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={() => { act.mutate(null); toast({ tone: 'ok', text: 'Cancellation removed' }); }}>Undo</Button>
            </div>
          )}
          {!decision && mode !== 'cancel' && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" onClick={() => { act.mutate({ decision: 'keep' }); toast({ tone: 'ok', text: `Keeping ${item.name}`, action: { label: 'Undo', run: () => act.mutate(null) } }); }}>Keep it</Button>
              <Button size="lg" variant="primary" onClick={() => setMode('cancel')}>Cancel it</Button>
            </div>
          )}
          <AnimatePresence>
            {!decision && mode === 'cancel' && (
              <m.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }} className="overflow-hidden">
                <CancelFlow item={item} />
              </m.div>
            )}
          </AnimatePresence>
        </section>

        <section>
          <p className="mb-3 text-sm font-medium">Letters</p>
          <Letters item={item} />
        </section>

        <div className="flex flex-wrap gap-2 border-t border-line pt-5">
          {item.manual ? (
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={remove.isPending}
              onClick={() => remove.mutate(item.id.slice('manual:'.length), { onSuccess: () => { onClose(); toast({ tone: 'ok', text: `Removed ${item.name}` }); } })}>
              Remove it
            </Button>
          ) : <Button size="sm" variant="ghost" icon={<EyeOff className="size-3.5" />}
            onClick={() => { act.mutate({ dismissed: true }); onClose(); toast({ tone: 'ok', text: `Hidden ${item.name}`, action: { label: 'Undo', run: () => act.mutate({ dismissed: false }) } }); }}>
            Not a subscription? Hide it
          </Button>}
        </div>
        {!item.manual && <p className="text-[12px] text-faint">Shows on your statement as “{item.sample}”.</p>}
      </div>
    </div>
  );
}
