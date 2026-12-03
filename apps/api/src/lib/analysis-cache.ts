import type { PreparedAnalysis } from '@pushback/core';

// The analysis only depends on a user's transactions, which change only on sync. Keeping the last
// result per user means marking things cancelled/kept (the common action) skips the heavy pass and
// the transactions query entirely. LRU-bounded so a large instance can't grow it without limit.
const MAX = 500;
const cache = new Map<string, { sig: string; prepared: PreparedAnalysis }>();

export function getAnalysis(userId: string, sig: string) {
  const hit = cache.get(userId);
  return hit && hit.sig === sig ? hit.prepared : null;
}
export function putAnalysis(userId: string, sig: string, prepared: PreparedAnalysis) {
  cache.delete(userId);
  cache.set(userId, { sig, prepared });
  if (cache.size > MAX) cache.delete(cache.keys().next().value!);
}
export function forgetAnalysis(userId: string) { cache.delete(userId); }
