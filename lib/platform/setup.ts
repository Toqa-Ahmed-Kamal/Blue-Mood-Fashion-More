// One-time platform setup from the browser (/platform/setup), for owners who cannot run `npm run platform:db`.
// It does exactly what the command line does — apply the migrations in drizzle/, then the seed (plans, Blue Mood
// and its BM_HOSTS, the first platform admin) — and then closes itself: once a platform admin exists it refuses.
//
// Guarded by PLATFORM_SETUP_KEY (a long random value the owner sets in Vercel and types in the form). Without it
// the page only explains what is missing. The command line (scripts/platform-db.ts) keeps working as before.
import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";

import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";

import type { PlatformDb } from "../repos/pg.ts";
import { seedPlatform, type SeedEnvironment } from "./seed.ts";
import { emailSchema, passwordSchema, personNameSchema } from "./validation.ts";

export const SETUP_KEY_MIN_LENGTH = 16;

export type SetupState = "no_database" | "no_key" | "ready" | "done";

const KEY_NAME = "PLATFORM_SETUP_KEY";
const normalName = (name: string) => name.trim().toUpperCase().replace(/[-\s]+/g, "_");

/**
 * The setup key, also when the variable name was typed with small letters, dashes or spaces around it
 * (platform-setup-key, " PLATFORM_SETUP_KEY") — a typo there should not block a non-technical owner.
 */
function setupKeyValue(): string {
  const exact = process.env[KEY_NAME];
  if (exact !== undefined) return exact.trim();
  const near = Object.keys(process.env).find((name) => normalName(name) === KEY_NAME);
  return near ? (process.env[near] ?? "").trim() : "";
}

export function setupKeyConfigured() {
  return setupKeyValue().length >= SETUP_KEY_MIN_LENGTH;
}

export type SetupKeyProblem = { problem: "missing" | "too_short"; environment: string; similarNames: string[] };

/** Why the key is not usable, for the setup page. Names only: no value (or its length) ever leaves the server. */
export function setupKeyProblem(): SetupKeyProblem | null {
  if (setupKeyConfigured()) return null;
  const similarNames = Object.keys(process.env).filter((name) => /SET_?UP.*KEY|KEY.*SET_?UP|PLATFORM.*SET_?UP/i.test(name) && normalName(name) !== KEY_NAME).slice(0, 5);
  return { problem: setupKeyValue() ? "too_short" : "missing", environment: process.env.VERCEL_ENV ?? "local", similarNames };
}

/** Timing-safe: compares hashes, so neither the length nor the content of the key leaks. */
export function setupKeyMatches(given: unknown) {
  const expected = setupKeyValue();
  if (expected.length < SETUP_KEY_MIN_LENGTH || typeof given !== "string") return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given.trim()), digest(expected));
}

export function setupEnvironment(): SeedEnvironment {
  const vercel = process.env.VERCEL_ENV;
  return vercel === "production" ? "production" : vercel === "preview" ? "preview" : "development";
}

/** True once a platform admin exists (the setup is then closed for good). No tables yet → false. */
export async function platformAdminExists(db: PlatformDb): Promise<boolean> {
  const result = (await db.execute(sql`select to_regclass('public.users') is not null as ready`)) as unknown as { rows: { ready: boolean }[] };
  if (!result.rows[0]?.ready) return false;
  const admins = (await db.execute(sql`select 1 from users where is_platform_admin limit 1`)) as unknown as { rows: unknown[] };
  return admins.rows.length > 0;
}

export const migrationsFolder = () => path.join(process.cwd(), "drizzle");

/** The same migrator `npm run platform:db -- migrate` uses (it is identical for Neon and PGlite). */
async function applyMigrations(db: PlatformDb, folder: string) {
  const migrations = readMigrationFiles({ migrationsFolder: folder });
  const engine = db as unknown as { dialect: { migrate(m: unknown, session: unknown, config: object): Promise<void> }; session: unknown };
  await engine.dialect.migrate(migrations, engine.session, { migrationsFolder: folder });
}

export type SetupInput = { name?: unknown; email?: unknown; password?: unknown };
export type SetupResult = { ok: true; actions: string[] } | { ok: false; status: number; code: "INVALID_INPUT" | "ALREADY_DONE"; detail: string | null };

/**
 * Migrations + seed + first platform admin. Validates first (nothing is written for a bad form), refuses when a
 * platform admin already exists, and the seed itself never overwrites anything.
 */
export async function runPlatformSetup(db: PlatformDb, input: SetupInput, options: { bmHosts: string[]; environment: SeedEnvironment; folder?: string }): Promise<SetupResult> {
  const name = personNameSchema.safeParse(typeof input.name === "string" ? input.name : "");
  const email = emailSchema.safeParse(typeof input.email === "string" ? input.email : "");
  const password = passwordSchema.safeParse(typeof input.password === "string" ? input.password : "");
  for (const field of [name, email, password]) {
    if (!field.success) return { ok: false, status: 400, code: "INVALID_INPUT", detail: field.error.issues[0]?.message ?? null };
  }
  if (await platformAdminExists(db)) return { ok: false, status: 409, code: "ALREADY_DONE", detail: null };
  await applyMigrations(db, options.folder ?? migrationsFolder());
  const report = await seedPlatform(db, {
    environment: options.environment,
    dryRun: false,
    bmHosts: options.bmHosts,
    platformAdmin: { name: name.data!, email: email.data!, password: password.data! },
    bmOwner: null,
    demo: null,
  });
  return { ok: true, actions: report.actions };
}
