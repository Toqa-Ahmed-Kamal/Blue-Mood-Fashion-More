// Platform seed: safe to run any number of times (each step skips what already exists, nothing is overwritten).
// Runs in ONE transaction; with dryRun the transaction is rolled back at the end, so a dry run shows exactly
// what a real run would do without writing anything.
//
// It never touches Redis: Blue Mood's data stays where it is; this only registers bm on the platform.
import { and, eq } from "drizzle-orm";

import * as schema from "../db/schema.ts";
import { hostSchema, emailSchema, passwordSchema, personNameSchema } from "./validation.ts";
import { hashPlatformPassword } from "./passwords.ts";
import { createRepos, type PlatformDb } from "../repos/pg.ts";

const { auditLog, memberships, plans, platformMeta, storeHosts, stores, users } = schema;

export type SeedEnvironment = "production" | "preview" | "development";

/**
 * Placeholder plans. The limits are NOT confirmed business numbers: change them here (or in the plans table)
 * once they are decided. Existing rows are never overwritten by the seed.
 */
export const DEFAULT_PLANS = [
  { id: "basic", name: "Basic", limits: { products: 100, staff: 2, orders_per_month: 1000 } },
  { id: "pro", name: "Pro", limits: { products: 1000, staff: 10, orders_per_month: 10000 } },
];

export type SeedOptions = {
  environment: SeedEnvironment;
  dryRun: boolean;
  /** Hosts that already serve Blue Mood (BM_HOSTS). Entries with a port (localhost:3211) are skipped here. */
  bmHosts: string[];
  platformAdmin: { email: string; password: string; name?: string } | null;
  bmOwner: { email: string; name: string } | null;
  /** Preview / development only: a demo store for trying the platform without real data. */
  demo: { host: string | null } | null;
};

export type SeedReport = { actions: string[]; bmOwnerPasswordToken: string | null; demoOwnerPasswordToken: string | null };

class DryRunRollback extends Error {
  constructor() {
    super("DRY_RUN_ROLLBACK");
  }
}

export async function seedPlatform(db: PlatformDb, options: SeedOptions): Promise<SeedReport> {
  if (options.demo && options.environment === "production") throw new Error("A demo store is never created on production.");
  const report: SeedReport = { actions: [], bmOwnerPasswordToken: null, demoOwnerPasswordToken: null };
  const log = (line: string) => report.actions.push(line);
  const system = { userId: null };

  try {
    await db.transaction(async (tx) => {
      // 1) Environment tag: a database seeded for one environment refuses a seed for another.
      const [tag] = await tx.select().from(platformMeta).where(eq(platformMeta.key, "environment"));
      if (tag && tag.value !== options.environment) throw new Error(`This database belongs to "${tag.value}", not "${options.environment}". Nothing was changed.`);
      if (!tag) {
        await tx.insert(platformMeta).values({ key: "environment", value: options.environment });
        log(`environment tag set: ${options.environment}`);
      }

      // 2) Plans (placeholders).
      for (const plan of DEFAULT_PLANS) {
        const inserted = await tx.insert(plans).values(plan).onConflictDoNothing().returning({ id: plans.id });
        log(inserted.length ? `plan created: ${plan.id}` : `plan exists: ${plan.id}`);
      }

      // 3) Blue Mood: fixed ID "bm" (its Redis keys need no prefix), active, on the larger plan.
      const [bm] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, "bm"));
      if (!bm) {
        await tx.insert(stores).values({ id: "bm", name: "Blue Mood", slug: "blue-mood", status: "active", planId: "pro" });
        await tx.insert(auditLog).values({ action: "seed.store_bm", storeId: "bm", details: {} });
        log("store created: bm (Blue Mood)");
      } else {
        log("store exists: bm");
      }
      for (const raw of options.bmHosts) {
        const parsed = hostSchema.safeParse(raw);
        if (!parsed.success) {
          log(`host skipped (not a public host name): ${raw}`);
          continue;
        }
        const [existing] = await tx.select().from(storeHosts).where(eq(storeHosts.host, parsed.data));
        if (existing && existing.storeId !== "bm") throw new Error(`Host ${parsed.data} already belongs to store ${existing.storeId}. Nothing was changed.`);
        if (!existing) {
          await tx.insert(storeHosts).values({ host: parsed.data, storeId: "bm" });
          log(`bm host added: ${parsed.data}`);
        } else {
          log(`bm host exists: ${parsed.data}`);
        }
      }

      const repos = createRepos(tx);

      // 4) First platform admin (from env, first run only: an existing account is never changed).
      if (options.platformAdmin) {
        const email = emailSchema.parse(options.platformAdmin.email);
        const [existing] = await tx.select({ id: users.id, isPlatformAdmin: users.isPlatformAdmin }).from(users).where(eq(users.email, email));
        if (existing) {
          log(existing.isPlatformAdmin ? "platform admin exists" : "user with the admin e-mail exists but is not a platform admin: left unchanged");
        } else {
          const password = passwordSchema.parse(options.platformAdmin.password);
          const passwordHash = await hashPlatformPassword(password);
          const [row] = await tx
            .insert(users)
            .values({ name: personNameSchema.parse(options.platformAdmin.name ?? "Platform Admin"), email, passwordHash, isPlatformAdmin: true })
            .returning({ id: users.id });
          await tx.insert(auditLog).values({ action: "seed.platform_admin", targetUserId: row.id, details: {} });
          log("platform admin created");
        }
      }

      // 5) Blue Mood's owner (no password: a one-time set-password link is produced instead).
      if (options.bmOwner) {
        const email = emailSchema.parse(options.bmOwner.email);
        let [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
        if (!owner) {
          [owner] = await tx.insert(users).values({ name: personNameSchema.parse(options.bmOwner.name), email }).returning({ id: users.id });
          report.bmOwnerPasswordToken = await repos.tokens.createPasswordToken(owner.id, "set_password", system);
          log("bm owner user created (set-password link issued)");
        } else {
          log("bm owner user exists");
        }
        const [member] = await tx.select().from(memberships).where(and(eq(memberships.userId, owner.id), eq(memberships.storeId, "bm")));
        if (!member) {
          await tx.insert(memberships).values({ userId: owner.id, storeId: "bm", role: "owner" });
          await tx.insert(auditLog).values({ action: "seed.bm_owner", storeId: "bm", targetUserId: owner.id, details: {} });
          log("bm owner membership created");
        } else if (member.role !== "owner") {
          log(`bm owner e-mail is a member with role ${member.role}: left unchanged`);
        } else {
          log("bm owner membership exists");
        }
      }

      // 6) Demo store (preview / development only).
      if (options.demo) {
        const [demo] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.slug, "demo"));
        if (demo) {
          log("demo store exists");
        } else {
          const created = await repos.stores.create(
            { name: "Demo Store", slug: "demo", host: options.demo.host, planId: "basic", trialDays: 30, owner: { name: "Demo Owner", email: "demo-owner@example.com" } },
            system,
          );
          report.demoOwnerPasswordToken = created.passwordToken;
          log(`demo store created: ${created.store.id}${options.demo.host ? ` on ${options.demo.host}` : ""}`);
        }
      }

      if (options.dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
    // Nothing was written: links printed by a dry run would not exist.
    report.bmOwnerPasswordToken = null;
    report.demoOwnerPasswordToken = null;
    log("DRY RUN: everything above was rolled back, nothing was written");
  }
  return report;
}
