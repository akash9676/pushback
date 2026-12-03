import { mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import * as schema from './schema.js';
import type { Env } from '../env.js';

export type DB = NodePgDatabase<typeof schema>;
export { schema };

const MIGRATIONS = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/**
 * PostgreSQL when DATABASE_URL is set; otherwise an embedded Postgres (PGlite) stored in DATA_DIR,
 * or fully in memory when DATABASE_URL is "memory://" (tests).
 */
export async function openDatabase(env: Env): Promise<{ db: DB; close: () => Promise<void>; kind: string }> {
  if (env.DATABASE_URL.startsWith('postgres')) {
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder: MIGRATIONS });
    return { db, close: () => pool.end(), kind: 'postgres' };
  }
  let client: PGlite;
  if (env.DATABASE_URL === 'memory://') client = new PGlite();
  else {
    const dir = resolve(env.DATA_DIR, 'pg');
    mkdirSync(dir, { recursive: true });
    client = new PGlite(join(dir));
  }
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS });
  return { db: db as unknown as DB, close: () => client.close(), kind: env.DATABASE_URL === 'memory://' ? 'memory' : 'embedded' };
}
