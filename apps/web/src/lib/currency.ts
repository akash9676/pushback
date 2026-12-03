// Currency choices for pickers. Names come from the browser when it knows them.
import { CURRENCIES } from '@pushback/core';

let names: Intl.DisplayNames | null = null;
try { names = new Intl.DisplayNames(undefined, { type: 'currency' }); } catch { /* older browsers */ }
export const currencyName = (code: string) => { try { return names?.of(code) || code; } catch { return code; } };

export const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));
export const DISPLAY_OPTIONS = [
  { value: 'auto', label: 'Automatic (what most charges are in)' },
  ...CURRENCIES.map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` })),
];
