export interface ProviderAccount { externalId: string; name: string; mask: string | null; type: string | null; currency: string | null; balance: number | null }
export interface ProviderTx { externalId: string; accountExternalId: string | null; postedOn: string; description: string; amount: number; pending: boolean }
export interface SyncResult {
  accounts: ProviderAccount[];
  added: ProviderTx[];
  modified: ProviderTx[];
  removed: string[];
  cursor: string | null;
  /** Provider returns the full picture each time: replace what we stored. */
  replaceAll?: boolean;
  institution?: string;
}

/** A provider problem the person can act on (re-link, wrong token…), shown as-is. */
export class ProviderError extends Error {
  constructor(message: string, public kind: 'reauth' | 'error' = 'error', public code = '') { super(message); }
}

export const MAX_HISTORY_DAYS = 730;
