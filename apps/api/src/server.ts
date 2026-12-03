import { loadEnv, billingEnabled } from './env.js';
import { openDatabase } from './db/index.js';
import { buildApp } from './app.js';
import { startScheduler } from './services/sync.js';
import { startRates } from './services/rates.js';

const env = loadEnv();
const { db, close, kind } = await openDatabase(env);
const { app, ctx } = await buildApp(env, db);

const stopSync = startScheduler(db, { plaid: ctx.plaid, simplefin: ctx.simplefin, enablebanking: ctx.enablebanking, vault: ctx.vault }, env.SYNC_HOURS, app.log, { proOnly: billingEnabled(env) });
const stopRates = startRates(env.RATES_URL, app.log);
const purge = setInterval(() => { ctx.sessions.purgeExpired().catch(() => undefined); }, 6 * 3_600_000);
purge.unref();

await app.listen({ port: env.PORT, host: env.HOST });
app.log.info(`Pushback is running on http://localhost:${env.PORT} (database: ${kind}; sign-in: ${[env.PASSWORD_LOGIN && 'password', ctx.workos && 'WorkOS'].filter(Boolean).join(' + ')}; banks: ${[ctx.plaid && 'Plaid', ctx.enablebanking && 'Enable Banking', 'SimpleFIN', 'statement upload', env.ENABLE_DEMO && 'Demo'].filter(Boolean).join(', ')})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    stopSync(); stopRates(); clearInterval(purge);
    await app.close();
    await close();
    process.exit(0);
  });
}
