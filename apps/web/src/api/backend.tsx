// The backend for the demo (in-browser) and self-hosted (HTTP) builds. `--mode cloud` swaps this
// module for backend.cloud.tsx via the @backend alias, so Convex code never ships in these builds.
import type { ReactNode } from 'react';
import { HttpApi } from './http';
import { DemoApi } from './demo';
import type { Api } from './types';

export function createApi(): Api {
  if (import.meta.env.MODE !== 'demo') return new HttpApi();
  const demo = new DemoApi();
  if (!new URLSearchParams(window.location.search).has('embed')) return demo;
  // The live preview on the marketing page opens straight into a demo account with Demo Bank linked.
  const me = demo.me.bind(demo);
  let starting: Promise<unknown> | null = null;
  demo.me = async () => {
    if (!(await me())) await (starting ??= demo.signIn({ email: 'you@example.com', password: 'demo' }).then(() => demo.linkDemo()).finally(() => { starting = null; }));
    return me();
  };
  return demo;
}

export function Backend({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
