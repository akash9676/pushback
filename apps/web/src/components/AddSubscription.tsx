// Add a subscription by hand: for anyone who'd rather not link a bank, or whose bank Plaid and
// SimpleFIN don't cover. It then behaves like any detected one: renewals, cancel guide, letters.
import { useRef, useState } from 'react';
import { api, keys, useAct } from '../api';
import { CURRENCY_OPTIONS } from '../lib/currency';
import { displayCurrency } from '../lib/format';
import type { ManualSubscription } from '../api/types';
import { todayISO } from '../lib/format';
import { Button, Dialog, Field, Input, useToast } from './ui';
import { ServicePicker } from './ServicePicker';
import { Select } from './Select';

const CADENCES: { id: ManualSubscription['cadence']; label: string }[] = [
  { id: 'monthly', label: 'Every month' },
  { id: 'annual', label: 'Every year' },
  { id: 'quarterly', label: 'Every 3 months' },
  { id: 'semiannual', label: 'Every 6 months' },
  { id: 'weekly', label: 'Every week' },
  { id: 'biweekly', label: 'Every 2 weeks' },
];

const CUR_KEY = 'pushback-manual-currency';
/** The currency used last time, else whatever totals are shown in. */
function lastCurrency() {
  try { const c = localStorage.getItem(CUR_KEY); if (c && /^[A-Z]{3}$/.test(c)) return c; } catch { /* private mode */ }
  return displayCurrency();
}
function rememberCurrency(c: string) { try { localStorage.setItem(CUR_KEY, c); } catch { /* ignore */ } }

/** One month from today: a sensible default for "next renewal". */
function nextMonth() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d.toISOString().slice(0, 10);
}

export function AddSubscriptionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<ManualSubscription['cadence']>('monthly');
  const [nextOn, setNextOn] = useState(nextMonth);
  const [another, setAnother] = useState(false);
  const [currency, setCurrency] = useState(lastCurrency);
  const priceRef = useRef<HTMLInputElement>(null);
  const add = useAct((s: Omit<ManualSubscription, 'id'>) => api.addManual(s), [keys.insights]);
  const price = Number(amount);
  const valid = name.trim() && amount !== '' && price >= 0 && nextOn;

  const reset = () => { setName(''); setAmount(''); setCadence('monthly'); setNextOn(nextMonth()); };
  return (
    <Dialog open={open} onClose={onClose} title="Add a subscription">
      <p className="mb-5 text-sm text-muted">No bank needed. Add what you pay and when it renews. Pushback adds it to your totals, reminds you before it renews, and shows you how to cancel.</p>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        add.mutate({ name: name.trim(), amount: Math.round(price * 100) / 100, cadence, nextOn, currency }, {
          onSuccess: () => {
            rememberCurrency(currency);
            toast({ tone: 'ok', text: `Added ${name.trim()}` });
            reset();
            if (!another) onClose();
          },
          onError: (err) => toast({ tone: 'error', text: (err as Error).message }),
        });
      }}>
        <Field label="Service" hint="Known services come with a cancel guide. Anything else works too.">{(id) => (
          <ServicePicker id={id} value={name} onChange={setName} onPicked={() => priceRef.current?.focus()} />
        )}</Field>
        <div className="grid grid-cols-[1fr_6.5rem] gap-3">
          <Field label="Price">{(id) => <Input ref={priceRef} id={id} type="number" required min="0" max="100000" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="9.99" />}</Field>
          <Field label="Currency">{(id) => <Select id={id} value={currency} onChange={setCurrency} options={CURRENCY_OPTIONS} />}</Field>
        </div>
        <Field label="How often">{(id) => (
          <Select id={id} value={cadence} onChange={setCadence} options={CADENCES.map((c) => ({ value: c.id, label: c.label }))} />
        )}</Field>
        <Field label="Next renewal" hint="Check your account’s billing page or the last receipt email.">{(id) => (
          <Input id={id} type="date" required min={todayISO()} value={nextOn} onChange={(e) => setNextOn(e.target.value)} />
        )}</Field>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} className="size-4 accent-[var(--ink)]" />
          Add another after this one
        </label>
        <Button type="submit" variant="primary" className="w-full" loading={add.isPending} disabled={!valid}>Add subscription</Button>
      </form>
    </Dialog>
  );
}
