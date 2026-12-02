// Platform repositories on a real Postgres engine (PGlite, in memory) with the real migrations, so unique
// constraints, foreign keys, CHECKs, transactions and row locks are the database's own — not a fake.
import assert from "node:assert/strict";
import test from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "../lib/db/schema.ts";
import { createRepos } from "../lib/repos/pg.ts";
import { PlatformError } from "../lib/platform/errors.ts";

const client = new PGlite();
const db = drizzle({ client, schema });
await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
let clock = new Date("2026-11-29T10:00:00Z");
const repos = createRepos(db, { now: () => clock });
const system = { userId: null };

await repos.plans.ensure({ id: "basic", name: "Basic", limits: { products: 50, staff: 2, orders_per_month: 500 } });
await repos.plans.ensure({ id: "pro", name: "Pro", limits: { products: 500, staff: 10, orders_per_month: 5000 } });

const rejects = (promise, code, detail) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof PlatformError, `expected PlatformError, got ${error}`);
    assert.equal(error.code, code);
    if (detail) assert.equal(error.detail, detail);
    return true;
  });

let counter = 0;
const unique = (name) => `${name}-${++counter}`;
const newStore = (overrides = {}) =>
  repos.stores.create({ name: "Test Store", slug: unique("shop"), host: `${unique("shop")}.vercel.app`, planId: "basic", trialDays: 14, owner: { name: "Owner One", email: `${unique("owner")}@example.com` }, ...overrides }, system);
const rowCount = async (table) => (await db.select().from(table)).length;

test("store create: store, host, new owner, owner membership, audit and a set-password link in one go", async () => {
  const { store, ownerUserId, ownerCreated, passwordToken } = await newStore({ name: "  Rose Shop ", slug: "Rose-Shop", host: "Rose-Shop.Vercel.App" });
  assert.equal(store.name, "Rose Shop");
  assert.equal(store.slug, "rose-shop", "slug is stored lower-case");
  assert.deepEqual(store.hosts, ["rose-shop.vercel.app"], "host is stored lower-case");
  assert.match(store.id, /^[a-z0-9]{14}$/);
  assert.equal(store.status, "trial");
  assert.equal(store.trialEndsAt.toISOString(), "2026-12-13T10:00:00.000Z");
  assert.ok(ownerCreated);
  assert.match(passwordToken, /^[A-Za-z0-9_-]{43}$/);
  const members = await repos.memberships.listForStore(store.id);
  assert.deepEqual(members.map((m) => [m.userId, m.role]), [[ownerUserId, "owner"]]);
  const [entry] = await repos.audit.list({ storeId: store.id });
  assert.equal(entry.action, "store.create");
  assert.equal((await repos.stores.getByHost("rose-shop.vercel.app")).id, store.id);
  assert.equal((await repos.stores.getBySlug("rose-shop")).id, store.id);
  const tokens = await db.select().from(schema.passwordTokens);
  assert.ok(tokens.every((row) => row.tokenHash !== passwordToken), "only the hash of a link is stored");
});

test("duplicate slug is refused by the database, and nothing of the failed store is left behind", async () => {
  const first = await newStore({ slug: "dupe-slug" });
  const before = await Promise.all([schema.stores, schema.users, schema.memberships, schema.storeHosts, schema.auditLog, schema.passwordTokens].map(rowCount));
  await rejects(newStore({ slug: "DUPE-slug" }), "SLUG_TAKEN");
  const after = await Promise.all([schema.stores, schema.users, schema.memberships, schema.storeHosts, schema.auditLog, schema.passwordTokens].map(rowCount));
  assert.deepEqual(after, before, "transaction rolled back: no store, owner, membership, host, audit or token");
  assert.equal(await repos.stores.isSlugAvailable("dupe-slug"), false);
  assert.ok(first.store.id);
});

test("two stores racing for the same slug: exactly one wins", async () => {
  const results = await Promise.allSettled([newStore({ slug: "race-slug" }), newStore({ slug: "race-slug" })]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "SLUG_TAKEN");
});

test("duplicate host and duplicate e-mail are refused (case-insensitive), with full rollback", async () => {
  const { store } = await newStore({ host: "taken-host.vercel.app", owner: { name: "Mona", email: "Mona@Example.com" } });
  await rejects(newStore({ host: "TAKEN-host.vercel.app" }), "HOST_TAKEN");
  await rejects(newStore({ owner: { name: "Other", email: "mona@example.COM" } }), "EMAIL_TAKEN");
  await rejects(repos.users.create({ name: "Mona Two", email: " MONA@example.com " }, system), "EMAIL_TAKEN");
  await rejects(repos.stores.addHost(store.id, "taken-host.vercel.app", system), "HOST_TAKEN");
  assert.equal((await repos.users.list({ search: "mona@example.com" })).total, 1);
});

test("reserved and malformed slugs / hosts / e-mails never reach the database", async () => {
  for (const slug of ["www", "admin", "api", "platform", "app", "ADMIN"]) await rejects(newStore({ slug }), "INVALID_INPUT", "SLUG_RESERVED");
  await rejects(newStore({ slug: "a b" }), "INVALID_INPUT", "SLUG_FORMAT");
  await rejects(newStore({ slug: "-x-" }), "INVALID_INPUT", "SLUG_FORMAT");
  await rejects(newStore({ host: "https://x.vercel.app" }), "INVALID_INPUT", "HOST_FORMAT");
  await rejects(newStore({ host: "x.vercel.app:3000" }), "INVALID_INPUT", "HOST_FORMAT");
  await rejects(newStore({ owner: { name: "X Y", email: "not-an-email" } }), "INVALID_INPUT", "EMAIL_FORMAT");
  await rejects(newStore({ planId: "nope" }), "PLAN_NOT_FOUND");
  await rejects(newStore({ extra: 1 }), "INVALID_INPUT");
});

test("the last owner of a store can be neither removed nor demoted", async () => {
  const { store, ownerUserId } = await newStore();
  await rejects(repos.memberships.remove(ownerUserId, store.id, system), "LAST_OWNER");
  await rejects(repos.memberships.set(ownerUserId, store.id, "admin", system), "LAST_OWNER");
  const { user: second } = await repos.users.create({ name: "Second Owner", email: `${unique("o2")}@example.com` }, system);
  await repos.memberships.set(second.id, store.id, "owner", system);
  await repos.memberships.remove(ownerUserId, store.id, system);
  await rejects(repos.memberships.remove(second.id, store.id, system), "LAST_OWNER");
  assert.deepEqual((await repos.memberships.listForStore(store.id)).map((m) => [m.userId, m.role]), [[second.id, "owner"]]);
});

test("two owners removed at the same time: the store row lock lets only one through", async () => {
  const { store, ownerUserId } = await newStore();
  const { user: second } = await repos.users.create({ name: "Second Owner", email: `${unique("o2")}@example.com` }, system);
  await repos.memberships.set(second.id, store.id, "owner", system);
  const results = await Promise.allSettled([repos.memberships.remove(ownerUserId, store.id, system), repos.memberships.remove(second.id, store.id, system)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "one removal passes");
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "LAST_OWNER");
  const owners = (await repos.memberships.listForStore(store.id)).filter((m) => m.role === "owner");
  assert.equal(owners.length, 1, "the store still has exactly one owner");
});

test("the plan's staff limit is checked when adding admin / staff; owners and role swaps do not use a seat", async () => {
  const { store } = await newStore({ planId: "basic" }); // staff: 2
  const people = [];
  for (let index = 0; index < 4; index += 1) people.push((await repos.users.create({ name: `Person ${index}`, email: `${unique("p")}@example.com` }, system)).user);
  await repos.memberships.set(people[0].id, store.id, "admin", system);
  await repos.memberships.set(people[1].id, store.id, "staff", system);
  await rejects(repos.memberships.set(people[2].id, store.id, "staff", system), "STAFF_LIMIT");
  await repos.memberships.set(people[0].id, store.id, "staff", system); // admin → staff: same seat
  await repos.memberships.set(people[3].id, store.id, "owner", system); // owners are not seats
  await rejects(repos.users.create({ name: "Too Many", email: `${unique("p")}@example.com`, memberships: [{ storeId: store.id, role: "admin" }] }, system), "STAFF_LIMIT");
  assert.equal((await repos.users.list({ search: "Too Many" })).total, 0, "the user was not created either (one transaction)");
  await repos.stores.update(store.id, { planId: "pro" }, system);
  await repos.memberships.set(people[2].id, store.id, "staff", system);
});

test("one person can own two stores; memberships of one store never show in another (isolation)", async () => {
  const a = await newStore();
  const b = await newStore({ owner: { userId: a.ownerUserId } });
  assert.equal(b.ownerCreated, false);
  assert.equal(b.passwordToken, null);
  const user = await repos.users.getById(a.ownerUserId);
  assert.deepEqual(user.memberships.map((m) => m.storeId).toSorted(), [a.store.id, b.store.id].toSorted());
  const { user: staff } = await repos.users.create({ name: "Only In A", email: `${unique("s")}@example.com`, memberships: [{ storeId: a.store.id, role: "staff" }] }, system);
  assert.ok((await repos.memberships.listForStore(a.store.id)).some((m) => m.userId === staff.id));
  assert.ok(!(await repos.memberships.listForStore(b.store.id)).some((m) => m.userId === staff.id));
  assert.deepEqual((await repos.users.list({ storeId: b.store.id })).items.map((u) => u.id), [a.ownerUserId]);
  assert.notEqual(a.store.id, b.store.id);
  assert.notDeepEqual(a.store.hosts, b.store.hosts);
});

test("the last active platform admin cannot be disabled or demoted, even by two requests at once", async () => {
  const { user: first } = await repos.users.create({ name: "Admin One", email: `${unique("pa")}@example.com`, isPlatformAdmin: true }, system);
  await rejects(repos.users.setStatus(first.id, "disabled", system), "LAST_PLATFORM_ADMIN");
  await rejects(repos.users.setPlatformAdmin(first.id, false, system), "LAST_PLATFORM_ADMIN");
  const { user: second } = await repos.users.create({ name: "Admin Two", email: `${unique("pa")}@example.com`, isPlatformAdmin: true }, system);
  const results = await Promise.allSettled([repos.users.setStatus(first.id, "disabled", system), repos.users.setStatus(second.id, "disabled", system)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "LAST_PLATFORM_ADMIN");
  const active = (await repos.users.list({ status: "active", limit: 100 })).items.filter((u) => u.isPlatformAdmin);
  assert.equal(active.length, 1);
});

test("password links: stored hashed, one use only, expire after 48 hours, refused for a disabled user", async () => {
  const { user, passwordToken } = await repos.users.create({ name: "Link User", email: `${unique("l")}@example.com` }, system);
  const reset = await repos.tokens.createPasswordToken(user.id, "reset_password", system);
  assert.deepEqual(await repos.tokens.redeemPasswordToken(passwordToken, "$2b$12$hash"), { userId: user.id });
  assert.equal((await repos.users.getAuthByEmail(user.email)).passwordHash, "$2b$12$hash");
  await rejects(repos.tokens.redeemPasswordToken(passwordToken, "$2b$12$other"), "TOKEN_INVALID");
  await rejects(repos.tokens.redeemPasswordToken(reset, "$2b$12$other"), "TOKEN_INVALID", undefined);
  const late = await repos.tokens.createPasswordToken(user.id, "reset_password", system);
  clock = new Date(clock.getTime() + 48 * 60 * 60 * 1000 + 1);
  await rejects(repos.tokens.redeemPasswordToken(late, "$2b$12$x"), "TOKEN_INVALID");
  const fresh = await repos.tokens.createPasswordToken(user.id, "reset_password", system);
  await repos.users.create({ name: "Keep Admin", email: `${unique("pa")}@example.com`, isPlatformAdmin: true }, system);
  await repos.users.setStatus(user.id, "disabled", system);
  await rejects(repos.tokens.redeemPasswordToken(fresh, "$2b$12$x"), "TOKEN_INVALID");
  await rejects(repos.tokens.redeemPasswordToken("short", "$2b$12$x"), "TOKEN_INVALID");
});

test("impersonation tokens: one minute, one use, audited", async () => {
  const { store } = await newStore();
  const { user: admin } = await repos.users.create({ name: "Platform Admin", email: `${unique("pa")}@example.com`, isPlatformAdmin: true }, system);
  const token = await repos.tokens.createImpersonationToken(admin.id, store.id);
  assert.deepEqual(await repos.tokens.redeemImpersonationToken(token), { actorUserId: admin.id, storeId: store.id });
  await rejects(repos.tokens.redeemImpersonationToken(token), "TOKEN_INVALID");
  const late = await repos.tokens.createImpersonationToken(admin.id, store.id);
  clock = new Date(clock.getTime() + 61 * 1000);
  await rejects(repos.tokens.redeemImpersonationToken(late), "TOKEN_INVALID");
  const actions = (await repos.audit.list({ storeId: store.id })).map((e) => e.action);
  assert.ok(actions.includes("store.impersonation_start") && actions.includes("store.impersonation_link"));
});

test("store update: plan, status and manual renewal are saved and audited with the previous values", async () => {
  const { store } = await newStore();
  const until = new Date("2027-01-31T00:00:00Z");
  const updated = await repos.stores.update(store.id, { status: "active", currentPeriodEnd: until, planId: "pro" }, { userId: null });
  assert.equal(updated.status, "active");
  assert.equal(updated.currentPeriodEnd.toISOString(), until.toISOString());
  const [entry] = await repos.audit.list({ storeId: store.id, limit: 1 });
  assert.equal(entry.action, "store.update");
  assert.equal(entry.details.previous.status, "trial");
  await rejects(repos.stores.update(store.id, { planId: "missing" }, system), "PLAN_NOT_FOUND");
  await rejects(repos.stores.update("nosuchstore00", { status: "active" }, system), "STORE_NOT_FOUND");
  await rejects(repos.stores.update(store.id, { status: "deleted" }, system), "INVALID_INPUT");
});

test("store list: search by name or slug, filter by status and plan, paginate", async () => {
  await newStore({ name: "Zeta Fashion", slug: "zeta-fashion" });
  const { store: suspended } = await newStore({ name: "Zeta Kids", slug: "zeta-kids", planId: "pro" });
  await repos.stores.update(suspended.id, { status: "suspended" }, system);
  assert.equal((await repos.stores.list({ search: "zeta" })).total, 2);
  assert.equal((await repos.stores.list({ search: "zeta-k" })).total, 1);
  assert.equal((await repos.stores.list({ search: "zeta", status: "suspended" })).items[0].id, suspended.id);
  assert.equal((await repos.stores.list({ search: "zeta", planId: "pro" })).total, 1);
  const page = await repos.stores.list({ search: "zeta", limit: 1, offset: 1 });
  assert.equal(page.items.length, 1);
  assert.equal(page.total, 2);
  assert.equal((await repos.stores.list({ search: "%" })).total, 0, "LIKE wildcards are matched literally");
});

test("the database itself refuses bad rows even if the app were bypassed", async () => {
  await assert.rejects(db.insert(schema.users).values({ name: "x", email: "UPPER@example.com" }));
  await assert.rejects(db.insert(schema.storeHosts).values({ host: "UPPER.vercel.app", storeId: "nosuchstore00" }));
  await assert.rejects(db.insert(schema.stores).values({ id: "BAD ID", name: "x", slug: "ok-slug", planId: "basic" }));
});
