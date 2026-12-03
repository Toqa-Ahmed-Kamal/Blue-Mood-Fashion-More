// The one-time browser setup (lib/platform/setup.ts) on an EMPTY Postgres (PGlite): it applies the migrations,
// seeds Blue Mood and the first platform admin, then refuses to run again. Also the setup key check.
import assert from "node:assert/strict";
import test from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

const schema = await import("../lib/db/schema.ts");
const setup = await import("../lib/platform/setup.ts");
const { verifyPlatformPassword } = await import("../lib/platform/passwords.ts");

const folder = new URL("../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = drizzle({ client: new PGlite(), schema });
const options = { bmHosts: ["bm.example.com"], environment: "production", folder };
const admin = { name: "Toqa", email: "Owner@Example.com", password: "a-long-password" };

test("setup key: required, at least 16 characters, compared exactly", () => {
  delete process.env.PLATFORM_SETUP_KEY;
  assert.equal(setup.setupKeyConfigured(), false);
  assert.equal(setup.setupKeyMatches("anything"), false);
  process.env.PLATFORM_SETUP_KEY = "short";
  assert.equal(setup.setupKeyConfigured(), false, "too short counts as missing");
  assert.equal(setup.setupKeyMatches("short"), false);
  process.env.PLATFORM_SETUP_KEY = "k".repeat(20);
  assert.equal(setup.setupKeyConfigured(), true);
  assert.equal(setup.setupKeyMatches("k".repeat(20)), true);
  assert.equal(setup.setupKeyMatches(" " + "k".repeat(20) + " "), true, "spaces around a pasted key are ignored");
  assert.equal(setup.setupKeyMatches("k".repeat(19)), false);
  assert.equal(setup.setupKeyMatches(undefined), false);
});

test("setup key: a near-miss variable name still works; the page is told why a key is unusable", () => {
  delete process.env.PLATFORM_SETUP_KEY;
  assert.equal(setup.setupKeyProblem().problem, "missing");
  process.env["platform-setup-key "] = "m".repeat(20);
  assert.equal(setup.setupKeyConfigured(), true, "small letters / dashes / spaces in the name are accepted");
  assert.equal(setup.setupKeyMatches("m".repeat(20)), true);
  assert.equal(setup.setupKeyProblem(), null);
  delete process.env["platform-setup-key "];
  process.env.SETUP_KEY = "x".repeat(20);
  assert.deepEqual(setup.setupKeyProblem().similarNames, ["SETUP_KEY"], "a different name is pointed out (name only)");
  delete process.env.SETUP_KEY;
  process.env.PLATFORM_SETUP_KEY = "zq7wx";
  assert.equal(setup.setupKeyProblem().problem, "too_short");
  assert.ok(!JSON.stringify(setup.setupKeyProblem()).includes("zq7wx"), "the value never appears");
  process.env.PLATFORM_SETUP_KEY = "k".repeat(20);
});

test("a bad form writes nothing (no tables are created)", async () => {
  const bad = await setup.runPlatformSetup(db, { ...admin, password: "short" }, options);
  assert.deepEqual(bad, { ok: false, status: 400, code: "INVALID_INPUT", detail: "PASSWORD_TOO_SHORT" });
  assert.equal((await setup.runPlatformSetup(db, { ...admin, email: "nope" }, options)).detail, "EMAIL_FORMAT");
  assert.equal(await setup.platformAdminExists(db), false, "empty database reads as not set up");
  const tables = await db.execute(sql`select to_regclass('public.users') as t`);
  assert.equal(tables.rows[0].t, null);
});

test("empty database → migrations + Blue Mood + first platform admin", async () => {
  const result = await setup.runPlatformSetup(db, admin, options);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.actions.includes("platform admin created"));
  assert.ok(result.actions.includes("bm host added: bm.example.com"));
  const [user] = await db.select().from(schema.users);
  assert.equal(user.email, "owner@example.com");
  assert.equal(user.isPlatformAdmin, true);
  assert.equal(await verifyPlatformPassword("a-long-password", user.passwordHash), true);
  const [bm] = await db.select().from(schema.stores);
  assert.equal(bm.id, "bm");
  const [tag] = await db.select().from(schema.platformMeta);
  assert.equal(tag.value, "production");
  assert.equal(await setup.platformAdminExists(db), true);
});

test("closed once done: a second run is refused and changes nothing", async () => {
  const again = await setup.runPlatformSetup(db, { ...admin, email: "other@example.com" }, options);
  assert.deepEqual(again, { ok: false, status: 409, code: "ALREADY_DONE", detail: null });
  assert.equal((await db.select().from(schema.users)).length, 1);
});

test("environment follows VERCEL_ENV", () => {
  const saved = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "production";
  assert.equal(setup.setupEnvironment(), "production");
  process.env.VERCEL_ENV = "preview";
  assert.equal(setup.setupEnvironment(), "preview");
  delete process.env.VERCEL_ENV;
  assert.equal(setup.setupEnvironment(), "development");
  if (saved !== undefined) process.env.VERCEL_ENV = saved;
});
