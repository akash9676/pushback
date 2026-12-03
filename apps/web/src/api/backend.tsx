// The backend for the demo (in-browser) and self-hosted (HTTP) builds. `--mode cloud` swaps this
// module for backend.cloud.tsx via the @backend alias, so Convex code never ships in these builds.
import type { ReactNode } from 'react';
import { HttpApi } from './http';
import { DemoApi } from './demo';
import type { Api } from './types';

export function createApi(): Api {
  return import.meta.env.MODE === 'demo' ? new DemoApi() : new HttpApi();
}

export function Backend({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
