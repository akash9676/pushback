// Where a bank is decides how Pushback can read it:
// - Enable Banking (PSD2 open banking) covers the EU/EEA and the UK,
// - Plaid and SimpleFIN cover the US and Canada,
// - everywhere else (India, Australia, Japan…) has no open feed an independent app can use yet,
//   so statements are uploaded instead, and anything can be added by hand.

export interface Country { code: string; name: string; currency: string }

export const COUNTRIES: Country[] = [
  { code: 'US', name: 'United States', currency: 'USD' },
  { code: 'CA', name: 'Canada', currency: 'CAD' },
  { code: 'GB', name: 'United Kingdom', currency: 'GBP' },
  { code: 'DE', name: 'Germany', currency: 'EUR' },
  { code: 'FR', name: 'France', currency: 'EUR' },
  { code: 'ES', name: 'Spain', currency: 'EUR' },
  { code: 'IT', name: 'Italy', currency: 'EUR' },
  { code: 'NL', name: 'Netherlands', currency: 'EUR' },
  { code: 'BE', name: 'Belgium', currency: 'EUR' },
  { code: 'AT', name: 'Austria', currency: 'EUR' },
  { code: 'IE', name: 'Ireland', currency: 'EUR' },
  { code: 'PT', name: 'Portugal', currency: 'EUR' },
  { code: 'FI', name: 'Finland', currency: 'EUR' },
  { code: 'SE', name: 'Sweden', currency: 'SEK' },
  { code: 'NO', name: 'Norway', currency: 'NOK' },
  { code: 'DK', name: 'Denmark', currency: 'DKK' },
  { code: 'PL', name: 'Poland', currency: 'PLN' },
  { code: 'CZ', name: 'Czechia', currency: 'CZK' },
  { code: 'HU', name: 'Hungary', currency: 'HUF' },
  { code: 'RO', name: 'Romania', currency: 'RON' },
  { code: 'GR', name: 'Greece', currency: 'EUR' },
  { code: 'LU', name: 'Luxembourg', currency: 'EUR' },
  { code: 'SK', name: 'Slovakia', currency: 'EUR' },
  { code: 'SI', name: 'Slovenia', currency: 'EUR' },
  { code: 'HR', name: 'Croatia', currency: 'EUR' },
  { code: 'EE', name: 'Estonia', currency: 'EUR' },
  { code: 'LV', name: 'Latvia', currency: 'EUR' },
  { code: 'LT', name: 'Lithuania', currency: 'EUR' },
  { code: 'CY', name: 'Cyprus', currency: 'EUR' },
  { code: 'MT', name: 'Malta', currency: 'EUR' },
  { code: 'BG', name: 'Bulgaria', currency: 'EUR' },
  { code: 'IS', name: 'Iceland', currency: 'ISK' },
  { code: 'LI', name: 'Liechtenstein', currency: 'CHF' },
  { code: 'CH', name: 'Switzerland', currency: 'CHF' },
  { code: 'IN', name: 'India', currency: 'INR' },
  { code: 'AU', name: 'Australia', currency: 'AUD' },
  { code: 'NZ', name: 'New Zealand', currency: 'NZD' },
  { code: 'SG', name: 'Singapore', currency: 'SGD' },
  { code: 'JP', name: 'Japan', currency: 'JPY' },
  { code: 'BR', name: 'Brazil', currency: 'BRL' },
  { code: 'MX', name: 'Mexico', currency: 'MXN' },
  { code: 'ZA', name: 'South Africa', currency: 'ZAR' },
  { code: 'OTHER', name: 'Somewhere else', currency: 'USD' },
];

/** PSD2 open banking through Enable Banking. */
export const ENABLE_BANKING_COUNTRIES = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IE', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'GB']);
/** SimpleFIN Bridge reads US and Canadian banks (through MX). */
export const SIMPLEFIN_COUNTRIES = new Set(['US', 'CA']);

/** Why a country has no live bank feed, in one sentence. */
export const NO_FEED: Record<string, string> = {
  IN: 'India’s bank-data network (Account Aggregator) only admits licensed companies, so no independent app can read Indian banks directly yet. Your bank’s monthly e-statement PDF works, password and all.',
  AU: 'Australia’s Consumer Data Right only lets accredited companies read bank data.',
  CH: 'Swiss banks don’t offer an open-banking connection to independent apps yet.',
};

const KEY = 'pushback-country';
export function guessCountry(): string {
  try { const saved = localStorage.getItem(KEY); if (saved && COUNTRIES.some((c) => c.code === saved)) return saved; } catch { /* private mode */ }
  for (const lang of navigator.languages || [navigator.language]) {
    const region = lang.split('-')[1]?.toUpperCase();
    if (region && COUNTRIES.some((c) => c.code === region)) return region;
  }
  return 'US';
}
export function rememberCountry(code: string) { try { localStorage.setItem(KEY, code); } catch { /* ignore */ } }
export const countryOf = (code: string) => COUNTRIES.find((c) => c.code === code) ?? COUNTRIES[COUNTRIES.length - 1];
