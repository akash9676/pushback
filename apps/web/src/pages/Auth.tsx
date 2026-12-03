import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { m } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, KeyRound } from 'lucide-react';
import { api, IS_CLOUD, IS_DEMO, keys, useConfig } from '../api';
import { ApiError } from '../api/types';
import { Button, Field, Input, Logo, spring } from '../components/ui';

export function Auth({ mode }: { mode: 'signin' | 'signup' }) {
  const { data: config } = useConfig();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(params.get('error'));
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (signup) await api.signUp({ email, password, name }); else await api.signIn({ email, password });
      await qc.invalidateQueries({ queryKey: keys.me });
      nav(signup ? '/accounts?welcome=1' : '/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally { setBusy(false); }
  };

  const password_ = config?.auth.password ?? true;
  const workos = config?.auth.workos ?? false;

  return (
    <div className="min-h-dvh">
      <div className="grid min-h-dvh place-items-center px-4 py-12">
        <m.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="w-full max-w-[380px]">
          {/* Pushback Cloud's home page is the marketing site (on GitHub Pages, the folder above /app/). */}
          {IS_CLOUD
            ? <a href={(import.meta.env.VITE_SITE_URL as string | undefined) || '../'} className="mb-8 inline-block"><Logo /></a>
            : <Link to="/" className="mb-8 inline-block"><Logo /></Link>}
          <h1 className="text-[24px] font-semibold tracking-tight">{signup ? 'Create your account' : 'Welcome back'}</h1>
          <p className="mt-1 text-sm text-muted">
            {IS_DEMO ? 'This demo keeps a local account in your browser. Any email works.' : signup ? 'Then link a bank to see every subscription.' : 'Sign in to see your subscriptions.'}
          </p>

          {workos && (
            <>
              <a href={api.workosUrl(mode)} className="mt-7 block" onClick={(e) => { if (api.startWorkos) { e.preventDefault(); api.startWorkos(mode); } }}>
                <Button variant="primary" size="lg" className="w-full" icon={<KeyRound className="size-4" />}>Continue with passkey, Google or email</Button>
              </a>
              {password_ && <div className="my-6 flex items-center gap-3 text-[12px] text-faint"><span className="h-px flex-1 bg-line" />or with a password<span className="h-px flex-1 bg-line" /></div>}
            </>
          )}

          {password_ && (
            <form onSubmit={submit} className={workos ? 'space-y-4' : 'mt-7 space-y-4'} noValidate>
              {signup && <Field label="Name (optional)">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}</Field>}
              <Field label="Email">{(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" autoFocus />}</Field>
              <Field label="Password" hint={signup ? 'At least 10 characters. A short sentence works well.' : undefined}>
                {(id) => <Input id={id} type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} />}
              </Field>
              {error && <m.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert">{error}</m.p>}
              <Button type="submit" variant={workos ? 'secondary' : 'primary'} size="lg" className="w-full" loading={busy}>
                {signup ? 'Create account' : 'Sign in'}{!busy && <ArrowRight className="size-4" />}
              </Button>
            </form>
          )}
          {!password_ && error && <p className="mt-4 rounded-lg bg-neg-bg px-3 py-2 text-[13px] text-neg" role="alert">{error}</p>}

          {(config?.auth.signup ?? true) && (
            <p className="mt-6 text-center text-[13px] text-muted">
              {signup ? 'Already have an account? ' : 'New here? '}
              <Link to={signup ? '/signin' : '/signup'} className="font-medium text-ink underline-offset-4 hover:underline">{signup ? 'Sign in' : 'Create an account'}</Link>
            </p>
          )}
        </m.div>
      </div>
    </div>
  );
}
