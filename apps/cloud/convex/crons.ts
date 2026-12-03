import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();
// Pro accounts: refresh real bank connections that haven't synced in SYNC_HOURS (default 6).
crons.interval('sync pro connections', { minutes: 30 }, internal.connections.scheduledSync, {});
// Exchange rates for showing totals in one currency.
crons.interval('refresh exchange rates', { hours: 12 }, internal.rates.refresh, {});
export default crons;
