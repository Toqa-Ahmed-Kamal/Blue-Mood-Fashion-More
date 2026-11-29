// Postgres connection for the platform tables (server only). Neon's WebSocket Pool driver: real sessions, so
// transactions and SELECT … FOR UPDATE work (neon-http cannot hold a lock across statements).
// The pool is created on first use; nothing connects at build time or on pages that never touch the platform.
// Node 22 has a global WebSocket, so the `ws` package is not needed.
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";

import * as schema from "./schema.ts";
import type { PlatformDb } from "../repos/pg.ts";

let pool: Pool | null = null;
let db: PlatformDb | null = null;

export function isPlatformDbConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDb(): PlatformDb {
  if (db) return db;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  pool = new Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 });
  db = drizzle({ client: pool, schema }) as unknown as PlatformDb;
  return db;
}

/** For scripts: closes the pool so the process can exit. */
export async function closeDb() {
  await pool?.end();
  pool = null;
  db = null;
}
