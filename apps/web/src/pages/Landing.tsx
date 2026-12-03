import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Copy, Lock, Server } from 'lucide-react';
import { api, IS_DEMO, keys } from '../api';
import { Button, Logo, Monogram, Badge, REPO_URL, GithubMark, ease, spring } from '../components/ui';
import { DemoBanner, ThemeToggle } from '../components/Shell';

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
];

export function Landing() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const tryDemo = async () => {
    setBusy(true);
    await api.signIn({ email: 'you@example.com', password: 'demo' });
    await api.linkDemo().catch(() => undefined);
    await qc.invalidateQueries({ queryKey: keys.me });
    nav('/');
  };
  const cmd = 'git clone https://github.com/akash9676/pushback && cd pushback && docker compose up -d';

  return (
    <div className="min-h-dvh">
      <DemoBanner />
      <header className="mx-auto flex h-16 max-w-[1080px] items-center justify-between px-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink" aria-label="Source code on GitHub"><GithubMark className="size-4" /></a>
          {!IS_DEMO && <Link to="/signin"><Button size="sm" variant="ghost">Sign in</Button></Link>}
        </div>
      </header>

      <section className="mx-auto grid max-w-[1080px] items-center gap-12 px-4 pb-20 pt-10 sm:px-6 md:grid-cols-[1.05fr_1fr] md:pt-20">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }}>
          <Badge className="mb-6 h-6 px-2.5 text-[12px]"><Lock className="size-3" />Open source · self-hostable · no ads</Badge>
          <h1 className="text-[40px] font-semibold leading-[1.02] tracking-[-0.04em] sm:text-[56px]">
            Find every subscription.<br /><span className="text-muted">Cancel the ones you don’t use.</span>
          </h1>
          <p className="mt-6 max-w-[46ch] text-[16px] leading-relaxed text-ink-2">
            Link your bank and Pushback finds every recurring charge, including the forgotten ones, the price hikes, and that second Claude seat. It walks you through cancelling, then checks your bank to make sure the charges stopped.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {IS_DEMO ? (
              <Button variant="primary" size="lg" onClick={tryDemo} loading={busy} icon={!busy && <ArrowRight className="size-4" />} className="flex-row-reverse">Try the live demo</Button>
            ) : (
              <>
                <Link to="/signup"><Button variant="primary" size="lg">Create account<ArrowRight className="size-4" /></Button></Link>
                <Link to="/signin"><Button size="lg">Sign in</Button></Link>
              </>
            )}
            <a href="#self-host"><Button size="lg" variant="ghost" icon={<Server className="size-4" />}>Self-host it</Button></a>
          </div>
          {IS_DEMO && <p className="mt-3 text-[13px] text-muted">No sign-up. Uses Demo Bank with two years of made-up transactions.</p>}
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 24, rotate: 1.5 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ ...spring, delay: 0.15 }} className="relative">
          <div className="absolute -inset-6 -z-10 rounded-[32px] bg-[radial-gradient(60%_60%_at_60%_40%,color-mix(in_oklab,var(--ink)_7%,transparent),transparent)]" />
          <div className="rounded-[20px] bg-surface p-2 shadow-pop hairline">
            <div className="flex items-baseline justify-between px-4 pb-3 pt-3">
              <div>
                <p className="text-[12px] text-muted">You pay each month</p>
                <p className="num text-[32px] font-semibold tracking-tight">$944.03</p>
              </div>
              <Badge tone="pos">$720 a year saved</Badge>
            </div>
            <motion.ul initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.45 } } }} className="space-y-0.5">
              {HERO_ROWS.map((r, i) => (
                <motion.li key={i} variants={{ hidden: { opacity: 0, x: 16 }, show: { opacity: 1, x: 0, transition: { duration: 0.5, ease } } }}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-sunken">
                  <Monogram name={r.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-sm font-medium ${r.tag === 'stopped' ? 'text-muted line-through decoration-1' : ''}`}>{r.name}</p>
                    <p className={`truncate text-[12px] ${r.tag === 'hike' ? 'text-warn' : r.tag === 'stopped' ? 'text-pos' : 'text-muted'}`}>{r.sub}</p>
                  </div>
                  <span className={`num text-sm ${r.tag === 'stopped' ? 'text-faint line-through' : ''}`}>{r.amount}</span>
                </motion.li>
              ))}
            </motion.ul>
          </div>
        </motion.div>
      </section>

      <section className="border-t border-line">
        <div className="mx-auto max-w-[1080px] px-4 py-20 sm:px-6">
          <div className="grid gap-10 md:grid-cols-3">
            {[
              ['01', 'Find', 'Plaid or SimpleFIN pulls two years of transactions. The engine knows 140+ services, tells billers from subscriptions, and spots yearly renewals and parallel seats.'],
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
            <p className="mt-4 text-[12px] opacity-60">Then open http://localhost:8080. Docs, Plaid and SimpleFIN setup are in the README.</p>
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
