// The super admin screen's actions (lib/platform/admin-api.ts) on a real Postgres engine (PGlite) and an
// in-memory Redis: create a store, reuse an existing owner, renew, suspend, addresses, and Blue Mood kept out.
import "./support/next-cache-stub.mjs";

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { installMemoryRedis } from "./support/memory-redis.mjs";

installMemoryRedis();
process.env.ADMIN_SESSION_SECRET = "s".repeat(48);
process.env.BM_HOSTS = "bm.example.com";
delete process.env.VERCEL_ENV;

const schema = await import("../lib/db/schema.ts");
const { createRepos } = await import("../lib/repos/pg.ts");
const directory = await import("../lib/platform/store-directory.ts");
const service = await import("../lib/platform/service.ts");
const panel = await import("../lib/platform/admin-api.ts");

const db = drizzle({ client: new PGlite(), schema });
await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
const repos = createRepos(db);
directory.useDirectoryRepos(repos);
service.useServiceRepos(repos);
await repos.plans.ensure({ id: "basic", name: "Basic", limits: { products: 10, staff: 2, orders_per_month: 100 } });
await repos.plans.ensure({ id: "pro", name: "Pro", limits: { products: 100, staff: 5, orders_per_month: 1000 } });
const { user: admin } = await service.createUser({ name: "Super", email: "super@example.com", isPlatformAdmin: true }, { userId: null });
const actor = { userId: admin.id };
const DAY = 86_400_000;

const form = (overrides = {}) => ({ name: "Rose Shop", slug: "rose-shop", host: "rose-shop.vercel.app", planId: "basic", trialDays: 14, accentColor: "#AA3366", ownerName: "Rose Owner", ownerEmail: "Rose@Example.com", ...overrides });

test("create: store + address + new owner, and a one-time set-password link on the store's own address", async () => {
  const result = await panel.createStoreFromPanel(form(), actor);
  assert.equal(result.ok, true, JSON.stringify(result));
  const { store, setPasswordUrl, ownerExisted } = result.value;
  assert.equal(store.name, "Rose Shop");
  assert.equal(store.status, "trial");
  assert.equal(store.effectiveStatus, "trial");
  assert.equal(store.accentColor, "#aa3366");
  assert.deepEqual(store.hosts, ["rose-shop.vercel.app"]);
  assert.deepEqual(store.owners, [{ name: "Rose Owner", email: "rose@example.com" }]);
  assert.equal(ownerExisted, false);
  assert.match(setPasswordUrl, /^https:\/\/rose-shop\.vercel\.app\/admin\/set-password\?token=[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await directory.resolveHost("rose-shop.vercel.app"), { kind: "store", storeId: store.id }, "the address opens the store at once");
  const [entry] = await repos.audit.list({ storeId: store.id });
  assert.equal(entry.actorUserId, admin.id, "audited under the super admin");
});

test("create: an owner e-mail that already has an account is reused (no new link)", async () => {
  const result = await panel.createStoreFromPanel(form({ name: "Rose Two", slug: "rose-two", host: "rose-two.vercel.app", ownerName: "Ignored", ownerEmail: "rose@example.com" }), actor);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.value.ownerExisted, true);
  assert.equal(result.value.setPasswordUrl, null);
  assert.deepEqual(result.value.store.owners, [{ name: "Rose Owner", email: "rose@example.com" }]);
});

test("create: refused with a clear code — no address, taken slug, taken address, bad slug, unknown plan", async () => {
  const cases = [
    [form({ slug: "x-one", host: "" }), "INVALID_INPUT", "HOST_FORMAT"],
    [form({ host: "other.vercel.app" }), "SLUG_TAKEN", null],
    [form({ slug: "rose-three" }), "HOST_TAKEN", null],
    [form({ slug: "Bad Slug!", host: "bad.vercel.app" }), "INVALID_INPUT", "SLUG_FORMAT"],
    [form({ slug: "admin", host: "adm.vercel.app" }), "INVALID_INPUT", "SLUG_RESERVED"],
    [form({ slug: "no-plan", host: "no-plan.vercel.app", planId: "gold" }), "PLAN_NOT_FOUND", null],
  ];
  for (const [body, code, detail] of cases) {
    const result = await panel.createStoreFromPanel(body, actor);
    assert.equal(result.ok, false, `${body.slug} should be refused`);
    assert.equal(result.code, code);
    if (detail) assert.equal(result.detail, detail);
    assert.equal(result.status, 400);
  }
  assert.deepEqual(await directory.resolveHost("no-plan.vercel.app"), { kind: "unknown" }, "nothing left behind");
});

test("create paid: active until the end of the chosen day (Cairo)", async () => {
  const result = await panel.createStoreFromPanel(form({ name: "Paid", slug: "paid-shop", host: "paid.vercel.app", trialDays: null, currentPeriodEnd: "2099-03-31", ownerEmail: "paid@example.com" }), actor);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.value.store.status, "active");
  assert.equal(result.value.store.currentPeriodEnd, "2099-03-31T21:59:59.000Z");
  assert.equal(result.value.store.trialEndsAt, null);
});

test("list: every store but Blue Mood, with the plans", async () => {
  await db.insert(schema.stores).values({ id: "bm", name: "Blue Mood", slug: "blue-mood", status: "active", planId: "pro" }).onConflictDoNothing();
  const result = await panel.listStores();
  assert.equal(result.ok, true);
  assert.ok(result.value.stores.every((store) => store.id !== "bm"));
  assert.deepEqual(result.value.stores.map((store) => store.slug).sort(), ["paid-shop", "rose-shop", "rose-two"]);
  assert.deepEqual(result.value.plans.map((plan) => plan.id).sort(), ["basic", "pro"]);
  const searched = await panel.listStores("two");
  assert.deepEqual(searched.value.stores.map((store) => store.slug), ["rose-two"]);
});

test("renew: adds days to the trial; on a paid / expired store it extends the paid period and activates it", async () => {
  const { value: { stores } } = await panel.listStores("rose-shop");
  const store = stores[0];
  const now = Date.parse(store.trialEndsAt) - 2 * DAY;
  const trial = await panel.updateStoreFromPanel(store.id, { extendDays: 10 }, actor, now);
  assert.equal(trial.value.store.trialEndsAt, new Date(Date.parse(store.trialEndsAt) + 10 * DAY).toISOString(), "added to the remaining trial");

  await panel.updateStoreFromPanel(store.id, { status: "active", currentPeriodEnd: "2000-01-01" }, actor);
  const expired = (await panel.listStores("rose-shop")).value.stores[0];
  assert.equal(expired.effectiveStatus, "expired", "paid period over");
  const fixedNow = Date.parse("2030-01-01T00:00:00Z");
  const renewed = await panel.updateStoreFromPanel(store.id, { extendDays: 30 }, actor, fixedNow);
  assert.equal(renewed.value.store.currentPeriodEnd, new Date(fixedNow + 30 * DAY).toISOString(), "counted from today when already over");
  assert.equal(renewed.value.store.status, "active");
});

test("suspend and re-activate; bad fields and unknown stores are refused", async () => {
  const store = (await panel.listStores("rose-two")).value.stores[0];
  const suspended = await panel.updateStoreFromPanel(store.id, { status: "suspended" }, actor);
  assert.equal(suspended.value.store.effectiveStatus, "suspended");
  assert.equal((await directory.getStoreState(store.id)).effectiveStatus, "suspended", "cache cleared: the store closes at once");
  const back = await panel.updateStoreFromPanel(store.id, { status: "trial" }, actor);
  assert.equal(back.value.store.effectiveStatus, "trial");
  assert.equal((await panel.updateStoreFromPanel(store.id, { slug: "new-slug" }, actor)).code, "INVALID_INPUT", "slug cannot change");
  assert.equal((await panel.updateStoreFromPanel(store.id, { extendDays: 0 }, actor)).code, "INVALID_INPUT");
  assert.equal((await panel.updateStoreFromPanel(store.id, { trialEndsAt: "31/12/2030" }, actor)).code, "INVALID_INPUT");
  const missing = await panel.updateStoreFromPanel("nostore", { status: "active" }, actor);
  assert.equal(missing.status, 404);
});

test("addresses: add one (opens the store), remove it (stops at once), a taken one is refused", async () => {
  const store = (await panel.listStores("rose-two")).value.stores[0];
  const added = await panel.addHostFromPanel(store.id, { host: "Shop.Rose.com" }, actor);
  assert.deepEqual(added.value.store.hosts.sort(), ["rose-two.vercel.app", "shop.rose.com"]);
  assert.deepEqual(await directory.resolveHost("shop.rose.com"), { kind: "store", storeId: store.id });
  assert.equal((await panel.addHostFromPanel(store.id, { host: "rose-shop.vercel.app" }, actor)).code, "HOST_TAKEN");
  assert.equal((await panel.addHostFromPanel(store.id, { host: "not a host" }, actor)).detail, "HOST_FORMAT");
  const removed = await panel.removeHostFromPanel(store.id, { host: "shop.rose.com" }, actor);
  assert.deepEqual(removed.value.store.hosts, ["rose-two.vercel.app"]);
  assert.deepEqual(await directory.resolveHost("shop.rose.com"), { kind: "unknown" });
});

test("endOfDay: yyyy-mm-dd → 23:59:59 Cairo; empty → null; anything else invalid", () => {
  assert.equal(panel.endOfDay("2030-06-15").toISOString(), "2030-06-15T21:59:59.000Z");
  assert.equal(panel.endOfDay(""), null);
  assert.equal(panel.endOfDay(null), null);
  assert.equal(panel.endOfDay("2030-6-15"), "invalid");
  assert.equal(panel.endOfDay(20300615), "invalid");
});

test("super admin login says which part is wrong, and still counts every failure for the lockout", () => {
  const source = readFileSync(new URL("../app/api/platform/login/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes('code: "UNKNOWN_EMAIL"') && source.includes('code: "WRONG_PASSWORD"'));
  const failure = source.indexOf("await emailLimit.recordLoginFailure(email, ipHash);");
  assert.ok(failure > 0 && failure < source.indexOf('code: "UNKNOWN_EMAIL"'), "the failure is recorded before answering");
  assert.ok(source.indexOf("loginLockedFor") < failure, "the lockout is checked first");
});
