import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarClock, Copy, Download, LogOut, Monitor, Smartphone, Trash2, Check, KeyRound, ShieldCheck } from 'lucide-react';
import { api, keys, useAct, useMe, IS_DEMO, IS_CLOUD } from '../api';
import { ApiError, type SessionInfo } from '../api/types';
import { Badge, Button, Card, Dialog, Field, Input, Skeleton, useToast } from '../components/ui';
import { Page, ThemeToggle } from '../components/Shell';
import { ago } from '../lib/format';
import { DISPLAY_OPTIONS } from '../lib/currency';
import { PlanPanel } from '../components/Plan';
import { Select } from '../components/Select';

function Section({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-line py-8 first:border-t-0 first:pt-0 md:grid-cols-[240px_1fr] md:gap-10">
      <div>
        <h2 className="font-medium">{title}</h2>
        {desc && <p className="mt-1 text-[13px] leading-relaxed text-muted">{desc}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function device(ua: string) {
  const mobile = /iPhone|Android|Mobile/i.test(ua);
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) && !mobile ? 'macOS' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
  return { mobile, label: [browser, os].filter(Boolean).join(' on ') };
}

const EVENT_LABEL: Record<string, string> = {
  signup: 'Created account', login: 'Signed in', login_failed: 'Failed sign-in attempt', logout: 'Signed out', password_changed: 'Changed password',
  session_revoked: 'Signed out a device', sessions_revoked: 'Signed out other devices', connection_added: 'Linked an account', connection_removed: 'Removed an account',
  connection_error: 'Account sync failed', export: 'Exported data', profile_updated: 'Updated profile', calendar_rotated: 'Created calendar link',
  subscription_cancelled: 'Logged a cancellation', subscription_kept: 'Marked a subscription as kept',
  plan_upgraded: 'Started Pro', plan_downgraded: 'Moved to the free plan',
};

export function Settings() {
  const { data: me } = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [letterName, setLetterName] = useState('');
  const [last4, setLast4] = useState('');
  const [cardType, setCardType] = useState<'credit' | 'debit'>('credit');
  useEffect(() => {
    if (!me) return;
    setName(me.name); setLetterName(me.preferences.letterName || ''); setLast4(me.preferences.last4 || ''); setCardType(me.preferences.cardType || 'credit');
  }, [me]);

  const profile = useAct(() => api.updateProfile({ name, preferences: { letterName, last4, cardType } }), [keys.me]);
  const sessions = useQuery({ queryKey: keys.sessions, queryFn: () => api.sessions() });
  const activity = useQuery({ queryKey: keys.activity, queryFn: () => api.activity() });
  const revoke = useAct((id: string) => api.revokeSession(id), [keys.sessions]);
  const revokeOthers = useAct(() => api.revokeOtherSessions(), [keys.sessions, keys.activity]);
  const currency = useAct((c: string) => api.updateProfile({ currency: c }), [keys.me, keys.insights]);

  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const changePw = useAct(() => api.changePassword(pw.current || undefined, pw.next), [keys.sessions, keys.activity, keys.me]);

  const [calUrl, setCalUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const makeCal = useAct(() => api.createCalendarFeed(), [keys.me]);
  const killCal = useAct(() => api.disableCalendarFeed(), [keys.me]);

  const [del, setDel] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [delPw, setDelPw] = useState('');
  const [delError, setDelError] = useState<string | null>(null);
  const remove = useAct(() => api.deleteAccount(confirm, delPw || undefined), []);

  // Back from Stripe Checkout. The webhook usually lands within a second or two, so re-check briefly.
  const [params, setParams] = useSearchParams();
  const billingResult = params.get('billing');
  useEffect(() => {
    if (!billingResult) return;
    setParams({}, { replace: true });
    if (billingResult !== 'success') return;
    toast({ tone: 'ok', text: 'Thanks! Pro is on its way.' });
    let n = 0;
    const t = setInterval(async () => {
      await qc.invalidateQueries({ queryKey: keys.me });
      if (++n >= 6 || qc.getQueryData<{ plan?: { tier: string } }>(keys.me)?.plan?.tier === 'pro') clearInterval(t);
    }, 1500);
    return () => clearInterval(t);
  }, [billingResult]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!me) return <Page title="Settings"><Skeleton className="h-64 rounded-2xl" /></Page>;
  const calLocked = me.plan?.tier === 'free';

  const exportData = async () => {
    const blob = await api.exportData();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pushback-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <Page title="Settings" subtitle={me.email}>
      <Card className="px-5 py-7 sm:px-8">
        {me.plan?.billing ? (
          <Section title="Plan" desc={me.plan.tier === 'pro' ? 'You’re on Pushback Pro.' : 'Pro adds the features that cost money to host.'}>
            <PlanPanel plan={me.plan} />
          </Section>
        ) : (
          <Section title="Plan" desc={IS_DEMO ? 'The demo has every feature unlocked.' : 'Self-hosted: every feature is unlocked, free.'}>
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm"><Badge tone="ink">{IS_DEMO ? 'Demo' : 'Self-hosted'}</Badge>Unlimited banks, background sync, calendar feed.</p>
              <Link to="/pricing" className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">Compare plans<ArrowRight className="size-3.5" /></Link>
            </div>
          </Section>
        )}
        <Section title="Profile" desc="Your name and card details fill in cancellation and dispute letters. We never store full card numbers.">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); profile.mutate(undefined, { onSuccess: () => toast({ tone: 'ok', text: 'Saved' }), onError: (err) => toast({ tone: 'error', text: (err as Error).message }) }); }}>
            <Field label="Display name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
            <Field label="Name for letters" hint="As it appears on your card. Leave blank to use your display name.">{(id) => <Input id={id} value={letterName} onChange={(e) => setLetterName(e.target.value)} maxLength={120} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Card’s last 4 digits">{(id) => <Input id={id} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="4242" className="num" />}</Field>
              <Field label="Card type">{(id) => (
                <Select id={id} value={cardType} onChange={setCardType} options={[{ value: 'credit', label: 'Credit card' }, { value: 'debit', label: 'Debit card' }]} />
              )}</Field>
            </div>
            <p className="text-[12px] text-muted">Credit cards give you dispute rights under the Fair Credit Billing Act. Debit cards use Regulation E stop-payment and error rules. Letters change accordingly.</p>
            <Button type="submit" variant="primary" loading={profile.isPending}>Save profile</Button>
          </form>
        </Section>

        <Section title="Currency" desc="Banks in different countries keep their own currencies. Totals are converted into this one with the European Central Bank’s daily rates.">
          <div className="max-w-sm">
            <Select label="Show totals in" value={/^[A-Z]{3}$/.test(me.currency) ? me.currency : 'auto'}
              onChange={(c) => currency.mutate(c, { onSuccess: () => toast({ tone: 'ok', text: c === 'auto' ? 'Totals follow your charges' : `Totals now in ${c}` }), onError: (err) => toast({ tone: 'error', text: (err as Error).message }) })}
              options={DISPLAY_OPTIONS} />
          </div>
        </Section>

        <Section title="Appearance">
          <ThemeToggle />
        </Section>

        <Section title="Sign-in" desc={me.workos ? 'You sign in through WorkOS: passkeys, Google or a magic link.' : 'Changing your password signs out every other device.'}>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {me.workos && <Badge><KeyRound className="size-3" />WorkOS</Badge>}
              {me.hasPassword && <Badge>Password</Badge>}
              {me.emailVerified && <Badge tone="pos"><Check className="size-3" />Email verified</Badge>}
            </div>
            {(me.hasPassword || !me.workos) && (
              <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => {
                e.preventDefault(); setPwError(null);
                changePw.mutate(undefined, { onSuccess: () => { setPw({ current: '', next: '' }); toast({ tone: 'ok', text: 'Password changed. Other devices were signed out.' }); }, onError: (err) => setPwError(err instanceof ApiError ? err.message : 'Could not change password.') });
              }}>
                {me.hasPassword && <Field label="Current password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />}</Field>}
                <Field label={me.hasPassword ? 'New password' : 'Set a password'}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />}</Field>
                <Button type="submit" loading={changePw.isPending} disabled={pw.next.length < 10}>Update</Button>
              </form>
            )}
            {pwError && <p className="text-[13px] text-neg">{pwError}</p>}
          </div>
        </Section>

        {!IS_CLOUD && (
        <Section title="Devices" desc="Everywhere you’re signed in. Sign out anything you don’t recognise.">
          {sessions.data ? (
            <div className="space-y-3">
              <ul className="divide-y divide-line rounded-xl hairline">
                {sessions.data.map((s: SessionInfo) => {
                  const d = device(s.userAgent);
                  return (
                    <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                      {d.mobile ? <Smartphone className="size-4 text-muted" /> : <Monitor className="size-4 text-muted" />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{d.label}{s.current && <Badge tone="pos" className="ml-2">This device</Badge>}</p>
                        <p className="truncate text-[12px] text-muted">{s.ip} · active {ago(s.lastSeenAt)}</p>
                      </div>
                      {!s.current && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
                    </li>
                  );
                })}
              </ul>
              {sessions.data.length > 1 && <Button size="sm" icon={<LogOut className="size-3.5" />} loading={revokeOthers.isPending} onClick={() => revokeOthers.mutate(undefined, { onSuccess: (n) => toast({ tone: 'ok', text: `Signed out ${n} other device${n === 1 ? '' : 's'}` }) })}>Sign out all other devices</Button>}
            </div>
          ) : <Skeleton className="h-16 rounded-xl" />}
        </Section>
        )}

        <Section title="Calendar" desc={IS_DEMO ? 'Download your renewals and trial end dates as a calendar file.' : 'A private link your calendar app checks for renewals and trial ends. No notifications or app needed.'}>
          {calLocked ? (
            <p className="text-sm text-muted">The calendar feed is part of Pro. Upgrade under Plan above.</p>
          ) : <div className="space-y-3">
            {calUrl && !IS_DEMO && (
              <div className="flex items-center gap-2 rounded-xl bg-sunken p-2 pl-3 hairline">
                <code className="mono min-w-0 flex-1 truncate text-[12px]">{calUrl}</code>
                <Button size="sm" icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} onClick={() => { navigator.clipboard?.writeText(calUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy'}</Button>
              </div>
            )}
            {calUrl && !IS_DEMO && <p className="text-[12px] text-muted">Copy it now. For your privacy it’s only shown once. In Google Calendar: Other calendars → From URL. In Apple Calendar: File → New Calendar Subscription.</p>}
            <div className="flex flex-wrap gap-2">
              <Button icon={<CalendarClock className="size-4" />} loading={makeCal.isPending} onClick={() => makeCal.mutate(undefined, {
                onSuccess: ({ url }) => {
                  if (IS_DEMO) { const a = document.createElement('a'); a.href = url; a.download = 'pushback.ics'; a.click(); } else setCalUrl(url);
                },
              })}>{IS_DEMO ? 'Download .ics' : me.calendar ? 'Create a new link' : 'Create calendar link'}</Button>
              {me.calendar && !IS_DEMO && <Button variant="ghost" onClick={() => killCal.mutate(undefined, { onSuccess: () => { setCalUrl(null); toast({ tone: 'ok', text: 'Calendar link turned off' }); } })}>Turn off</Button>}
            </div>
            {me.calendar && !calUrl && !IS_DEMO && <p className="text-[12px] text-muted">A link is active. Creating a new one turns the old one off.</p>}
          </div>}
        </Section>

        <Section title="Your data" desc="Everything Pushback knows about you, in one file. Or delete it all, permanently.">
          <div className="flex flex-wrap gap-2">
            <Button icon={<Download className="size-4" />} onClick={exportData}>Export as JSON</Button>
            <Button variant="ghost" className="text-neg hover:bg-neg-bg hover:text-neg" icon={<Trash2 className="size-4" />} onClick={() => setDel(true)}>Delete account</Button>
          </div>
        </Section>

        <Section title="Activity" desc="Sign-ins and changes to your account.">
          {activity.data ? (
            activity.data.length ? (
              <ul className="space-y-2.5">
                {activity.data.slice(0, 12).map((e) => (
                  <li key={e.id} className="flex items-center gap-3 text-sm">
                    <ShieldCheck className={`size-3.5 shrink-0 ${e.type === 'login_failed' || e.type === 'connection_error' ? 'text-neg' : 'text-faint'}`} />
                    <span className="min-w-0 flex-1 truncate">{EVENT_LABEL[e.type] || e.type}</span>
                    <span className="shrink-0 text-[12px] text-muted">{ago(e.at)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nothing yet.</p>
          ) : <Skeleton className="h-24 rounded-xl" />}
        </Section>
      </Card>

      <Dialog open={del} onClose={() => setDel(false)} title="Delete your account?">
        <p className="text-sm text-muted">This permanently deletes your account, linked banks, transactions, decisions and history{IS_DEMO ? '' : ', and revokes bank access'}. It can’t be undone. Export your data first if you want a copy.</p>
        <form className="mt-5 space-y-4" onSubmit={(e) => {
          e.preventDefault(); setDelError(null);
          remove.mutate(undefined, { onSuccess: () => { qc.clear(); nav('/'); }, onError: (err) => setDelError(err instanceof ApiError ? err.message : 'Could not delete.') });
        }}>
          <Field label={`Type ${me.email} to confirm`}>{(id) => <Input id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
          {me.hasPassword && !IS_DEMO && <Field label="Password">{(id) => <Input id={id} type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" />}</Field>}
          {delError && <p className="text-[13px] text-neg">{delError}</p>}
          <Button type="submit" variant="danger" className="w-full" loading={remove.isPending} disabled={confirm.trim().toLowerCase() !== me.email.toLowerCase()}>Delete everything</Button>
        </form>
      </Dialog>
    </Page>
  );
}
