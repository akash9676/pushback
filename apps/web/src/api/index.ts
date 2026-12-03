import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HttpApi } from './http';
import { DemoApi } from './demo';
import type { Api } from './types';

export const IS_DEMO = import.meta.env.MODE === 'demo';
export const api: Api = IS_DEMO ? new DemoApi() : new HttpApi();

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: (n, e: any) => n < 2 && !(e && e.status >= 400 && e.status < 500) },
  },
});

export const keys = { config: ['config'], me: ['me'], insights: ['insights'], connections: ['connections'], sessions: ['sessions'], activity: ['activity'] } as const;

export const useConfig = () => useQuery({ queryKey: keys.config, queryFn: () => api.config(), staleTime: Infinity });
export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api.me(), staleTime: 60_000 });
export const useInsights = (enabled = true) => useQuery({ queryKey: keys.insights, queryFn: () => api.insights(), enabled });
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
