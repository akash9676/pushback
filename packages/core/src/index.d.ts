// Types for @pushback/core (the engine is plain JS so it runs anywhere without a build step).

/** currency: ISO 4217 code of the account the charge was made from (missing = the display currency). */
export interface Transaction { day: number; date: string; desc: string; amount: number; account?: string; currency?: string }
export interface RawTransaction { date: string; desc: string; amount: number; account?: string | null; pending?: boolean; currency?: string | null }

export interface Cadence { id: 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'annual' | 'usage'; label: string; short: string; days: number; perYear: number; tol?: number }
export interface PublicMerchant { id: string; name: string; cat: string; url: string | null; diff: 'easy' | 'medium' | 'hard' | null; steps: string[]; note: string | null; usage: boolean; searchUrl: string }
export interface Charge { date: string; amount: number; desc: string; account: string | null }
export interface PriceChange { day: number; date: string; from: number; to: number }
export interface Plan { name: string; price: number; taxed: boolean }
export interface Seat { n: number; of: number; active: number }

export interface Action {
  itemKey: string;
  decision?: 'keep' | 'cancel' | null;
  cancelledOn?: string | null;
  method?: string | null;
  confirmation?: string | null;
  notes?: string | null;
  label?: string | null;
  dismissed?: boolean;
  updatedAt?: string;
}

export type Verification =
  | { state: 'charged-after-cancel'; charges: { date: string; amount: number }[]; amount: number }
  | { state: 'confirmed'; since?: string; expectedBy?: string }
  | { state: 'watching'; expectedBy: string };

export interface Item {
  id: string;
  name: string;
  merchant: PublicMerchant | null;
  biller: { id: string; name: string } | null;
  via: string | null;
  category: string;
  categoryLabel: string;
  kind: 'subscription' | 'bill';
  /** The currency this plan is paid in; amount, perYear, total, charges and price changes are in it. */
  currency: string;
  cadence: Cadence | null;
  charges: Charge[];
  count: number;
  amount: number;
  perYear: number | null;
  total: number;
  firstDate: string;
  lastDate: string;
  lastDay: number;
  nextDay: number | null;
  nextDate: string | null;
  status: 'active' | 'stopped';
  confidence: 'high' | 'medium' | 'low';
  priceChanges: PriceChange[];
  hikes: PriceChange[];
  trial: PriceChange | null;
  duplicates: { date: string; day: number; amount: number }[];
  variable: boolean;
  usage: boolean;
  plan: Plan | null;
  seat: Seat | null;
  account: string | null;
  billingDay: number | null;
  sample: string;
  action: Action | null;
  verification: Verification | null;
  label: string | null;
  dismissed: boolean;
  /** Typed in by the person instead of found in bank data. */
  manual?: boolean;
  /** amount and perYear converted into Insights.currency (equal to them when it's the same currency). */
  inDisplay: { amount: number; perYear: number | null };
}

export interface SeenOnce { id: string; name: string; merchant: PublicMerchant | null; category: string; categoryLabel: string; currency: string; amount: number; date: string; day: number; count: number; sample: string; likelyAnnual: boolean; action: Action | null }
export interface Service { id: string; name: string; category: string; categoryLabel: string; seats: number; usage: boolean; plans: string[]; itemIds: string[]; renewals: { itemId: string; date: string; day: number; billingDay: number; amount: number; currency: string }[]; perYear: number; perMonth: number }
export interface Alert { type: 'hike' | 'trial' | 'duplicate' | 'renewal' | 'overlap' | 'small' | 'fees' | 'once' | 'seats' | 'charged-after-cancel'; key: string; itemId?: string; itemIds?: string[]; weight: number; title: string; body: string; money?: number | null }
export interface Fee { date: string; day: number; amount: number; currency: string; desc: string; type: string; name: string; tip: string }
export interface Upcoming { itemId: string; name: string; plan: string | null; date: string; inDays: number; amount: number; currency: string; kind: 'subscription' | 'bill' | 'trial'; cancelling: boolean }
/** A subscription someone typed in instead of linking a bank. nextOn: the next renewal (ISO date). */
export interface ManualSubscription { id: string; name: string; amount: number; cadence: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual'; nextOn: string; startedOn?: string | null; currency?: string | null }
export interface Trial { id: string; name: string; endsOn: string; price?: number | null; currency?: string | null; daysLeft: number }

export interface Insights {
  generatedAt: string;
  lastSyncedAt: string | null;
  /** Totals, services, fee total and alert `money` are converted into this currency. */
  currency: string;
  /** Currencies the person pays in, most used first. */
  currencies: string[];
  /** date: the exchange-rate date; approximate: built-in rates were used. */
  rates: { date: string | null; approximate: boolean };
  range: { start: string; end: string; days: number; months: number };
  counts: { transactions: number; spend: number };
  totals: {
    activeCount: number; perYear: number; perMonth: number; billsPerYear: number;
    ai: { services: number; seats: number; perMonth: number; perYear: number };
    saved: { perYear: number; soFar: number; count: number };
    cancelling: number;
  };
  subscriptions: Item[];
  bills: Item[];
  seenOnce: SeenOnce[];
  services: Service[];
  fees: Fee[];
  feeTotal: number;
  alerts: Alert[];
  upcoming: Upcoming[];
  trials: Trial[];
  warnings: string[];
}

/** Exchange rates: units of each currency per 1 EUR (the ECB reference rates). */
export type Rates = Record<string, number>;
export interface PreparedAnalysis { today: number; dataEnd: number; currency: string; rates: Rates | null; analysis: unknown }
export function analyzeTransactions(transactions: RawTransaction[], today?: number, money?: { currency?: string; rates?: Rates | null }): PreparedAnalysis;
export function buildInsights(input: {
  transactions: RawTransaction[]; actions?: Action[]; trials?: Omit<Trial, 'daysLeft'>[]; manual?: ManualSubscription[]; today?: number;
  lastSyncedAt?: string | null; prepared?: PreparedAnalysis | null;
  /** Display currency, or 'auto' (default) for the one most charges are in. */
  currency?: string; rates?: Rates | null; ratesDate?: string | null;
}): Insights;

export const FALLBACK_RATES: { date: string; rates: Rates };
export const CURRENCIES: string[];
export function normCurrency(c: unknown): string | null;
export function convert(amount: number, from: string, to: string, rates?: Rates | null): number;
export function canConvert(currency: string, rates?: Rates | null): boolean;
export function formatMoney(n: number, currency?: string, opts?: { cents?: boolean }): string;
export function niceAmount(usd: number, currency: string, rates?: Rates | null): number;
export function pickCurrency(preferred: string | null | undefined, used: Record<string, number>): string;
export function guessCurrency(text: string): string | null;
export function calendarEvents(insights: Insights): { uid: string; day: number; title: string; description: string; alarmDaysBefore?: number }[];
export function verifyCancellation(item: Item, cancelDay: number, dataEnd: number): Verification;

export function toDay(y: number, m: number, d: number): number;
export function dayToISO(day: number): string;
export function parseStatement(text: string, filename?: string): { transactions: Transaction[]; format: string; warnings?: string[]; currency: string | null };
export function buildICS(events: { uid: string; day: number; title: string; description: string; alarmDaysBefore?: number }[]): string;
export function googleCalendarLink(e: { day: number; title: string; description: string }): string;

export type LetterKind = 'cancel' | 'stop' | 'dispute' | 'refund';
export const LETTERS: { id: LetterKind; title: string; to: string; when: string }[];
export function buildLetter(kind: LetterKind, ctx: {
  item: Pick<Item, 'name' | 'charges' | 'amount' | 'cadence' | 'sample'> & Partial<Item>;
  profile?: { name?: string; email?: string; last4?: string; address?: string; cardType?: 'credit' | 'debit' };
  log?: { date?: string | null; method?: string | null; confirmation?: string | null };
  todayISO: string;
  badCharges?: { date: string; amount: number; desc?: string }[];
}): { subject: string; body: string; deadline?: string };
export function phoneScript(kind: 'fee' | 'hike', opts: { name?: string; amount?: number; date?: string; newPrice?: number; oldPrice?: number; currency?: string }): string;
export function cancelSearchUrl(name: string): string;

export const CATEGORIES: Record<string, string>;
export interface DemoAccount { id: string; name: string; institution: string; mask: string; type: string; balance: number; transactions: { id: string; date: string; desc: string; amount: number }[] }
export function sampleAccounts(today?: number): DemoAccount[];
export function sampleCSV(today?: number): string;
export const BANKS: { id: string; name: string; steps: string[] }[];
