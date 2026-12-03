import { useState } from 'react';
import { Check, CreditCard, Sparkles } from 'lucide-react';
import { api, useConfig } from '../api';
import type { Plan } from '../api/types';
import { Badge, Button, useToast } from './ui';
import { longDate } from '../lib/format';
import { cn } from '../lib/cn';

export const PRO_FEATURES = ['Up to 25 bank connections', 'Background sync every few hours', 'Private calendar feed for renewals and trials', 'Pays for hosting and keeps the project going'];

/** Sends the browser to Stripe (Checkout or the billing portal). Card details never touch Pushback. */
function useStripeRedirect() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const go = async (id: string, fn: () => Promise<{ url: string }>) => {
    setBusy(id);
    try { window.location.href = (await fn()).url; } catch (e) { toast({ tone: 'error', text: (e as Error).message }); setBusy(null); }
  };
  return { busy, go };
}

export function PlanPanel({ plan }: { plan: Plan }) {
  const { data: config } = useConfig();
  const { busy, go } = useStripeRedirect();
  const billing = config?.billing?.enabled ? config.billing : null;

  if (plan.tier === 'pro') {
    const late = plan.status === 'past_due';
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="ink"><Sparkles className="size-3" />Pro</Badge>
          {late && <Badge tone="warn">Payment failed</Badge>}
        </div>
        <p className="text-sm text-ink-2">
          {late ? 'Stripe couldn’t charge your card. Update it to keep Pro.'
            : plan.cancelsAtPeriodEnd ? `Pro ends on ${longDate(plan.renewsAt)}. You keep everything until then.`
            : plan.renewsAt ? `Renews on ${longDate(plan.renewsAt)}.` : 'Thanks for supporting Pushback.'}
        </p>
        {plan.canManage && (
          <Button icon={<CreditCard className="size-4" />} loading={busy === 'portal'} onClick={() => go('portal', () => api.billingPortal())}>
            {late ? 'Update card' : 'Manage billing'}
          </Button>
        )}
        <p className="text-[12px] text-muted">Cancel any time in billing. You drop back to the free plan at the end of the period; nothing is deleted.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="space-y-1.5 text-sm text-ink-2">
        {PRO_FEATURES.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" />{f}</li>)}
      </ul>
      {billing && (
        <div className={cn('grid gap-2', billing.yearly && 'sm:grid-cols-2')}>
          <Button variant={billing.yearly ? 'secondary' : 'primary'} loading={busy === 'month'} onClick={() => go('month', () => api.checkout('month'))}>
            {billing.monthly} a month
          </Button>
          {billing.yearly && (
            <Button variant="primary" loading={busy === 'year'} onClick={() => go('year', () => api.checkout('year'))}>
              {billing.yearly} a year
            </Button>
          )}
        </div>
      )}
      <p className="text-[12px] text-muted">
        You’re on the free plan: {plan.connectionLimit} bank connection{plan.connectionLimit === 1 ? '' : 's'}, manual sync, every insight and letter. Prefer not to pay? Self-host Pushback and everything is free.
      </p>
    </div>
  );
}
