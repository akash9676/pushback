# Pushback Cloud: the hosted, paid version

Pushback works like Obsidian: the app is free and open source, and you pay only if someone else hosts it for you.

| | Self-hosted | Cloud (free) | Cloud Pro |
|---|---|---|---|
| Runs on | Your server: `apps/api` + PostgreSQL | Convex (`apps/cloud`) | Convex (`apps/cloud`) |
| Price | Free | $0 | $4/month or $36/year |
| Bank connections | Unlimited | 1 (Demo Bank doesn't count) | Up to 25 |
| Sync | Automatic | When you press Sync | Automatic, every few hours |
| Calendar feed | Yes | No | Yes |
| Live updates across tabs and devices | No | Yes | Yes |
| Insights, cancel guides, letters, export | Yes | Yes | Yes |

The limits track what costs the host money. Plaid bills per linked bank every month, and every background sync is an API call. Insights, guides and letters cost nothing to run, so every plan gets them.

## How the pieces fit

```
Browser (apps/web --mode cloud)
  ├─ WorkOS AuthKit ── sign-in (passkeys, Google, email link) → access token
  └─ Convex client ─── queries / mutations / actions, authenticated with that token
                         ↑ live: insights and connections are pushed on every change

Convex (apps/cloud/convex)
  ├─ schema.ts         users, connections, accounts, transactions, actions, trials, events
  ├─ insights.ts       runs the same engine as self-hosted (@pushback/core), reactively
  ├─ connections.ts    Plaid / SimpleFIN / Demo Bank (the same clients as apps/api)
  ├─ billing.ts        Stripe Checkout and the customer portal
  ├─ http.ts           /stripe/webhook, /cal/<token>.ics
  └─ crons.ts          background sync for Pro, every 30 minutes for anything older than SYNC_HOURS
```

The self-hosted server and the cloud share the analysis engine (`packages/core`) and the bank and Stripe clients (`apps/api/src/providers`, `apps/api/src/lib/stripe.ts`). A detection fix lands in both.

## Launch checklist

### 1. Convex
1. Create a project at convex.dev. From `apps/cloud`, run `npx convex deploy` once to create the production deployment.
2. Set the production environment, either in the dashboard (Settings → Environment Variables) or with `npx convex env set --prod NAME value`:

| Variable | Value |
|---|---|
| `WORKOS_CLIENT_ID` | from WorkOS (step 2) |
| `WORKOS_API_KEY` | from WorkOS. Used to read each new user's verified email. |
| `ENCRYPTION_KEY` | `openssl rand -hex 32`. Seals bank tokens with AES-256-GCM. Store a copy somewhere safe: without it, every bank must be re-linked. |
| `APP_URL` | where the web app is served, e.g. `https://app.yourdomain.com` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | from Stripe (step 3) |
| `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV=production` | from Plaid (step 4) |
| `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY` | optional: European banks. A multi-user service needs Enable Banking's full production contract; add `CONVEX_SITE_URL/enablebanking/callback` as a redirect URL |
| `RATES_URL` | optional: exchange-rate source (default: ECB via Frankfurter) |
| optional | `FREE_CONNECTIONS` (1), `SYNC_HOURS` (6), `PRO_PRICE_MONTHLY_LABEL` ($4), `PRO_PRICE_YEARLY_LABEL` ($36), `ENABLE_DEMO` (true) |

### 2. WorkOS (sign-in)
1. Create a WorkOS application and turn on AuthKit with the sign-in methods you want.
2. Redirects: add your app URL (e.g. `https://app.yourdomain.com/`) as a redirect URI and as the sign-in endpoint.
3. Authentication → Sessions → CORS: add your app's origin.
4. Domains: set up a custom authentication domain (e.g. `auth.yourdomain.com`). In production, AuthKit keeps the refresh token in a secure cookie on that domain. Pass it to the web build as `VITE_WORKOS_API_HOSTNAME`.

### 3. Stripe (billing)
1. Create a product "Pushback Pro" with two recurring prices, $4/month and $36/year, and copy both price IDs.
2. Settings → Billing → Customer portal: turn it on. Allow cancelling, switching between the two prices, and updating the payment method.
3. Developers → Webhooks: add `https://<your-deployment>.convex.site/stripe/webhook` for `checkout.session.completed` and `customer.subscription.created`, `.updated` and `.deleted`. Copy the signing secret.
4. Test first. Use test-mode keys, pay with `4242 4242 4242 4242`, and check that Settings shows Pro. Then cancel in the portal and check that the account goes back to free at the end of the period.

### 4. Plaid
Request production access. Plaid asks for a privacy policy, a security questionnaire and your use case, which is read-only transactions for subscription detection. Until it's approved, people can use SimpleFIN, which costs you nothing.

### 5. The web app
Build the cloud version against your deployment:

```sh
cd apps/cloud
npx convex deploy --cmd "npm run build:cloud -w @pushback/web" --cmd-url-env-var-name VITE_CONVEX_URL
```

with `VITE_WORKOS_CLIENT_ID` (and `VITE_WORKOS_API_HOSTNAME`) set in the environment. Serve `apps/web/dist-cloud` from any static host (Cloudflare Pages, Netlify, Vercel, S3 + CloudFront) on `APP_URL`. Send every path to `index.html`.

The manual **Deploy Pushback Cloud** GitHub Action does the same thing. Add a `CONVEX_DEPLOY_KEY` repo secret and a `VITE_WORKOS_CLIENT_ID` repo variable, and it uploads `dist-cloud` as an artifact.

### 6. Point the demo site at the cloud
Add the repo variable `VITE_CLOUD_URL=https://app.yourdomain.com`. The pricing buttons on the GitHub Pages demo then go to your sign-up instead of saying "Coming soon".

### 7. Legal pages
You need Terms of Service, a Privacy Policy and a refund policy. Stripe and Plaid both ask for them. Say plainly that cloud data is stored with Convex (your processor), that bank tokens are encrypted with a key only your deployment holds, that you never sell data, and that people can export or delete everything from Settings.

## Developing the cloud locally
```sh
cd apps/cloud
npx convex dev                      # or CONVEX_AGENT_MODE=anonymous npx convex dev for a local backend, no account
npx convex env set ENCRYPTION_KEY $(openssl rand -hex 32)
npx convex env set WORKOS_CLIENT_ID client_...
npm test                            # convex-test: sign-up, Demo Bank, insights, plan limits, billing, deletion
```
In another terminal, run `VITE_CONVEX_URL=http://127.0.0.1:3210 VITE_WORKOS_CLIENT_ID=client_... npm run dev:cloud -w @pushback/web`.

## Alternative: sell hosting from the self-hosted server
`apps/api` has the same plans built in. Set its `STRIPE_*` variables (see `.env.example`) and point the Stripe webhook at `https://YOUR_DOMAIN/api/billing/webhook`. This suits anyone who wants to run a paid instance on PostgreSQL instead of Convex. Without those variables, a self-hosted server never shows a plan, a price or a limit.
