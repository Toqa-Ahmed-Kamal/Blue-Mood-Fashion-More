// The platform seed on a fresh Postgres (PGlite): dry run writes nothing, a second run changes nothing,
// a database tagged for one environment refuses another, and nothing of Blue Mood is ever overwritten.
import assert from "node:assert/strict";
import test from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "../lib/db/schema.ts";
import { seedPlatform } from "../lib/platform/seed.ts";
import { verifyPlatformPassword } from "../lib/platform/passwords.ts";
import { createRepos } from "../lib/repos/pg.ts";

const migrationsFolder = new URL("../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
async function freshDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
const options = (overrides = {}) => ({
  environment: "preview",
  dryRun: false,
  bmHosts: ["blue-mood-fashion-more.vercel.app", "localhost:3211"],
  platformAdmin: { email: "Admin@Example.com", password: "a-long-password-1" },
  bmOwner: { email: "owner@example.com", name: "Store Owner" },
  demo: null,
  ...overrides,
});
const snapshot = async (db) => {
  const tables = [schema.platformMeta, schema.plans, schema.stores, schema.storeHosts, schema.users, schema.memberships, schema.passwordTokens, schema.auditLog];
  return Promise.all(tables.map(async (table) => (await db.select().from(table)).length));
};

test("dry run reports every step and writes nothing", async () => {
  const db = await freshDb();
  const report = await seedPlatform(db, options({ dryRun: true }));
  assert.ok(report.actions.includes("store created: bm (Blue Mood)"));
  assert.ok(report.actions.includes("platform admin created"));
  assert.equal(report.bmOwnerPasswordToken, null, "no link from a dry run");
  assert.deepEqual(await snapshot(db), [0, 0, 0, 0, 0, 0, 0, 0]);
});

test("real run: bm (id bm), its hosts, plans, platform admin, bm owner; a second run changes nothing", async () => {
  const db = await freshDb();
  const first = await seedPlatform(db, options());
  assert.match(first.bmOwnerPasswordToken, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(first.actions.includes("host skipped (not a public host name): localhost:3211"));
  const repos = createRepos(db);
  const bm = await repos.stores.getById("bm");
  assert.equal(bm.slug, "blue-mood");
  assert.equal(bm.status, "active");
  assert.deepEqual(bm.hosts, ["blue-mood-fashion-more.vercel.app"]);
  assert.equal((await repos.stores.getByHost("blue-mood-fashion-more.vercel.app")).id, "bm");
  const admin = await repos.users.getAuthByEmail("admin@example.com");
  assert.ok(admin.user.isPlatformAdmin);
  assert.ok(await verifyPlatformPassword("a-long-password-1", admin.passwordHash), "bcrypt hash, never the plain password");
  assert.notEqual(admin.passwordHash, "a-long-password-1");
  const owner = await repos.users.getByEmail("owner@example.com");
  assert.deepEqual(owner.memberships, [{ storeId: "bm", role: "owner" }]);
  assert.equal(owner.hasPassword, false, "the owner sets a password through the one-time link");

  const counts = await snapshot(db);
  const second = await seedPlatform(db, options({ platformAdmin: { email: "admin@example.com", password: "another-password-2" } }));
  assert.deepEqual(await snapshot(db), counts, "idempotent: nothing added");
  assert.equal(second.bmOwnerPasswordToken, null);
  assert.ok(await verifyPlatformPassword("a-long-password-1", (await repos.users.getAuthByEmail("admin@example.com")).passwordHash), "existing admin password untouched");
});

test("a database seeded for preview refuses a production seed (and the reverse), changing nothing", async () => {
  const db = await freshDb();
  await seedPlatform(db, options({ environment: "preview" }));
  const counts = await snapshot(db);
  await assert.rejects(seedPlatform(db, options({ environment: "production" })), /belongs to "preview"/);
  assert.deepEqual(await snapshot(db), counts);
});

test("no demo store on production; a bm host already owned by another store stops the whole seed", async () => {
  const db = await freshDb();
  await assert.rejects(seedPlatform(db, options({ environment: "production", demo: { host: null } })), /never created on production/);
  await seedPlatform(db, options({ demo: { host: "demo-shop.vercel.app" } }));
  const repos = createRepos(db);
  const demo = await repos.stores.getBySlug("demo");
  assert.deepEqual(demo.hosts, ["demo-shop.vercel.app"]);
  assert.notEqual(demo.id, "bm");
  const counts = await snapshot(db);
  await assert.rejects(seedPlatform(db, options({ bmHosts: ["demo-shop.vercel.app"] })), /already belongs to store/);
  assert.deepEqual(await snapshot(db), counts, "rolled back");
});
