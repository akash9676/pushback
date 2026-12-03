import { query } from './_generated/server';
import { billingEnabled, freeConnections } from './lib';

/** Same shape as GET /api/config on the self-hosted server. */
export const get = query({ args: {}, handler: async () => ({
  mode: 'cloud' as const,
  auth: { password: false, workos: true, signup: true },
  providers: {
    plaid: process.env.PLAID_CLIENT_ID ? (process.env.PLAID_ENV || 'sandbox') : null,
    plaidCountries: (process.env.PLAID_COUNTRY_CODES || 'US,CA').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean),
    simplefin: true,
    enablebanking: !!(process.env.ENABLE_BANKING_APP_ID && process.env.ENABLE_BANKING_PRIVATE_KEY),
    upload: true,
    demo: process.env.ENABLE_DEMO !== 'false',
  },
  billing: billingEnabled()
    ? { enabled: true as const, monthly: process.env.PRO_PRICE_MONTHLY_LABEL || '$4', yearly: process.env.STRIPE_PRICE_YEARLY ? process.env.PRO_PRICE_YEARLY_LABEL || '$36' : null, freeConnections: freeConnections() }
    : { enabled: false as const },
}) });
