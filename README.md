# Pushback

**Find every subscription quietly charging you, then get out of them.** Pushback links to your bank, finds every recurring charge (including the forgotten ones, the price hikes, and that second Claude seat), walks you through cancelling, and checks your bank feed to make sure the charges really stopped.

Open source, self-hostable, no ads, no trackers, nothing to sell.

- **Live demo (made-up data, runs in your browser):** https://akash9676.github.io/pushback/
- **Self-host:** `docker compose up -d` → http://localhost:8080

## What it does that other trackers don't

| | |
|---|---|
| **Seats, not "duplicates"** | Several Claude / ChatGPT / Cursor plans (e.g. rotated behind a CLI proxy) show as separate seats, each with its plan tier (Pro, Max 5x, Max 20x…), card, billing day and your own label. A same-day double charge that repeats every month is a seat; one that happens once is a duplicate. |
| **Proof it stopped** | Log the cancel date, method and confirmation number. Pushback watches the bank feed: *watching* → *confirmed stopped*, or *charged after cancel* with a dispute letter ready. |
| **Letters that cite the law** | Cancel, refund, card dispute (Fair Credit Billing Act, 60 days) and stop-payment (Regulation E) letters, filled in with your details. |
| **Price hikes in yearly dollars** | "$15.49 → $17.99" becomes "+$30 a year". |
| **Annual renewals 60 days early** | Before yearly plans renew and stop being refundable. |
| **Trials** | Detects $0.99 → $14.95 conversions, and tracks trials you add by hand. |
| **Calendar feed** | A private ICS link for Google / Apple / Outlook calendars: renewals, trial ends, cancellation checks. |
| **Usage-based AI spend** | OpenAI API and OpenRouter top-ups show as average monthly spend, not fake subscriptions. |
| **Bank fees** | Overdraft, foreign-transaction and late fees, with a script for asking for a refund. |

## Self-hosting

```sh
git clone https://github.com/akash9676/pushback && cd pushback
cp .env.example .env        # optional: set PUBLIC_URL, WorkOS, Plaid
docker compose up -d
```

Open http://localhost:8080, create an account, and link **Demo Bank** to look around. For real accounts, *Accounts → Link account* asks where the account is and shows what works there. Link as many banks, in as many countries, as you like:

| Where | How | Setup |
| --- | --- | --- |
| **Europe** (EU/EEA + UK: Germany, France, Spain, Italy, the Nordics…, ~2,500 banks) | **Enable Banking** (PSD2 open banking). You log in on your bank's own site. | Free for your own accounts: create an application at [enablebanking.com](https://enablebanking.com/) (*restricted production*), link your accounts in its control panel, allow the redirect URL `PUBLIC_URL/api/connections/enablebanking/callback`, and set `ENABLE_BANKING_APP_ID` + `ENABLE_BANKING_PRIVATE_KEY` (or `ENABLE_BANKING_PRIVATE_KEY_FILE`). Consent lasts up to 180 days; Pushback asks you to reconnect after that. |
| **US / Canada** | **Plaid** (12,000+ institutions) | Keys from dashboard.plaid.com: `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`. The sandbox is free; test with `user_good` / `pass_good`. |
| **US / Canada** | **SimpleFIN Bridge** (most private, about $15/year to simplefin.org) | None. Paste a setup token. |
| **Anywhere** (India, Australia, Switzerland, Japan…) | **Upload a statement**: the monthly PDF (password-locked ones too), or a CSV / OFX / QFX export. | None. The PDF is opened in your browser, and its password never leaves it. Currency is detected (€, ₹, £, lakh grouping like 1,00,000.00, a currency column, OFX `CURDEF`) and can be changed. Separate withdrawal/deposit columns are told apart by the running balance. Re-upload any time; overlapping rows are stored once. |
| **No bank at all** | **Add subscriptions by hand**: name, price, currency, how often, next renewal. | None. |

India has no open bank feed an independent app can use (its Account Aggregator network only admits licensed companies), so Indian accounts come in by statement upload: the e-statement PDF that HDFC, ICICI, SBI, Axis and others email every month works as is, after you type its password. Scanned (image-only) PDFs have no text to read; download a CSV for those.

**Currencies.** Every account keeps its own currency, and each plan shows the price you're actually charged (₹649, €13.99, $20). The same service paid in two currencies is two plans. Totals, savings and alerts are converted into one display currency (*Settings → Currency*, or *Automatic* = what most charges are in) using the ECB's daily reference rates from [Frankfurter](https://frankfurter.dev) (free, no key, nothing about you is sent). Offline? Set `RATES_URL=` and built-in rates are used.

### Sign-in

- **Email + password** works with no outside services (Argon2id, `PASSWORD_LOGIN=true`).
- **WorkOS AuthKit** adds passkeys, Google/GitHub, magic links and MFA, and is free up to 1M users. Set `WORKOS_CLIENT_ID` and `WORKOS_API_KEY`, and add `PUBLIC_URL/api/auth/workos/callback` as a redirect URI in the WorkOS dashboard. WorkOS only sees who signs in. Bank data never leaves your server.

### Without Docker

```sh
npm install
npm run build
npm start                    # embedded Postgres (PGlite) in ./data, no database to install
DATABASE_URL=postgres://… npm start   # or a real PostgreSQL
```

Development: `npm run dev -w @pushback/api` and `npm run dev -w @pushback/web` (Vite proxies `/api` to :8080).

## Pushback Cloud (hosted, paid)

Pushback follows the Obsidian model: the app is free, and you pay only if someone else hosts it. Pushback Cloud runs on [Convex](https://convex.dev) (`apps/cloud`) with WorkOS sign-in. It has a free plan (1 bank, manual sync) and Pro ($4/month or $36/year: up to 25 banks, background sync, calendar feed) through Stripe Checkout. Cloud screens update live across tabs and devices. Self-hosting stays on PostgreSQL with every feature unlocked. See [docs/HOSTING.md](docs/HOSTING.md) for how it fits together and the launch checklist.

## Security model

- Passwords: Argon2id (OWASP parameters). Login always runs one hash, so response time doesn't reveal which emails have accounts. Per-email lockout and per-IP rate limits apply.
- Sessions: random 256-bit tokens. Only their SHA-256 is stored. Cookies are `HttpOnly`, `SameSite=Lax`, and `__Host-`/`Secure` behind HTTPS. Sessions are 30-day sliding, rotate on sign-in, and you can sign out other devices.
- CSRF: double-submit token header plus an `Origin` check on every state change.
- Bank credentials (Plaid access tokens, SimpleFIN access URLs, Enable Banking sessions) are encrypted with AES-256-GCM using `ENCRYPTION_KEY`. They are never returned by the API and never logged.
- SimpleFIN setup tokens may only point at allowlisted HTTPS hosts (no SSRF).
- Every query is scoped to the signed-in user, and tests check cross-account access.
- Strict Content-Security-Policy (no inline scripts), HSTS, `frame-ancestors 'none'`, `no-referrer`.
- An audit log of sign-ins and account changes is visible to the user. Export all your data as JSON, or delete your account (cascades, and revokes Plaid access).

## Project layout

```
packages/core   detection engine, cancel guides, letters, calendar (plain JS, shared by server and demo)
apps/api        Fastify 5 + Drizzle ORM + PostgreSQL / PGlite, auth, bank providers, sync
apps/cloud      Pushback Cloud on Convex: schema, reactive insights, sync, Stripe webhook, crons
apps/web        React 19 + Vite + Tailwind 4 + Motion; `--mode demo` builds GitHub Pages, `--mode cloud` builds Pushback Cloud
```

`npm test` runs the engine tests, the API integration tests (in-memory Postgres) and the Convex function tests (convex-test).

Pushback is not financial or legal advice. MIT licensed.
