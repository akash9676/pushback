import { useEffect, useState, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { m } from 'motion/react';
import { ArrowRight, Check, Copy, Lock, Server } from 'lucide-react';
import { IS_MARKETING, useConfig, useMe } from '../api';
import { PRO_FEATURES } from '../components/Plan';
import { cn } from '../lib/cn';
import { Button, Logo, Monogram, Badge, Skeleton, REPO_URL, GithubMark, ease, spring } from '../components/ui';
import { ThemeToggle } from '../components/Shell';

const HERO_ROWS = [
  { name: 'Claude', sub: 'Max 20x · seat 1 of 2', amount: '$200.00', tag: null },
  { name: 'Claude', sub: 'Max 20x · seat 2 of 2', amount: '$200.00', tag: null },
  { name: 'Netflix', sub: 'Price up 16% in March', amount: '$17.99', tag: 'hike' },
  { name: 'Adobe Creative Cloud', sub: 'Cancelled Oct 2 · no charge since', amount: '$59.99', tag: 'stopped' },
  { name: 'Audible', sub: 'Trial became paid', amount: '$14.95', tag: 'trial' },
];

const GAPS = [
  ['Seats, not “duplicates”', 'Three Claude or ChatGPT plans behind a CLI proxy show as three seats, each with its plan tier, card and renewal day. No false “you were charged twice”.'],
  ['Proof it stopped', 'Log the date and confirmation number. Pushback watches your bank feed and tells you when the next charge didn’t come, or that it did.'],
  ['Letters that cite the law', 'Charged after cancelling? Get a ready-to-send dispute, refund or stop-payment letter with the deadlines from the Fair Credit Billing Act and Regulation E.'],
  ['Price hikes in yearly dollars', '“$15.49 → $17.99” is easy to miss. “+$30 a year” is not.'],
  ['Annual renewals, 60 days early', 'Yearly plans rarely refund after they renew. You hear about them while you can still act.'],
  ['Trials that turned into charges', 'Spots the $0.99 → $14.95 jump and adds trial end dates to your calendar.'],
  ['A calendar feed, not more notifications', 'Subscribe once from Google, Apple or Outlook. Renewals and trial ends show up where you already look.'],
  ['Bank fees you can ask back', 'Overdraft, foreign transaction and late fees, with a short script for asking the bank to refund them.'],
  ['Banks in every country, every currency', 'Link European banks directly (open banking), US and Canadian ones through Plaid or SimpleFIN, and upload a statement from anywhere else. ₹649, €13.99 and $20 stay as charged; totals add up in your currency.'],
];

/** The app uses hash routing (#/path), so in-page links scroll by id instead of changing the hash. */
function jump(id: string) {
  return (e: MouseEvent) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
}

export function Landing({ section }: { section?: 'pricing' } = {}) {
  const meQuery = useMe();
  // The marketing site has no account of its own; the demo account lives in the live preview.
  const me = IS_MARKETING ? null : meQuery.data;
  const [copied, setCopied] = useState(false);
  const { data: config } = useConfig();
  const billing = config?.billing?.enabled ? config.billing : null;
  const showPricing = IS_MARKETING || !!billing;
  // /pricing opens the page scrolled to the plans.
  useEffect(() => {
    if (!section || !showPricing) return;
    const t = setTimeout(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }), 50);
    return () => clearTimeout(t);
  }, [section, showPricing]);
  const cmd = 'git clone https://github.com/akash9676/pushback && cd pushback && docker compose up -d';

  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="mx-auto flex h-16 max-w-[1080px] items-center justify-between px-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-2">
          {showPricing && <a href="#/pricing" onClick={jump('pricing')} className="hidden h-9 items-center rounded-lg px-3 text-sm text-muted hover:text-ink sm:inline-flex">Pricing</a>}
          <ThemeToggle className="hidden sm:inline-flex" />
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink" aria-label="Source code on GitHub"><GithubMark className="size-4" /></a>
          {IS_MARKETING ? (
            APP_URL && <>
              <a href={`${APP_URL}/#/signin`} className="hidden sm:block"><Button size="sm" variant="ghost">Sign in</Button></a>
              <a href={`${APP_URL}/#/signup`}><Button size="sm" variant="primary">Get started</Button></a>
            </>
          ) : me ? <Link to="/"><Button size="sm" variant="primary">Open app<ArrowRight className="size-3.5" /></Button></Link>
            : <Link to="/signin"><Button size="sm" variant="ghost">Sign in</Button></Link>}
        </div>
      </header>

      {IS_MARKETING ? (
        <>
          <m.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }}
            className="mx-auto max-w-[1040px] px-4 pt-12 text-center sm:px-6 md:pt-20">
            <Badge className="mb-6 h-6 px-2.5 text-[12px]"><Lock className="size-3" />Open source · self-hostable · no ads</Badge>
            <h1 className="text-[40px] font-semibold leading-[1.02] tracking-[-0.04em] sm:text-[64px]">
              Find every subscription.<br /><span className="text-muted">Cancel the ones you don’t use.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-[56ch] text-[16px] leading-relaxed text-ink-2">
              Link your bank and Pushback finds every recurring charge, including the forgotten ones, the price hikes, and that second Claude seat. It walks you through cancelling, then checks your bank to make sure the charges stopped.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              {APP_URL && <a href={`${APP_URL}/#/signup`}><Button variant="primary" size="lg">Get started free<ArrowRight className="size-4" /></Button></a>}
              <a href="#/" onClick={jump('self-host')}><Button size="lg" icon={<Server className="size-4" />}>Self-host it</Button></a>
            </div>
          </m.section>
          <LivePreview />
        </>
      ) : (
        <section className="mx-auto grid max-w-[1080px] items-center gap-12 px-4 pb-20 pt-10 sm:px-6 md:grid-cols-[1.05fr_1fr] md:pt-20">
          <m.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }}>
            <Badge className="mb-6 h-6 px-2.5 text-[12px]"><Lock className="size-3" />Open source · self-hostable · no ads</Badge>
            <h1 className="text-[40px] font-semibold leading-[1.02] tracking-[-0.04em] sm:text-[56px]">
              Find every subscription.<br /><span className="text-muted">Cancel the ones you don’t use.</span>
            </h1>
            <p className="mt-6 max-w-[46ch] text-[16px] leading-relaxed text-ink-2">
              Link your bank and Pushback finds every recurring charge, including the forgotten ones, the price hikes, and that second Claude seat. It walks you through cancelling, then checks your bank to make sure the charges stopped.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              {me ? (
                <Link to="/"><Button variant="primary" size="lg">Open your dashboard<ArrowRight className="size-4" /></Button></Link>
              ) : (
                <>
                  <Link to="/signup"><Button variant="primary" size="lg">Create account<ArrowRight className="size-4" /></Button></Link>
                  <Link to="/signin"><Button size="lg">Sign in</Button></Link>
                </>
              )}
              <a href="#/home" onClick={jump('self-host')}><Button size="lg" variant="ghost" icon={<Server className="size-4" />}>Self-host it</Button></a>
            </div>
          </m.div>

          <m.div initial={{ opacity: 0, y: 24, rotate: 1.5 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ ...spring, delay: 0.15 }} className="relative">
            <div className="absolute -inset-6 -z-10 rounded-[32px] bg-[radial-gradient(60%_60%_at_60%_40%,color-mix(in_oklab,var(--ink)_7%,transparent),transparent)]" />
            <div className="rounded-[20px] bg-surface p-2 shadow-pop hairline">
              <div className="flex items-baseline justify-between px-4 pb-3 pt-3">
                <div>
                  <p className="text-[12px] text-muted">You pay each month</p>
                  <p className="num text-[32px] font-semibold tracking-tight">$944.03</p>
                </div>
                <Badge tone="pos">$720 a year saved</Badge>
              </div>
              <m.ul initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.45 } } }} className="space-y-0.5">
                {HERO_ROWS.map((r, i) => (
                  <m.li key={i} variants={{ hidden: { opacity: 0, x: 16 }, show: { opacity: 1, x: 0, transition: { duration: 0.5, ease } } }}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-sunken">
                    <Monogram name={r.name} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-medium ${r.tag === 'stopped' ? 'text-muted line-through decoration-1' : ''}`}>{r.name}</p>
                      <p className={`truncate text-[12px] ${r.tag === 'hike' ? 'text-warn' : r.tag === 'stopped' ? 'text-pos' : 'text-muted'}`}>{r.sub}</p>
                    </div>
                    <span className={`num text-sm ${r.tag === 'stopped' ? 'text-faint line-through' : ''}`}>{r.amount}</span>
                  </m.li>
                ))}
              </m.ul>
            </div>
          </m.div>
        </section>
      )}

      <section className="border-t border-line">
        <div className="mx-auto max-w-[1080px] px-4 py-20 sm:px-6">
          <div className="grid gap-10 md:grid-cols-3">
            {[
              ['01', 'Find', 'Your banks, in any country, or an uploaded statement give up to two years of transactions. The engine knows 140+ services, tells billers from subscriptions, and spots yearly renewals and parallel seats.'],
              ['02', 'Cancel', 'Step-by-step cancel guides with direct links, a difficulty rating, and the trick each company uses to keep you. You log how and when you cancelled.'],
              ['03', 'Prove', 'Pushback checks your bank feed after the next billing date. Still charged? You get a dispute letter with the right law and deadline, ready to send.'],
            ].map(([n, t, b]) => (
              <div key={n}>
                <p className="num text-[13px] text-faint">{n}</p>
                <h3 className="mt-2 text-[20px] font-semibold tracking-tight">{t}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="mx-auto max-w-[1080px] px-4 py-20 sm:px-6">
          <h2 className="max-w-[22ch] text-[28px] font-semibold leading-tight tracking-[-0.03em] sm:text-[34px]">The details other subscription apps skip.</h2>
          <div className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {GAPS.map(([t, b]) => (
              <div key={t} className="flex gap-3">
                <Check className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} />
                <div>
                  <p className="font-medium">{t}</p>
                  <p className="mt-1 text-[14px] leading-relaxed text-muted">{b}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {showPricing && <Pricing billing={billing} />}

      <section id="self-host" className="border-t border-line">
        <div className="mx-auto grid max-w-[1080px] gap-10 px-4 py-20 sm:px-6 md:grid-cols-2">
          <div>
            <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] sm:text-[34px]">Your server. Your data.</h2>
            <p className="mt-4 max-w-[46ch] text-[15px] leading-relaxed text-ink-2">
              Run Pushback on your own machine or a $5 VPS with one command. Bank tokens are encrypted with your key (AES-256-GCM), passwords use Argon2id, and every query is scoped to the signed-in user. There are no analytics or trackers, and nothing to sell.
            </p>
            <ul className="mt-6 space-y-2 text-[14px] text-ink-2">
              {['PostgreSQL, or a built-in embedded database for one-person setups', 'Sign in with WorkOS (passkeys, Google, SSO) or plain email and password', 'Export everything as JSON, or delete it all, any time'].map((x) => (
                <li key={x} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" />{x}</li>
              ))}
            </ul>
          </div>
          <div className="self-center rounded-2xl bg-ink p-5 text-bg shadow-pop">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[12px] opacity-60">Terminal</span>
              <button onClick={() => { navigator.clipboard?.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] opacity-70 hover:bg-white/10 hover:opacity-100">
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="mono overflow-x-auto whitespace-pre-wrap break-all text-[13px] leading-relaxed"><span className="opacity-50">$ </span>{cmd}</pre>
            <p className="mt-4 text-[12px] opacity-60">Then open http://localhost:8080. Bank setup for Europe, the US and everywhere else is in the README.</p>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center justify-between gap-4 px-4 py-8 text-[13px] text-muted sm:px-6">
          <Logo className="text-ink" />
          <p>MIT licensed. Not financial or legal advice.</p>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink"><GithubMark className="size-3.5" />GitHub</a>
        </div>
      </footer>
    </div>
  );
}

/**
 * Where Pushback Cloud (the real app) lives, as seen from the marketing site. On GitHub Pages it's
 * the ./app/ folder next to this page unless VITE_CLOUD_URL points somewhere else.
 */
const APP_URL = IS_MARKETING ? ((import.meta.env.VITE_CLOUD_URL as string | undefined)?.replace(/\/$/, '') || './app') : '';

/** The real app, running against a made-up demo account in this browser, framed like a window. */
function LivePreview() {
  const [ready, setReady] = useState(false);
  return (
    <m.div initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.2 }}
      className="relative mx-auto mb-20 mt-14 max-w-[1180px] px-4 sm:px-6">
      <div className="absolute inset-x-0 -top-10 -z-10 h-[70%] bg-[radial-gradient(50%_60%_at_50%_30%,color-mix(in_oklab,var(--ink)_8%,transparent),transparent)]" />
      <div className="overflow-hidden rounded-[18px] bg-surface shadow-pop hairline">
        <div className="flex h-10 items-center border-b border-line px-4">
          <div className="flex w-14 gap-1.5">{[0, 1, 2].map((i) => <span key={i} className="size-2.5 rounded-full bg-line-2" />)}</div>
          <p className="mx-auto flex h-6 items-center gap-1.5 truncate rounded-md bg-sunken px-3 text-[12px] text-muted"><span className="size-1.5 shrink-0 rounded-full bg-pos" />Live demo · made-up data</p>
          <span className="w-14" />
        </div>
        <div className="relative h-[600px] sm:h-[700px]">
          {!ready && <div className="absolute inset-0 grid place-items-center"><Skeleton className="h-1 w-24 rounded-full" /></div>}
          <iframe src="?embed#/" title="Pushback live demo" onLoad={() => setReady(true)}
            className={cn('block size-full border-0 transition-opacity duration-500', ready ? 'opacity-100' : 'opacity-0')} />
        </div>
      </div>
      <p className="mt-4 text-center text-[13px] text-muted">The real app with a made-up account and two years of fake transactions. Click around: nothing leaves your browser.</p>
    </m.div>
  );
}

function Pricing({ billing }: { billing: { monthly: string; yearly: string | null; freeConnections: number } | null }) {
  const monthly = billing?.monthly ?? ((import.meta.env.VITE_PRO_MONTHLY as string | undefined) || '$4');
  const yearly = billing ? billing.yearly : ((import.meta.env.VITE_PRO_YEARLY as string | undefined) || '$36');
  const freeBanks = billing?.freeConnections ?? 1;
  // On the hosted instance, sign up right here. On the marketing site, go to the hosted app.
  const signup = billing ? '#/signup' : APP_URL ? `${APP_URL}/#/signup` : null;
  const plans = [
    {
      name: 'Self-hosted', price: 'Free', per: 'forever', blurb: 'The whole app on your own server. Your data never leaves it.',
      features: ['Unlimited banks and sync', 'Calendar feed, letters, everything', 'Banks in any country, any currency', 'One command with Docker'],
      cta: <a href="#/home" onClick={jump('self-host')}><Button className="w-full" icon={<Server className="size-4" />}>Self-host it</Button></a>,
    },
    {
      name: 'Cloud', price: '$0', per: '', blurb: 'We run it for you. Good for one card or a quick look.',
      features: [`${freeBanks} bank connection${freeBanks === 1 ? '' : 's'}`, 'Sync when you press the button', 'Every insight, cancel guide and letter', 'Export or delete any time'],
      cta: signup ? <a href={signup}><Button className="w-full">Create free account</Button></a> : <Button className="w-full" disabled>Coming soon</Button>,
    },
    {
      name: 'Cloud Pro', price: monthly, per: 'a month', note: yearly ? `or ${yearly} a year` : null, featured: true, blurb: 'Everything kept up to date without lifting a finger.',
      features: PRO_FEATURES,
      cta: signup ? <a href={signup}><Button variant="primary" className="w-full !bg-bg !text-ink">Start with Pro</Button></a> : <Button className="w-full" disabled>Coming soon</Button>,
    },
  ];
  return (
    <section id="pricing" className="border-t border-line">
      <div className="mx-auto max-w-[1080px] px-4 py-20 sm:px-6">
        <h2 className="max-w-[24ch] text-[28px] font-semibold leading-tight tracking-[-0.03em] sm:text-[34px]">Free to own. Pay only if we host it.</h2>
        <p className="mt-4 max-w-[60ch] text-[15px] leading-relaxed text-ink-2">
          It’s the same open-source app either way. Paying for the cloud saves you running a server, and it keeps the project independent: no ads and no selling data, ever.
        </p>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {plans.map((p) => (
            <div key={p.name} className={cn('flex flex-col rounded-2xl p-6', p.featured ? 'bg-ink text-bg shadow-pop' : 'bg-surface shadow-card hairline')}>
              <p className="text-sm font-medium">{p.name}</p>
              <p className="mt-4 flex items-baseline gap-1.5">
                <span className="num text-[34px] font-semibold tracking-tight">{p.price}</span>
                {p.per && <span className={cn('text-sm', p.featured ? 'opacity-60' : 'text-muted')}>{p.per}</span>}
              </p>
              <p className={cn('h-5 text-[13px]', p.featured ? 'opacity-60' : 'text-muted')}>{p.note}</p>
              <p className={cn('mt-3 text-[14px] leading-relaxed', p.featured ? 'opacity-80' : 'text-ink-2')}>{p.blurb}</p>
              <ul className="mb-6 mt-5 space-y-2 text-[14px]">
                {p.features.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" strokeWidth={2.2} />{f}</li>)}
              </ul>
              <div className="mt-auto">{p.cta}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
