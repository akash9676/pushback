import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createApi } from '@backend';
import type { Api, Action, Insights, Item } from './types';
import { keys, queryClient } from './query';
import { setDisplayCurrency } from '../lib/format';

export { keys, queryClient };
export const IS_DEMO = import.meta.env.MODE === 'demo';
/**
 * The demo build is the public marketing site. The app itself only runs inside the live preview on
 * that page (an iframe at `?embed`), signed in to a made-up demo account kept in this browser.
 */
export const IS_EMBED = IS_DEMO && new URLSearchParams(window.location.search).has('embed');
export const IS_MARKETING = IS_DEMO && !IS_EMBED;
/** Pushback Cloud: the hosted service on Convex (see apps/cloud). */
export const IS_CLOUD = import.meta.env.MODE === 'cloud';
export const api: Api = createApi();

export const useConfig = () => useQuery({ queryKey: keys.config, queryFn: () => api.config(), staleTime: Infinity });
export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api.me(), staleTime: 60_000 });
export const useInsights = (enabled = true) => {
  const q = useQuery({ queryKey: keys.insights, queryFn: () => api.insights(), enabled });
  // Before anything below renders an amount: totals use the person's display currency.
  setDisplayCurrency(q.data?.currency);
  return q;
};
export const useConnections = () => useQuery({
  queryKey: keys.connections,
  queryFn: () => api.connections(),
  // Poll while a bank is syncing so status flips without a refresh.
  refetchInterval: (q) => (q.state.data?.some((c) => c.status === 'syncing') ? 2000 : false),
});

/** A mutation that refreshes everything it could have changed. */
export function useAct<A, R>(fn: (a: A) => Promise<R>, invalidate: readonly (readonly string[])[] = [keys.insights]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k }))),
  });
}

type ActionPatch = Omit<Action, 'itemKey'> | null;

/** Apply a decision to cached insights so the UI reflects it immediately (the refetch then confirms). */
function patchInsights(ins: Insights, key: string, patch: ActionPatch): Insights {
  if (key.startsWith('alert:')) {
    const k = key.slice(6);
    return patch?.dismissed ? { ...ins, alerts: ins.alerts.filter((a) => a.key !== k) } : ins;
  }
  const apply = (it: Item): Item => {
    if (it.id !== key) return it;
    const action: Action | null = patch === null ? null : { ...(it.action || {}), ...patch, itemKey: key };
    const cancelling = action?.decision === 'cancel' && action.cancelledOn;
    const verification = !cancelling ? null
      : it.verification && it.action?.cancelledOn === action!.cancelledOn ? it.verification
      : ({ state: 'watching', expectedBy: action!.cancelledOn! } as Item['verification']);
    return { ...it, action, verification, dismissed: !!action?.dismissed, label: action?.label ?? null };
  };
  return { ...ins, subscriptions: ins.subscriptions.map(apply), bills: ins.bills.map(apply) };
}

/** Decide / label / hide / undo for one item or alert, instantly, with rollback if the save fails. */
export function useItemAction(key: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: ActionPatch) => (patch === null ? api.clearAction(key) : api.setAction(key, patch)),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: keys.insights });
      const prev = qc.getQueryData<Insights>(keys.insights);
      if (prev) qc.setQueryData(keys.insights, patchInsights(prev, key, patch));
      return { prev };
    },
    onError: (_e, _p, ctx) => { if (ctx?.prev) qc.setQueryData(keys.insights, ctx.prev); },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.insights }),
  });
}

/** Kick off the session + dashboard data before React even renders (they don't depend on each other). */
export function prefetchInsights() {
  queryClient.prefetchQuery({ queryKey: keys.me, queryFn: () => api.me(), staleTime: 60_000 }).then(() => {
    if (queryClient.getQueryData(keys.me)) {
      queryClient.prefetchQuery({ queryKey: keys.insights, queryFn: () => api.insights() });
      queryClient.prefetchQuery({ queryKey: keys.connections, queryFn: () => api.connections() });
    }
  });
}
