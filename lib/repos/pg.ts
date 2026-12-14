// Postgres (Drizzle) implementation of the platform repositories.
//
// Rules every method follows:
// - Input is parsed with Zod first (lib/platform/validation.ts); the database sees normalised values only.
// - Anything that writes more than one row runs in ONE transaction, audit entry included: all or nothing.
// - A check that depends on a read ("is this the last owner?") locks the row it depends on first
//   (SELECT … FOR UPDATE), so two concurrent requests cannot both pass it. This needs a real Postgres session:
//   on Neon use the WebSocket Pool driver (drizzle-orm/neon-serverless), never neon-http.
// - Uniqueness (slug, host, e-mail) is enforced by the database; a violation becomes SLUG_TAKEN / HOST_TAKEN / EMAIL_TAKEN.
import { createHash, randomBytes, randomInt } from "node:crypto";

import { and, count, desc, eq, exists, ilike, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { z } from "zod";

import * as schema from "../db/schema.ts";
import { PlatformError, uniqueViolation } from "../platform/errors.ts";
import {
  createStoreSchema,
  createUserSchema,
  emailSchema,
  firstIssueCode,
  hostSchema,
  personNameSchema,
  roleSchema,
  slugSchema,
  storeListFilterSchema,
  updateStoreSchema,
  userListFilterSchema,
  userStatusSchema,
} from "../platform/validation.ts";
import type { Actor, AuditEntry, MemberRole, Membership, Plan, PlatformUser, Repos, Store, TokenPurpose } from "./types.ts";

const { auditLog, impersonationTokens, memberships, passwordTokens, plans, storeHosts, stores, users } = schema;

export type PlatformSchema = typeof schema;
export type PlatformDb = PgDatabase<PgQueryResultHKT, PlatformSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const IMPERSONATION_TOKEN_TTL_MS = 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STORE_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Stores no plan limit applies to (Blue Mood, the platform's own store). */
export const PLAN_EXEMPT_STORE_IDS: readonly string[] = ["bm"];
export const isPlanExempt = (storeId: string) => PLAN_EXEMPT_STORE_IDS.includes(storeId);

/** 14 random lower-case letters / digits. Never "bm" (that one is 2 characters). */
export function newStoreId() {
  let id = "";
  for (let index = 0; index < 14; index += 1) id += STORE_ID_ALPHABET[randomInt(STORE_ID_ALPHABET.length)];
  return id;
}

const newRawToken = () => randomBytes(32).toString("base64url");
const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");
const likeTerm = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

function parse<S extends z.ZodType>(zodSchema: S, input: unknown): z.output<S> {
  const result = zodSchema.safeParse(input);
  if (!result.success) throw new PlatformError("INVALID_INPUT", firstIssueCode(result.error));
  return result.data;
}

/** Turns a database unique violation into its PlatformError. */
async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof PlatformError) throw error;
    const code = uniqueViolation(error);
    if (code) throw new PlatformError(code);
    throw error;
  }
}

export function createRepos(db: PlatformDb, options: { now?: () => Date } = {}): Repos {
  const now = options.now ?? (() => new Date());

  async function audit(q: PlatformDb, actor: Actor, action: string, storeId: string | null, targetUserId: string | null, details: Record<string, unknown> = {}) {
    await q.insert(auditLog).values({ actorUserId: actor.userId, action, storeId, targetUserId, details, createdAt: now() });
  }

  async function loadStores(q: PlatformDb, where: SQL | undefined): Promise<Store[]> {
    const rows = await q.select().from(stores).where(where).orderBy(desc(stores.createdAt), stores.id);
    if (rows.length === 0) return [];
    const hostRows = await q.select().from(storeHosts).where(inArray(storeHosts.storeId, rows.map((row) => row.id))).orderBy(storeHosts.createdAt, storeHosts.host);
    return rows.map((row) => ({ ...row, hosts: hostRows.filter((host) => host.storeId === row.id).map((host) => host.host) }));
  }
  const loadStore = async (q: PlatformDb, id: string) => (await loadStores(q, eq(stores.id, id)))[0] ?? null;

  async function loadUsers(q: PlatformDb, rows: (typeof users.$inferSelect)[]): Promise<PlatformUser[]> {
    if (rows.length === 0) return [];
    const memberRows = await q.select().from(memberships).where(inArray(memberships.userId, rows.map((row) => row.id))).orderBy(memberships.createdAt);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      status: row.status,
      isPlatformAdmin: row.isPlatformAdmin,
      hasPassword: row.passwordHash !== null,
      createdAt: row.createdAt,
      lastLoginAt: row.lastLoginAt,
      memberships: memberRows.filter((member) => member.userId === row.id).map((member) => ({ storeId: member.storeId, role: member.role })),
    }));
  }
  const loadUser = async (q: PlatformDb, id: string) => (await loadUsers(q, await q.select().from(users).where(eq(users.id, id))))[0] ?? null;

  async function insertPasswordToken(q: PlatformDb, userId: string, purpose: TokenPurpose, ttlMs: number) {
    const raw = newRawToken();
    await q.insert(passwordTokens).values({ tokenHash: hashToken(raw), userId, purpose, expiresAt: new Date(now().getTime() + ttlMs), createdAt: now() });
    return raw;
  }

  /** Adds / changes one membership inside a transaction. Locks the store row before any count. */
  async function setMembership(tx: PlatformDb, userId: string, storeId: string, role: MemberRole, actor: Actor): Promise<Membership> {
    const [store] = await tx.select({ id: stores.id, planId: stores.planId }).from(stores).where(eq(stores.id, storeId)).for("update");
    if (!store) throw new PlatformError("STORE_NOT_FOUND");
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!user) throw new PlatformError("USER_NOT_FOUND");
    const [existing] = await tx.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.storeId, storeId)));
    if (existing?.role === role) return existing;

    if (existing?.role === "owner") {
      const [{ owners }] = await tx.select({ owners: count() }).from(memberships).where(and(eq(memberships.storeId, storeId), eq(memberships.role, "owner")));
      if (owners <= 1) throw new PlatformError("LAST_OWNER");
    }
    // A new admin / staff seat (not an owner, not a role change between admin and staff) counts against the plan.
    // Blue Mood is the platform's own store: no plan limit applies to it.
    if (role !== "owner" && (!existing || existing.role === "owner") && !isPlanExempt(storeId)) {
      const [plan] = await tx.select({ limits: plans.limits }).from(plans).where(eq(plans.id, store.planId));
      const [{ seats }] = await tx.select({ seats: count() }).from(memberships).where(and(eq(memberships.storeId, storeId), inArray(memberships.role, ["admin", "staff"])));
      if (!plan || seats >= plan.limits.staff) throw new PlatformError("STAFF_LIMIT");
    }

    const [saved] = await tx
      .insert(memberships)
      .values({ userId, storeId, role, createdAt: now() })
      .onConflictDoUpdate({ target: [memberships.userId, memberships.storeId], set: { role } })
      .returning();
    await audit(tx, actor, "membership.set", storeId, userId, { role, previousRole: existing?.role ?? null });
    return saved;
  }

  /** Locks every active platform admin; refuses when `userId` is the only one left. */
  async function assertNotLastPlatformAdmin(tx: PlatformDb, userId: string) {
    const admins = await tx.select({ id: users.id }).from(users).where(and(eq(users.isPlatformAdmin, true), eq(users.status, "active"))).for("update");
    if (admins.some((admin) => admin.id === userId) && admins.length <= 1) throw new PlatformError("LAST_PLATFORM_ADMIN");
  }

  const storesRepo: Repos["stores"] = {
    async create(raw, actor) {
      const input = parse(createStoreSchema, raw);
      return guard(() =>
        db.transaction(async (tx) => {
          const [plan] = await tx.select({ id: plans.id }).from(plans).where(eq(plans.id, input.planId));
          if (!plan) throw new PlatformError("PLAN_NOT_FOUND");
          const id = newStoreId();
          const at = now();
          const trial = input.trialDays !== null;
          await tx.insert(stores).values({
            id,
            name: input.name,
            slug: input.slug,
            status: trial ? "trial" : "active",
            planId: input.planId,
            trialEndsAt: trial ? new Date(at.getTime() + input.trialDays! * DAY_MS) : null,
            currentPeriodEnd: trial ? null : input.currentPeriodEnd,
            currency: input.currency,
            locale: input.locale,
            accentColor: input.accentColor,
            createdAt: at,
            updatedAt: at,
          });
          if (input.host) await tx.insert(storeHosts).values({ host: input.host, storeId: id, createdAt: at });

          let ownerUserId: string;
          let passwordToken: string | null = null;
          if ("userId" in input.owner) {
            const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.owner.userId));
            if (!user) throw new PlatformError("USER_NOT_FOUND");
            ownerUserId = user.id;
          } else {
            const [user] = await tx.insert(users).values({ name: input.owner.name, email: input.owner.email, createdAt: at }).returning({ id: users.id });
            ownerUserId = user.id;
            passwordToken = await insertPasswordToken(tx, user.id, "set_password", PASSWORD_TOKEN_TTL_MS);
          }
          await tx.insert(memberships).values({ userId: ownerUserId, storeId: id, role: "owner", createdAt: at });
          await audit(tx, actor, "store.create", id, ownerUserId, { slug: input.slug, planId: input.planId, host: input.host, trial, ownerCreated: passwordToken !== null });
          return { store: (await loadStore(tx, id))!, ownerUserId, ownerCreated: passwordToken !== null, passwordToken };
        }),
      );
    },

    getById: (id) => loadStore(db, id),
    async getBySlug(slug) {
      const parsed = slugSchema.safeParse(slug);
      return parsed.success ? (await loadStores(db, eq(stores.slug, parsed.data)))[0] ?? null : null;
    },
    async getByHost(host) {
      const parsed = hostSchema.safeParse(host);
      if (!parsed.success) return null;
      const [row] = await db.select({ storeId: storeHosts.storeId }).from(storeHosts).where(eq(storeHosts.host, parsed.data));
      return row ? loadStore(db, row.storeId) : null;
    },
    async isSlugAvailable(slug) {
      const parsed = slugSchema.safeParse(slug);
      if (!parsed.success) return false;
      const [row] = await db.select({ id: stores.id }).from(stores).where(eq(stores.slug, parsed.data));
      return !row;
    },

    async list(raw) {
      const filter = parse(storeListFilterSchema, raw);
      const conditions: SQL[] = [];
      if (filter.search) conditions.push(or(ilike(stores.name, likeTerm(filter.search)), ilike(stores.slug, likeTerm(filter.search)))!);
      if (filter.status) conditions.push(eq(stores.status, filter.status));
      if (filter.planId) conditions.push(eq(stores.planId, filter.planId));
      const where = conditions.length ? and(...conditions) : undefined;
      const [{ total }] = await db.select({ total: count() }).from(stores).where(where);
      const ids = await db.select({ id: stores.id }).from(stores).where(where).orderBy(desc(stores.createdAt), stores.id).limit(filter.limit).offset(filter.offset);
      const items = ids.length ? await loadStores(db, inArray(stores.id, ids.map((row) => row.id))) : [];
      return { items, total };
    },

    async update(id, raw, actor) {
      const patch = parse(updateStoreSchema, raw);
      return guard(() =>
        db.transaction(async (tx) => {
          const [before] = await tx.select().from(stores).where(eq(stores.id, id)).for("update");
          if (!before) throw new PlatformError("STORE_NOT_FOUND");
          if (patch.planId && patch.planId !== before.planId) {
            const [plan] = await tx.select({ id: plans.id }).from(plans).where(eq(plans.id, patch.planId));
            if (!plan) throw new PlatformError("PLAN_NOT_FOUND");
          }
          const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<typeof stores.$inferInsert>;
          if (Object.keys(changes).length > 0) {
            await tx.update(stores).set({ ...changes, updatedAt: now() }).where(eq(stores.id, id));
            const previous = Object.fromEntries(Object.keys(changes).map((field) => [field, before[field as keyof typeof before] ?? null]));
            await audit(tx, actor, "store.update", id, null, { changes, previous });
          }
          return (await loadStore(tx, id))!;
        }),
      );
    },

    async addHost(storeId, rawHost, actor) {
      const host = parse(hostSchema, rawHost);
      return guard(() =>
        db.transaction(async (tx) => {
          const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).for("update");
          if (!store) throw new PlatformError("STORE_NOT_FOUND");
          await tx.insert(storeHosts).values({ host, storeId, createdAt: now() });
          await audit(tx, actor, "store.host_add", storeId, null, { host });
          return (await loadStore(tx, storeId))!;
        }),
      );
    },

    async removeHost(storeId, rawHost, actor) {
      const host = parse(hostSchema, rawHost);
      return db.transaction(async (tx) => {
        const removed = await tx.delete(storeHosts).where(and(eq(storeHosts.storeId, storeId), eq(storeHosts.host, host))).returning();
        if (removed.length === 0) throw new PlatformError("NOT_FOUND");
        await audit(tx, actor, "store.host_remove", storeId, null, { host });
        return (await loadStore(tx, storeId))!;
      });
    },
  };

  const usersRepo: Repos["users"] = {
    async create(raw, actor) {
      const input = parse(createUserSchema, raw);
      return guard(() =>
        db.transaction(async (tx) => {
          const [row] = await tx.insert(users).values({ name: input.name, email: input.email, isPlatformAdmin: input.isPlatformAdmin, createdAt: now() }).returning({ id: users.id });
          for (const member of input.memberships) await setMembership(tx, row.id, member.storeId, member.role, actor);
          const passwordToken = await insertPasswordToken(tx, row.id, "set_password", PASSWORD_TOKEN_TTL_MS);
          await audit(tx, actor, "user.create", null, row.id, { email: input.email, isPlatformAdmin: input.isPlatformAdmin, memberships: input.memberships });
          return { user: (await loadUser(tx, row.id))!, passwordToken };
        }),
      );
    },

    getById: (id) => loadUser(db, id),
    async getByEmail(email) {
      const parsed = emailSchema.safeParse(email);
      return parsed.success ? (await loadUsers(db, await db.select().from(users).where(eq(users.email, parsed.data))))[0] ?? null : null;
    },
    async getAuthByEmail(email) {
      const parsed = emailSchema.safeParse(email);
      if (!parsed.success) return null;
      const [row] = await db.select().from(users).where(eq(users.email, parsed.data));
      if (!row) return null;
      return { user: (await loadUsers(db, [row]))[0], passwordHash: row.passwordHash };
    },

    async list(raw) {
      const filter = parse(userListFilterSchema, raw);
      const conditions: SQL[] = [];
      if (filter.search) conditions.push(or(ilike(users.name, likeTerm(filter.search)), ilike(users.email, likeTerm(filter.search)))!);
      if (filter.status) conditions.push(eq(users.status, filter.status));
      if (filter.storeId || filter.role) {
        const memberConditions: SQL[] = [eq(memberships.userId, users.id)];
        if (filter.storeId) memberConditions.push(eq(memberships.storeId, filter.storeId));
        if (filter.role) memberConditions.push(eq(memberships.role, filter.role));
        conditions.push(exists(db.select({ one: memberships.userId }).from(memberships).where(and(...memberConditions))));
      }
      const where = conditions.length ? and(...conditions) : undefined;
      const [{ total }] = await db.select({ total: count() }).from(users).where(where);
      const rows = await db.select().from(users).where(where).orderBy(desc(users.createdAt), users.id).limit(filter.limit).offset(filter.offset);
      return { items: await loadUsers(db, rows), total };
    },

    async rename(id, rawName, actor) {
      const name = parse(personNameSchema, rawName);
      return db.transaction(async (tx) => {
        const updated = await tx.update(users).set({ name }).where(eq(users.id, id)).returning({ id: users.id });
        if (updated.length === 0) throw new PlatformError("USER_NOT_FOUND");
        await audit(tx, actor, "user.rename", null, id, { name });
        return (await loadUser(tx, id))!;
      });
    },

    async setStatus(id, rawStatus, actor) {
      const status = parse(userStatusSchema, rawStatus);
      return db.transaction(async (tx) => {
        if (status === "disabled") await assertNotLastPlatformAdmin(tx, id);
        const updated = await tx.update(users).set({ status }).where(eq(users.id, id)).returning({ id: users.id });
        if (updated.length === 0) throw new PlatformError("USER_NOT_FOUND");
        await audit(tx, actor, status === "disabled" ? "user.disable" : "user.enable", null, id);
        return (await loadUser(tx, id))!;
      });
    },

    async setPlatformAdmin(id, isPlatformAdmin, actor) {
      return db.transaction(async (tx) => {
        if (!isPlatformAdmin) await assertNotLastPlatformAdmin(tx, id);
        const updated = await tx.update(users).set({ isPlatformAdmin }).where(eq(users.id, id)).returning({ id: users.id });
        if (updated.length === 0) throw new PlatformError("USER_NOT_FOUND");
        await audit(tx, actor, isPlatformAdmin ? "user.platform_admin_grant" : "user.platform_admin_revoke", null, id);
        return (await loadUser(tx, id))!;
      });
    },

    async recordLogin(id) {
      await db.update(users).set({ lastLoginAt: now() }).where(eq(users.id, id));
    },
  };

  const membershipsRepo: Repos["memberships"] = {
    async listForStore(storeId) {
      return db
        .select({ userId: memberships.userId, storeId: memberships.storeId, role: memberships.role, createdAt: memberships.createdAt, name: users.name, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.storeId, storeId))
        .orderBy(memberships.createdAt);
    },
    listForUser: (userId) => db.select().from(memberships).where(eq(memberships.userId, userId)).orderBy(memberships.createdAt),
    async set(userId, storeId, rawRole, actor) {
      const role = parse(roleSchema, rawRole);
      return guard(() => db.transaction((tx) => setMembership(tx, userId, storeId, role, actor)));
    },
    async remove(userId, storeId, actor) {
      await db.transaction(async (tx) => {
        const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).for("update");
        if (!store) throw new PlatformError("STORE_NOT_FOUND");
        const [existing] = await tx.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.storeId, storeId)));
        if (!existing) throw new PlatformError("NOT_FOUND");
        if (existing.role === "owner") {
          const [{ owners }] = await tx.select({ owners: count() }).from(memberships).where(and(eq(memberships.storeId, storeId), eq(memberships.role, "owner")));
          if (owners <= 1) throw new PlatformError("LAST_OWNER");
        }
        await tx.delete(memberships).where(and(eq(memberships.userId, userId), eq(memberships.storeId, storeId)));
        await audit(tx, actor, "membership.remove", storeId, userId, { role: existing.role });
      });
    },
  };

  const plansRepo: Repos["plans"] = {
    list: () => db.select({ id: plans.id, name: plans.name, limits: plans.limits }).from(plans).orderBy(plans.id),
    async get(id) {
      const [row] = await db.select({ id: plans.id, name: plans.name, limits: plans.limits }).from(plans).where(eq(plans.id, id));
      return row ?? null;
    },
    async ensure(plan: Plan) {
      const inserted = await db.insert(plans).values({ ...plan, createdAt: now() }).onConflictDoNothing().returning({ id: plans.id });
      return inserted.length === 1;
    },
    async save(plan: Plan, actor: Actor) {
      return db.transaction(async (tx) => {
        const [saved] = await tx
          .insert(plans)
          .values({ ...plan, createdAt: now() })
          .onConflictDoUpdate({ target: plans.id, set: { name: plan.name, limits: plan.limits } })
          .returning({ id: plans.id, name: plans.name, limits: plans.limits });
        await audit(tx, actor, "plan.save", null, null, { planId: plan.id, name: plan.name, limits: plan.limits });
        return saved;
      });
    },
  };

  const auditRepo: Repos["audit"] = {
    record: (actor, action, storeId, targetUserId, details = {}) => audit(db, actor, action, storeId, targetUserId, details),
    async list(filter): Promise<AuditEntry[]> {
      const conditions: SQL[] = [];
      if (filter.storeId) conditions.push(eq(auditLog.storeId, filter.storeId));
      if (filter.beforeId) conditions.push(lt(auditLog.id, filter.beforeId));
      return db.select().from(auditLog).where(conditions.length ? and(...conditions) : undefined).orderBy(desc(auditLog.id)).limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
    },
  };

  const tokensRepo: Repos["tokens"] = {
    async createPasswordToken(userId, purpose, actor, ttlMs = PASSWORD_TOKEN_TTL_MS) {
      return db.transaction(async (tx) => {
        const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
        if (!user) throw new PlatformError("USER_NOT_FOUND");
        const raw = await insertPasswordToken(tx, userId, purpose, ttlMs);
        await audit(tx, actor, "user.password_link", null, userId, { purpose });
        return raw;
      });
    },

    async redeemPasswordToken(rawToken, passwordHash) {
      if (!TOKEN_PATTERN.test(rawToken) || !passwordHash) throw new PlatformError("TOKEN_INVALID");
      return db.transaction(async (tx) => {
        const [token] = await tx.select().from(passwordTokens).where(eq(passwordTokens.tokenHash, hashToken(rawToken))).for("update");
        if (!token || token.usedAt || token.expiresAt.getTime() <= now().getTime()) throw new PlatformError("TOKEN_INVALID");
        const [user] = await tx.select({ status: users.status }).from(users).where(eq(users.id, token.userId));
        if (!user || user.status !== "active") throw new PlatformError("TOKEN_INVALID");
        const at = now();
        // This link and every other open link of the same user stop working.
        await tx.update(passwordTokens).set({ usedAt: at }).where(and(eq(passwordTokens.userId, token.userId), isNull(passwordTokens.usedAt)));
        await tx.update(users).set({ passwordHash }).where(eq(users.id, token.userId));
        await audit(tx, { userId: token.userId }, "user.password_set", null, token.userId, { purpose: token.purpose });
        return { userId: token.userId };
      });
    },

    async createImpersonationToken(actorUserId, storeId, ttlMs = IMPERSONATION_TOKEN_TTL_MS) {
      return db.transaction(async (tx) => {
        const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId));
        if (!store) throw new PlatformError("STORE_NOT_FOUND");
        const raw = newRawToken();
        await tx.insert(impersonationTokens).values({ tokenHash: hashToken(raw), actorUserId, storeId, expiresAt: new Date(now().getTime() + ttlMs), createdAt: now() });
        await audit(tx, { userId: actorUserId }, "store.impersonation_link", storeId, null);
        return raw;
      });
    },

    async redeemImpersonationToken(rawToken) {
      if (!TOKEN_PATTERN.test(rawToken)) throw new PlatformError("TOKEN_INVALID");
      return db.transaction(async (tx) => {
        const [token] = await tx.select().from(impersonationTokens).where(eq(impersonationTokens.tokenHash, hashToken(rawToken))).for("update");
        if (!token || token.usedAt || token.expiresAt.getTime() <= now().getTime()) throw new PlatformError("TOKEN_INVALID");
        await tx.update(impersonationTokens).set({ usedAt: now() }).where(eq(impersonationTokens.tokenHash, token.tokenHash));
        await audit(tx, { userId: token.actorUserId }, "store.impersonation_start", token.storeId, null);
        return { actorUserId: token.actorUserId, storeId: token.storeId };
      });
    },
  };

  return { stores: storesRepo, users: usersRepo, memberships: membershipsRepo, plans: plansRepo, audit: auditRepo, tokens: tokensRepo };
}
