// What the super admin screen (/platform) does, as plain functions: list stores, create a store, change its
// status / plan / dates / colour, add or remove an address. The API routes only check the platform admin and
// call these; tests call them directly on PGlite.
import { newShopCategoryId } from "../shop.ts";
import { saveCategories } from "../shop-store.ts";
import { findTemplate, templateCategories } from "../shop-templates.ts";
import { isBm, toStoreId } from "../store-keys.ts";
import type { Actor, Plan, Store } from "../repos/types.ts";
import { PlatformError } from "./errors.ts";
import { addStoreHost, createStore, platformRepos, removeStoreHost, updateStore } from "./service.ts";
import { effectiveStatus } from "./store-directory.ts";
import { loadStoreFeatures, sanitizeFeatures, saveStoreFeatures } from "./store-features.ts";
import { loadManyNumbers } from "./store-numbers.ts";
import { hostSchema } from "./validation.ts";

const DAY_MS = 86_400_000;

export type StoreRow = {
  id: string;
  name: string;
  slug: string;
  status: Store["status"];
  /** What the store may do right now: a trial or paid period that ended reads as expired. */
  effectiveStatus: Store["status"];
  planId: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  accentColor: string | null;
  hosts: string[];
  createdAt: string;
  owners: { name: string; email: string }[];
};

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; code: string; detail: string | null };

const fail = (status: number, code: string, detail: string | null = null): Result<never> => ({ ok: false, status, code, detail });

async function run<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof PlatformError) {
      const status = error.code === "STORE_NOT_FOUND" || error.code === "NOT_FOUND" ? 404 : error.code === "DATABASE_UNAVAILABLE" ? 502 : 400;
      return fail(status, error.code, error.detail);
    }
    console.error("[platform] admin action failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return fail(502, "DATABASE_UNAVAILABLE");
  }
}

async function toRow(store: Store): Promise<StoreRow> {
  const members = await platformRepos().memberships.listForStore(store.id);
  const trialEndsAt = store.trialEndsAt?.toISOString() ?? null;
  const currentPeriodEnd = store.currentPeriodEnd?.toISOString() ?? null;
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    status: store.status,
    effectiveStatus: effectiveStatus({ status: store.status, trialEndsAt, currentPeriodEnd }),
    planId: store.planId,
    trialEndsAt,
    currentPeriodEnd,
    accentColor: store.accentColor,
    hosts: store.hosts,
    createdAt: store.createdAt.toISOString(),
    owners: members.filter((member) => member.role === "owner").map((member) => ({ name: member.name, email: member.email })),
  };
}

/** Every store except Blue Mood itself (it is the platform's own store and is managed from its own dashboard). */
export function listStores(search?: string): Promise<Result<{ stores: StoreRow[]; total: number; plans: Plan[] }>> {
  return run(async () => {
    const repos = platformRepos();
    const page = await repos.stores.list({ search: search?.trim() || undefined, limit: 100 });
    const stores = page.items.filter((store) => store.id !== "bm");
    return { stores: await Promise.all(stores.map(toRow)), total: page.total - (page.items.length - stores.length), plans: await repos.plans.list() };
  });
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const optionalText = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);

/** A date picked in the screen (yyyy-mm-dd) → the end of that day in Cairo, so the store stays open all that day. */
export function endOfDay(value: unknown): Date | null | "invalid" {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "invalid";
  const date = new Date(`${value}T23:59:59+02:00`);
  return Number.isNaN(date.getTime()) ? "invalid" : date;
}

/**
 * New store from the screen. The address is required here (without one nobody can open the store). An owner
 * e-mail that already has an account is reused (one person can own several stores); a new one gets a one-time
 * set-password link on the store's own address, shown once.
 */
export function createStoreFromPanel(body: Record<string, unknown>, actor: Actor) {
  return run(async () => {
    const host = hostSchema.safeParse(text(body.host));
    if (!host.success) throw new PlatformError("INVALID_INPUT", "HOST_FORMAT");
    const trialDays = body.trialDays === null || body.trialDays === undefined || body.trialDays === "" ? null : Number(body.trialDays);
    if (trialDays !== null && !Number.isInteger(trialDays)) throw new PlatformError("INVALID_INPUT");
    const paidUntil = endOfDay(body.currentPeriodEnd);
    if (paidUntil === "invalid") throw new PlatformError("INVALID_INPUT");
    const template = body.template === undefined || body.template === "" ? findTemplate("empty") : findTemplate(body.template);
    if (!template) throw new PlatformError("INVALID_INPUT");
    const email = text(body.ownerEmail).trim().toLowerCase();
    const existing = email ? await platformRepos().users.getByEmail(email) : null;
    const result = await createStore(
      {
        name: text(body.name),
        slug: text(body.slug),
        host: host.data,
        planId: text(body.planId),
        trialDays,
        currentPeriodEnd: trialDays === null ? paidUntil : null,
        accentColor: optionalText(body.accentColor),
        owner: existing ? { userId: existing.id } : { name: text(body.ownerName), email },
      },
      actor,
    );
    // The template's product sections (the store exists already: a failure here only leaves them out).
    let sectionsAdded = 0;
    const storeId = toStoreId(result.store.id);
    if (template && template.sections.length && storeId) {
      try {
        sectionsAdded = (await saveCategories(storeId, templateCategories(template, newShopCategoryId)))?.length ?? 0;
      } catch {
        console.error("[platform] template sections not saved", { storeId: result.store.id });
      }
    }
    return {
      store: await toRow(result.store),
      sectionsAdded,
      ownerExisted: existing !== null,
      setPasswordUrl: result.passwordToken ? `https://${host.data}/admin/set-password?token=${encodeURIComponent(result.passwordToken)}` : null,
    };
  });
}

const UPDATE_FIELDS = new Set(["name", "planId", "status", "trialEndsAt", "currentPeriodEnd", "accentColor", "extendDays"]);

/**
 * Changes from the screen. `extendDays` renews by hand: it adds days to the trial (trial) or to the paid period
 * (any other status, which becomes active), counted from today when the period has already ended.
 */
export function updateStoreFromPanel(storeId: string, body: Record<string, unknown>, actor: Actor, now = Date.now()) {
  return run(async () => {
    if (Object.keys(body).some((key) => !UPDATE_FIELDS.has(key))) throw new PlatformError("INVALID_INPUT");
    const patch: Record<string, unknown> = {};
    if ("name" in body) patch.name = text(body.name);
    if ("planId" in body) patch.planId = text(body.planId);
    if ("status" in body) patch.status = text(body.status);
    if ("accentColor" in body) patch.accentColor = optionalText(body.accentColor);
    for (const field of ["trialEndsAt", "currentPeriodEnd"] as const) {
      if (!(field in body)) continue;
      const date = endOfDay(body[field]);
      if (date === "invalid") throw new PlatformError("INVALID_INPUT");
      patch[field] = date;
    }
    if ("extendDays" in body) {
      const days = Number(body.extendDays);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new PlatformError("INVALID_INPUT");
      const store = await platformRepos().stores.getById(storeId);
      if (!store) throw new PlatformError("STORE_NOT_FOUND");
      const isTrial = (patch.status ?? store.status) === "trial";
      const current = isTrial ? store.trialEndsAt : store.currentPeriodEnd;
      const from = current && current.getTime() > now ? current.getTime() : now;
      const until = new Date(from + days * DAY_MS);
      if (isTrial) patch.trialEndsAt = until;
      else {
        patch.currentPeriodEnd = until;
        patch.status = "active";
      }
    }
    return { store: await toRow(await updateStore(storeId, patch, actor)) };
  });
}

export function addHostFromPanel(storeId: string, body: Record<string, unknown>, actor: Actor) {
  return run(async () => ({ store: await toRow(await addStoreHost(storeId, text(body.host), actor)) }));
}

export function removeHostFromPanel(storeId: string, body: Record<string, unknown>, actor: Actor) {
  return run(async () => ({ store: await toRow(await removeStoreHost(storeId, text(body.host), actor)) }));
}

/** A store other than Blue Mood, by id from the URL (Blue Mood reads as not found here). */
async function panelStore(storeId: string) {
  const id = toStoreId(storeId);
  if (!id || isBm(id)) throw new PlatformError("STORE_NOT_FOUND");
  const store = await platformRepos().stores.getById(id);
  if (!store) throw new PlatformError("STORE_NOT_FOUND");
  return id;
}

/** Which features the store may use (everything is on until the super admin turns it off). */
export function storeFeaturesFromPanel(storeId: string) {
  return run(async () => ({ features: await loadStoreFeatures(await panelStore(storeId)) }));
}

/** Turns features on or off: { features: { shipping: false, … } }. */
export function updateStoreFeaturesFromPanel(storeId: string, body: Record<string, unknown>, actor: Actor) {
  return run(async () => {
    const id = await panelStore(storeId);
    const current = await loadStoreFeatures(id);
    const next = sanitizeFeatures(body.features, current);
    if ("error" in next) throw new PlatformError("INVALID_INPUT");
    const features = await saveStoreFeatures(id, next.features);
    await platformRepos().audit.record(actor, "store.features", id, null, { features }).catch(() => undefined);
    return { features };
  });
}

/** Every store's numbers for the list (orders and sales of the last 30 days, all orders, products). */
export function storeNumbersFromPanel() {
  return run(async () => {
    const page = await platformRepos().stores.list({ limit: 100 });
    const ids = page.items.map((store) => toStoreId(store.id)).filter((id): id is NonNullable<typeof id> => id !== null && !isBm(id));
    return { numbers: await loadManyNumbers(ids) };
  });
}
