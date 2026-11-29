// Platform database tasks (run locally, never by the build or by Vercel):
//
//   npm run platform:db -- status                         which migrations exist / are applied, environment tag
//   npm run platform:db -- migrate [--dry-run]            apply pending migrations from drizzle/
//   npm run platform:db -- seed --env=<production|preview|development> [--dry-run] [--demo] [--demo-host=x.vercel.app]
//
// Reads DATABASE_URL (and for seed: BM_HOSTS, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD, BM_OWNER_EMAIL,
// BM_OWNER_NAME) from the environment. Production also needs --confirm-production. See docs/platform-runbook.md.
import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { migrate as migrateLocal } from "drizzle-orm/pglite/migrator";

import { closeDb, getDb, isLocalDatabaseUrl } from "../lib/db/client.ts";
import { seedPlatform, type SeedEnvironment } from "../lib/platform/seed.ts";

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const MIGRATIONS = "./drizzle";

function databaseHost() {
  if (isLocalDatabaseUrl(process.env.DATABASE_URL ?? "")) return "local pglite (tests only)";
  try {
    return new URL(process.env.DATABASE_URL ?? "").host || "(unknown)";
  } catch {
    return "(invalid DATABASE_URL)";
  }
}

async function appliedMigrations(): Promise<number | null> {
  try {
    const result = (await getDb().execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`)) as unknown as { rows: { n: number }[] };
    return Number(result.rows[0]?.n ?? 0);
  } catch {
    return null;
  }
}

async function environmentTag(): Promise<string | null> {
  try {
    const result = (await getDb().execute(sql`select value from platform_meta where key = 'environment'`)) as unknown as { rows: { value?: string }[] };
    return result.rows[0]?.value ?? null;
  } catch {
    return null;
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  console.log(`database: ${databaseHost()}`);
  const journal = JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, "utf8")) as { entries: { tag: string }[] };

  if (command === "status") {
    const applied = await appliedMigrations();
    console.log(`migrations in repo: ${journal.entries.map((entry) => entry.tag).join(", ")}`);
    console.log(`applied: ${applied ?? "none (tables not created yet)"}`);
    console.log(`environment tag: ${(await environmentTag()) ?? "not set (not seeded yet)"}`);
    return;
  }

  if (command === "migrate") {
    const applied = (await appliedMigrations()) ?? 0;
    const pending = journal.entries.slice(applied).map((entry) => entry.tag);
    console.log(pending.length ? `pending: ${pending.join(", ")}` : "no pending migrations");
    if (flag("dry-run") || pending.length === 0) return;
    if (isLocalDatabaseUrl(process.env.DATABASE_URL ?? "")) await migrateLocal(getDb() as never, { migrationsFolder: MIGRATIONS });
    else await migrate(getDb() as never, { migrationsFolder: MIGRATIONS });
    console.log(`applied ${pending.length} migration(s)`);
    return;
  }

  if (command === "seed") {
    const environment = option("env") as SeedEnvironment | null;
    if (environment !== "production" && environment !== "preview" && environment !== "development") throw new Error("Pass --env=production|preview|development.");
    if (environment === "production" && !flag("confirm-production")) throw new Error("Seeding production also needs --confirm-production (after the backup in docs/platform-runbook.md).");
    const dryRun = flag("dry-run");
    const adminEmail = process.env.PLATFORM_ADMIN_EMAIL?.trim();
    const adminPassword = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
    const ownerEmail = process.env.BM_OWNER_EMAIL?.trim();
    const report = await seedPlatform(getDb(), {
      environment,
      dryRun,
      bmHosts: (process.env.BM_HOSTS ?? "").split(",").map((host) => host.trim()).filter(Boolean),
      platformAdmin: adminEmail ? { email: adminEmail, password: adminPassword } : null,
      bmOwner: ownerEmail ? { email: ownerEmail, name: process.env.BM_OWNER_NAME?.trim() || "Blue Mood Owner" } : null,
      demo: flag("demo") ? { host: option("demo-host") } : null,
    });
    for (const line of report.actions) console.log(`- ${line}`);
    // One-time links (shown once, copied by hand; only their hash is stored). Never logged anywhere else.
    if (report.bmOwnerPasswordToken) console.log(`\nbm owner set-password token (48 h, one use): ${report.bmOwnerPasswordToken}`);
    if (report.demoOwnerPasswordToken) console.log(`demo owner set-password token (48 h, one use): ${report.demoOwnerPasswordToken}`);
    if (!adminEmail) console.log("\nnote: PLATFORM_ADMIN_EMAIL not set, no platform admin created");
    return;
  }

  console.log("usage: npm run platform:db -- status | migrate [--dry-run] | seed --env=<production|preview|development> [--dry-run] [--demo] [--demo-host=host]");
  process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
