// Postgres connection for the platform tables (server only). Neon's WebSocket Pool driver: real sessions, so
// transactions and SELECT … FOR UPDATE work (neon-http cannot hold a lock across statements).
// The pool is created on first use; nothing connects at build time or on pages that never touch the platform.
// Node 22 has a global WebSocket, so the `ws` package is not needed.
//
// Local tests only: DATABASE_URL=pglite://<folder> runs the same schema on PGlite (a real Postgres engine in the
// process, on disk). Refused on Vercel, so it can never be used by a deployment.
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";

import * as schema from "./schema.ts";
import type { PlatformDb } from "../repos/pg.ts";

let pool: Pool | null = null;
let local: { close(): Promise<void> } | null = null;
let db: PlatformDb | null = null;

export function isPlatformDbConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export const isLocalDatabaseUrl = (url: string) => url.startsWith("pglite://");

function localDb(url: string): PlatformDb {
  if (process.env.VERCEL) throw new Error("pglite:// is for local tests only");
  // Node's own require, taken at runtime: the bundler neither includes nor rewrites it, so PGlite never ships.
  const { createRequire } = process.getBuiltinModule("node:module");
  const load = createRequire(`${process.cwd()}/package.json`);
  const { PGlite } = load(["@electric-sql", "pglite"].join("/")) as { PGlite: new (dir: string) => { close(): Promise<void> } };
  const { drizzle: drizzleLocal } = load(["drizzle-orm", "pglite"].join("/")) as { drizzle: (config: object) => unknown };
  // One engine per process even if the server loads this module twice (proxy and routes are bundled apart).
  const shared = globalThis as typeof globalThis & { __platformPglite?: { close(): Promise<void> } };
  const client = (shared.__platformPglite ??= new PGlite(url.slice("pglite://".length)));
  local = client;
  return drizzleLocal({ client, schema }) as PlatformDb;
}

export function getDb(): PlatformDb {
  if (db) return db;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  if (isLocalDatabaseUrl(connectionString)) {
    db = localDb(connectionString);
    return db;
  }
  pool = new Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 });
  db = drizzle({ client: pool, schema }) as unknown as PlatformDb;
  return db;
}

/** For scripts: closes the connection so the process can exit. */
export async function closeDb() {
  await pool?.end();
  await local?.close();
  pool = null;
  local = null;
  db = null;
}
