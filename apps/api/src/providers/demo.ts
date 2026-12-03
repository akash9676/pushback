// Demo Bank: realistic made-up accounts so anyone can try the full flow without a real bank.
import { sampleAccounts } from '@pushback/core';
import type { SyncResult } from './types.js';

export function demoSync(): SyncResult {
  const today = Math.floor(Date.now() / 86_400_000);
  const accts = sampleAccounts(today);
  return {
    replaceAll: true,
    institution: 'Demo Bank',
    cursor: null,
    accounts: accts.map((a) => ({ externalId: a.id, name: a.name, mask: a.mask, type: a.type, currency: 'USD', balance: a.balance })),
    added: accts.flatMap((a) => a.transactions.map((t) => ({
      externalId: t.id, accountExternalId: a.id, postedOn: t.date, description: t.desc, amount: t.amount, pending: false,
    }))),
    modified: [],
    removed: [],
  };
}
