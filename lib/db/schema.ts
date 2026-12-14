// Platform tables (Postgres via Drizzle): stores, their hosts, users, memberships, plans, audit log, one-time tokens.
// Store operational data (orders, products, stock, money…) stays in Redis under key(storeId, name).
//
// Uniqueness lives in the database, not in the app: slug, host and e-mail are unique constraints, so two
// requests racing for the same value can never both succeed.
import { sql } from "drizzle-orm";
import { bigserial, boolean, check, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const STORE_STATUSES = ["trial", "active", "suspended", "expired"] as const;
export const USER_STATUSES = ["active", "disabled"] as const;
export const MEMBER_ROLES = ["owner", "admin", "staff"] as const;
export const TOKEN_PURPOSES = ["set_password", "reset_password"] as const;

export const storeStatus = pgEnum("store_status", STORE_STATUSES);
export const userStatus = pgEnum("user_status", USER_STATUSES);
export const memberRole = pgEnum("member_role", MEMBER_ROLES);
export const tokenPurpose = pgEnum("token_purpose", TOKEN_PURPOSES);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** price: the monthly price in EGP, shown to the super admin only (nothing collects it yet). */
export type PlanLimits = { products: number; staff: number; orders_per_month: number; price?: number };

export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  limits: jsonb("limits").$type<PlanLimits>().notNull(),
  createdAt: createdAt(),
});

export const stores = pgTable(
  "stores",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique("stores_slug_unique"),
    status: storeStatus("status").notNull().default("trial"),
    planId: text("plan_id").notNull().references(() => plans.id),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    currency: text("currency").notNull().default("EGP"),
    locale: text("locale").notNull().default("ar-EG"),
    /** Brand colour of the store's own pages (#rrggbb, lower-case). Null = the platform's neutral colour. */
    accentColor: text("accent_color"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("stores_id_format", sql`${table.id} ~ '^[a-z0-9]{2,32}$'`),
    check("stores_accent_color_format", sql`${table.accentColor} IS NULL OR ${table.accentColor} ~ '^#[0-9a-f]{6}$'`),
    check("stores_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

/** Every address a store answers on (xxx.vercel.app today; a custom domain later). One host → one store. */
export const storeHosts = pgTable(
  "store_hosts",
  {
    host: text("host").primaryKey(),
    storeId: text("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [index("store_hosts_store_idx").on(table.storeId), check("store_hosts_lower", sql`${table.host} = lower(${table.host})`)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().unique("users_email_unique"),
    passwordHash: text("password_hash"),
    status: userStatus("status").notNull().default("active"),
    isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
    createdAt: createdAt(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (table) => [check("users_email_lower", sql`${table.email} = lower(${table.email})`)],
);

export const memberships = pgTable(
  "memberships",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    storeId: text("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ name: "memberships_pkey", columns: [table.userId, table.storeId] }), index("memberships_store_idx").on(table.storeId)],
);

/** Who did what, on which store, when. No foreign keys: an entry outlives the user or store it mentions. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorUserId: uuid("actor_user_id"),
    action: text("action").notNull(),
    storeId: text("store_id"),
    targetUserId: uuid("target_user_id"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (table) => [index("audit_log_store_idx").on(table.storeId, table.createdAt), index("audit_log_created_idx").on(table.createdAt)],
);

/** Set / reset password links. Only a SHA-256 of the token is stored; each one works once and expires. */
export const passwordTokens = pgTable(
  "password_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    purpose: tokenPurpose("purpose").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [index("password_tokens_user_idx").on(table.userId)],
);

/** "Enter as owner": a one-minute, one-time token exchanged for a session on the store's own host. */
export const impersonationTokens = pgTable("impersonation_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  storeId: text("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** One row per database: which environment it belongs to, so a preview seed can never run on production data. */
export const platformMeta = pgTable("platform_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
