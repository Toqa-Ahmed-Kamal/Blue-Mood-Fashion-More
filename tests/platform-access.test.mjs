// Store resolution, the signed store header, sessions and access — on a real Postgres engine (PGlite) and an
// in-memory Redis. Every check here is what each admin API runs (lib/admin-users.ts requireAccess).
import "./support/next-cache-stub.mjs";

import assert from "node:assert/strict";
import test from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { installMemoryRedis } from "./support/memory-redis.mjs";

const redis = installMemoryRedis();
process.env.ADMIN_SESSION_SECRET = "s".repeat(48);
process.env.BM_HOSTS = "bm.example.com, localhost:3211";
process.env.PLATFORM_HOSTS = "platform.example.com";
delete process.env.VERCEL_ENV;

const schema = await import("../lib/db/schema.ts");
const { createRepos } = await import("../lib/repos/pg.ts");
const directory = await import("../lib/platform/store-directory.ts");
const service = await import("../lib/platform/service.ts");
const header = await import("../lib/platform/store-header.ts");
const sessions = await import("../lib/platform/sessions.ts");
const users = await import("../lib/admin-users.ts");
const adminAuth = await import("../lib/admin-auth.ts");
const team = await import("../lib/team-auth.ts");
const { BM_STORE_ID } = await import("../lib/store-keys.ts");

const db = drizzle({ client: new PGlite(), schema });
await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
const repos = createRepos(db);
directory.useDirectoryRepos(repos);
service.useServiceRepos(repos);
const system = { userId: null };
await repos.plans.ensure({ id: "basic", name: "Basic", limits: { products: 10, staff: 2, orders_per_month: 100 } });

const storeA = await service.createStore({ name: "Store A", slug: "store-a", host: "a.example.com", planId: "basic", trialDays: 30, owner: { name: "Owner A", email: "owner-a@example.com" } }, system);
const storeB = await service.createStore({ name: "Store B", slug: "store-b", host: "b.example.com", planId: "basic", trialDays: 30, owner: { name: "Owner B", email: "owner-b@example.com" } }, system);

function request(host, { storeFor = host, store, cookie = "" } = {}) {
  const headers = new Headers({ host, cookie });
  const storeId = store ?? null;
  if (storeId) headers.set(header.STORE_HEADER, header.signStoreHeader(storeId, storeFor));
  return new Request(`https://${host}/api/admin/all-orders`, { headers });
}
const sessionCookie = async (userId, storeId, impersonatorUserId = null) => `store_session=${await sessions.createSession({ kind: "store", userId, storeId, impersonatorUserId }, 3600)}`;
const statusOf = (value) => (value instanceof Response ? value.status : "access");

test("the store header is signed for one host: copied to another host, edited or unsigned, it is refused", () => {
  const value = header.signStoreHeader(storeA.store.id, "a.example.com");
  assert.equal(header.verifyStoreHeader(value, "a.example.com"), storeA.store.id);
  assert.equal(header.verifyStoreHeader(value, "A.Example.com:443"), storeA.store.id, "host normalised");
  assert.equal(header.verifyStoreHeader(value, "b.example.com"), null, "same value on another host");
  assert.equal(header.verifyStoreHeader(value.replace(storeA.store.id, storeB.store.id), "a.example.com"), null, "store swapped");
  assert.equal(header.verifyStoreHeader(storeA.store.id, "a.example.com"), null, "unsigned");
  assert.equal(header.verifyStoreHeader(`bm.${"x".repeat(43)}`, "a.example.com"), null, "forged bm");
});

test("host → store: BM_HOSTS is bm without any lookup, registered hosts resolve, anything else is unknown", async () => {
  redis.clearTouched();
  assert.deepEqual(await directory.resolveHost("BM.example.com"), { kind: "store", storeId: "bm" });
  assert.deepEqual(await directory.resolveHost("localhost:3211"), { kind: "store", storeId: "bm" });
  assert.equal(redis.touched.length, 0, "bm costs no Redis / DB lookup");
  assert.deepEqual(await directory.resolveHost("a.example.com"), { kind: "store", storeId: storeA.store.id });
  assert.deepEqual(await directory.resolveHost("nobody.example.com"), { kind: "unknown" });
  assert.deepEqual(await directory.resolveHost("localhost:3212"), { kind: "unknown" });
  assert.deepEqual(await directory.resolveHost("a.example.com", new URLSearchParams("store=store-b")), { kind: "store", storeId: storeA.store.id }, "?store= ignored outside next dev");
});

test("?store=<slug> works only under next dev; a preview deployment's own URL shows the preview store", async () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_URL: process.env.VERCEL_URL, PREVIEW_STORE_SLUG: process.env.PREVIEW_STORE_SLUG };
  try {
    process.env.NODE_ENV = "development";
    assert.deepEqual(await directory.resolveHost("localhost:4000", new URLSearchParams("store=store-b")), { kind: "store", storeId: storeB.store.id });
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_URL = "app-git-x.vercel.app";
    process.env.PREVIEW_STORE_SLUG = "store-b";
    assert.deepEqual(await directory.resolveHost("app-git-x.vercel.app"), { kind: "store", storeId: storeB.store.id });
    assert.deepEqual(await directory.resolveHost("localhost:4000", new URLSearchParams("store=store-a")), { kind: "unknown" }, "no ?store= on Vercel");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("unknown, unsigned or forged store → 404 before any login is looked at", async () => {
  assert.equal(statusOf(await users.requireAccess(request("a.example.com"), ["orders"])), 404);
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeB.store.id, storeFor: "b.example.com" }), ["orders"])), 404);
  const forged = new Request("https://a.example.com/x", { headers: { host: "a.example.com", [header.STORE_HEADER]: `bm.${"A".repeat(43)}` } });
  assert.equal(statusOf(await users.requireAccess(forged, ["orders"])), 404);
});

test("a session works only on its own store; the old bm cookies work only on bm", async () => {
  const ownerA = await sessionCookie(storeA.ownerUserId, storeA.store.id);
  const accessA = await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie: ownerA }), ["money"]);
  assert.equal(accessA.storeId, storeA.store.id);
  assert.equal(accessA.owner, true);
  assert.equal(statusOf(await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie: ownerA }), ["orders"])), 401, "store A's session on store B");
  // Even for someone who is a member of both stores, a session is bound to the store it was made for.
  const { user: both } = await service.createUser({ name: "In Both", email: "both@example.com", memberships: [{ storeId: storeA.store.id, role: "staff" }, { storeId: storeB.store.id, role: "staff" }] }, system);
  const bothOnA = await sessionCookie(both.id, storeA.store.id);
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie: bothOnA }), ["orders"])), "access");
  assert.equal(statusOf(await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie: bothOnA }), ["orders"])), 401, "member of both: A's session still not valid on B");
  const legacy = `${adminAuth.ADMIN_COOKIE}=${adminAuth.createAdminSessionToken()}`;
  const bm = await users.requireAccess(request("bm.example.com", { store: BM_STORE_ID, cookie: legacy }), ["orders"]);
  assert.equal(bm.storeId, "bm");
  assert.equal(bm.via, "legacy");
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie: legacy }), ["orders"])), 401, "bm's shared-password cookie copied to store A");
  assert.equal(await team.teamRole(request("a.example.com", { store: storeA.store.id, cookie: legacy })), null, "no team account outside bm");
});

test("roles: staff = orders + inventory only; admin = all but plan; removing the membership ends access at once", async () => {
  const { user } = await service.createUser({ name: "Staff A", email: "staff-a@example.com", memberships: [{ storeId: storeA.store.id, role: "staff" }] }, system);
  const cookie = await sessionCookie(user.id, storeA.store.id);
  const staff = await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["orders"]);
  assert.deepEqual([...staff.permissions].sort(), ["orders", "stock"]);
  assert.equal(staff.role, "staff");
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["money"])), 403);
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), "owner")), 403);
  await service.setMembership(user.id, storeA.store.id, "admin", system);
  const admin = await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["money"]);
  assert.deepEqual([...admin.permissions].sort(), ["marketing", "money", "orders", "products", "stock"]);
  await service.removeMembership(user.id, storeA.store.id, system);
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["orders"])), 401, "cache cleared on change");
});

test("disabling a user ends every session they have", async () => {
  const { user } = await service.createUser({ name: "Leaving", email: "leaving@example.com", memberships: [{ storeId: storeB.store.id, role: "staff" }] }, system);
  const token = await sessions.createSession({ kind: "store", userId: user.id, storeId: storeB.store.id, impersonatorUserId: null }, 3600);
  assert.ok(await sessions.readSession(token));
  await service.setUserStatus(user.id, "disabled", system);
  assert.equal(await sessions.readSession(token), null, "session deleted");
  assert.equal(statusOf(await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie: `store_session=${token}` }), ["orders"])), 401);
});

test("a suspended or expired store is refused on the server (403 STORE_INACTIVE); bm never is", async () => {
  const cookie = await sessionCookie(storeB.ownerUserId, storeB.store.id);
  await service.updateStore(storeB.store.id, { status: "suspended" }, system);
  const refused = await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie }), ["orders"]);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error.code, "STORE_INACTIVE");
  await service.updateStore(storeB.store.id, { status: "active", currentPeriodEnd: new Date(Date.now() - 1000) }, system);
  assert.equal(statusOf(await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie }), ["orders"])), 403, "paid period over = expired");
  await service.updateStore(storeB.store.id, { currentPeriodEnd: new Date(Date.now() + 86_400_000) }, system);
  assert.equal(statusOf(await users.requireAccess(request("b.example.com", { store: storeB.store.id, cookie }), ["orders"])), "access", "renewed by hand");
  assert.equal((await directory.getStoreState(BM_STORE_ID)).effectiveStatus, "active");
});

test("Blue Mood's own features (old users, team account) answer 404 on any other store", async () => {
  const cookie = await sessionCookie(storeA.ownerUserId, storeA.store.id);
  const response = await users.bmFeatureDenied(request("a.example.com", { store: storeA.store.id, cookie }), "owner");
  assert.equal(response.status, 404);
});

test("enter as owner: an owner session naming the super admin; it stops when they lose platform admin", async () => {
  const { user: admin } = await service.createUser({ name: "Super Admin", email: "super@example.com", isPlatformAdmin: true }, system);
  await service.createUser({ name: "Super Two", email: "super2@example.com", isPlatformAdmin: true }, system);
  const cookie = await sessionCookie(admin.id, storeA.store.id, admin.id);
  const access = await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["money"]);
  assert.equal(access.owner, true);
  assert.equal(access.impersonatedBy, admin.id);
  await service.setPlatformAdmin(admin.id, false, system);
  assert.equal(statusOf(await users.requireAccess(request("a.example.com", { store: storeA.store.id, cookie }), ["orders"])), 401);
});

test("a host removed from a store stops resolving at once on this instance", async () => {
  await service.addStoreHost(storeA.store.id, "a2.example.com", system);
  assert.deepEqual(await directory.resolveHost("a2.example.com"), { kind: "store", storeId: storeA.store.id });
  await service.removeStoreHost(storeA.store.id, "a2.example.com", system);
  assert.deepEqual(await directory.resolveHost("a2.example.com"), { kind: "unknown" });
});

test("Blue Mood has no plan limit; other stores do", async () => {
  await repos.plans.ensure({ id: "pro", name: "Pro", limits: { products: 1, staff: 0, orders_per_month: 1 } });
  await db.insert(schema.stores).values({ id: "bm", name: "Blue Mood", slug: "blue-mood", status: "active", planId: "pro" }).onConflictDoNothing();
  const { user } = await service.createUser({ name: "BM Staff", email: "bm-staff@example.com" }, system);
  await service.setMembership(user.id, "bm", "staff", system);
  const { store } = await service.createStore({ name: "Tiny", slug: "tiny", host: null, planId: "pro", trialDays: 1, owner: { userId: user.id } }, system);
  const { user: other } = await service.createUser({ name: "Other Staff", email: "other-staff@example.com" }, system);
  await assert.rejects(service.setMembership(other.id, store.id, "staff", system), (error) => error.code === "STAFF_LIMIT");
});
