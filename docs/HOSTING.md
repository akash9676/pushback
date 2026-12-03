# Running Pushback as a paid service

Pushback works like Obsidian: the app is free and open source, and you pay only if someone else hosts it for you.

| | Self-hosted | Cloud (free) | Cloud Pro |
|---|---|---|---|
| Price | Free | $0 | $4/month or $36/year |
| Bank connections | Unlimited | 1 | Up to 25 |
| Sync | Automatic | When you press Sync | Automatic, every few hours |
| Calendar feed | Yes | No | Yes |
| Insights, cancel guides, letters, export | Yes | Yes | Yes |

Limits apply **only** when Stripe is configured. A self-hosted server with no `STRIPE_*` variables never shows a plan, a price or a limit.

Why these limits: they track what costs the host money. Plaid bills per linked bank (an "Item") every month, and every background sync is an API call. Insights, guides and letters cost nothing to run, so every plan gets them.

## Launch checklist

### 1. Stripe
1. Create a Stripe account and finish business verification.
2. **Product catalog → Add product** "Pushback Pro" with two recurring prices: $4/month and $36/year. Copy both price IDs (`price_…`).
3. **Settings → Billing → Customer portal**: turn it on. Allow cancelling, switching between the two prices, and updating the payment method.
4. **Developers → Webhooks → Add endpoint**: `https://YOUR_DOMAIN/api/billing/webhook`, with these events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`

   Copy the signing secret (`whsec_…`).
5. Use test-mode keys first. Pay with card `4242 4242 4242 4242`, then check that the account shows Pro. Cancel in the portal and check that it goes back to free at the end of the period.

### 2. Server
Any host that runs Docker and gives you a Postgres database works, for example Fly.io, Railway, Render or a VPS with `compose.yaml`.

```env
PUBLIC_URL=https://YOUR_DOMAIN
DATABASE_URL=postgres://…            # managed Postgres with automatic backups
ENCRYPTION_KEY=…                     # openssl rand -hex 32, kept in a secret store and backed up
TRUST_PROXY=1                        # behind the host's load balancer
STRIPE_SECRET_KEY=sk_live_…
STRIPE_WEBHOOK_SECRET=whsec_…
STRIPE_PRICE_MONTHLY=price_…
STRIPE_PRICE_YEARLY=price_…
WORKOS_CLIENT_ID=…                   # optional: passkeys, Google, magic links
WORKOS_API_KEY=…
PLAID_CLIENT_ID=…
PLAID_SECRET=…
PLAID_ENV=production
ENABLE_DEMO=true                     # lets people try it before linking a real bank
```

Migrations run on start. Card details never reach your server, because people pay on Stripe's hosted Checkout page.

### 3. Plaid production access
Request production access in the Plaid dashboard. Plaid asks for a privacy policy, a security questionnaire and your use case, which is read-only transaction data for subscription detection. Until it's approved, offer SimpleFIN: users bring their own token, and it costs you nothing.

### 4. Legal pages
You need Terms of Service, a Privacy Policy and a refund policy. Stripe and Plaid both ask for them. State plainly that you never sell data and that people can export or delete everything from Settings.

### 5. Point the demo site at the cloud
On GitHub, go to **Settings → Secrets and variables → Actions → Variables** and add `VITE_CLOUD_URL=https://YOUR_DOMAIN`. The pricing buttons on the GitHub Pages demo then link to your hosted sign-up instead of saying "Coming soon".

## How billing works in the code
- `apps/api/src/lib/stripe.ts` calls Stripe over plain HTTPS (no SDK) and checks webhook signatures (HMAC-SHA256, 5-minute replay window, constant-time compare).
- `apps/api/src/routes/billing.ts` creates Checkout and portal sessions and handles the webhook. Each event is re-read from the Stripe API before it is applied, so late or out-of-order events can't leave someone on the wrong plan.
- `apps/api/src/lib/plan.ts`: `isPro()` is always true when billing is off.
- Deleting an account cancels its Stripe subscription first.
