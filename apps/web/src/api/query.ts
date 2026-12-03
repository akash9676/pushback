import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: (n, e: any) => n < 2 && !(e && e.status >= 400 && e.status < 500) },
  },
});

export const keys = { config: ['config'], me: ['me'], insights: ['insights'], connections: ['connections'], sessions: ['sessions'], activity: ['activity'] } as const;
