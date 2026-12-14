// Host → store, and a store's current state, with as little database traffic as possible (Neon Free):
//
//   host → storeId    BM_HOSTS: answered from the environment (bm never costs a lookup)
//                     else: this instance's memory (60 s) → Redis platform:host:<host> (10 min) → Postgres
//   store state       Redis platform:store:<id> (10 min) → Postgres. Status, name, plan, colour.
//   membership role   Redis platform:member:<storeId>:<userId> (5 min) → Postgres
//   user state        Redis platform:user:<id> (5 min) → Postgres (active? platform admin?)
//
// Memory holds host → storeId only. State, roles and users live in Redis so a change made on one server
// instance is seen by all: every write through lib/platform/service.ts deletes the matching Redis entries.
import { isPlatformDbConfigured } from "../db/client.ts";
import type { PlanLimits } from "../db/schema.ts";
import { getRepos } from "../repos/index.ts";
import type { MemberRole, Repos, StoreStatus } from "../repos/types.ts";
import { redisPipeline } from "../redis.ts";
import { BM_STORE_ID, isBm, platformKey, toStoreId, type StoreId } from "../store-keys.ts";
import { normalizeHost, platformHosts } from "./config.ts";

const MEMORY_MS = 60_000;
const HOST_TTL = 600;
const MISSING_TTL = 60;
const STORE_TTL = 600;
const MEMBER_TTL = 300;
const USER_TTL = 300;
const NONE = "-";

let reposProvider: () => Repos = () => getRepos();
let dbConfigured: () => boolean = isPlatformDbConfigured;
/** Tests only: run the directory on another database. */
export function useDirectoryRepos(repos: Repos | null) {
  reposProvider = repos ? () => repos : () => getRepos();
  dbConfigured = repos ? () => true : isPlatformDbConfigured;
}

const memory = new Map<string, { storeId: StoreId | null; at: number }>();
export function clearMemoryCache() {
  memory.clear();
}

export type HostResolution =
  | { kind: "store"; storeId: StoreId }
  | { kind: "unknown" };

async function cachedLookup(cacheKey: string, ttl: number, load: () => Promise<string | null>): Promise<string | null> {
  const [cached] = await redisPipeline([["GET", cacheKey]], "read");
  if (typeof cached === "string") return cached === NONE ? null : cached;
  const value = await load();
  await redisPipeline([["SET", cacheKey, value ?? NONE, "EX", value ? ttl : MISSING_TTL]], "write").catch(() => undefined);
  return value;
}

/** Registered hosts never carry a port (xxx.vercel.app); a port only appears locally (demo.localhost:3211). */
async function storeIdForHost(hostWithPort: string): Promise<StoreId | null> {
  const host = hostWithPort.replace(/:\d+$/, "");
  const hit = memory.get(host);
  if (hit && Date.now() - hit.at < MEMORY_MS) return hit.storeId;
  if (!dbConfigured()) return null;
  const id = await cachedLookup(platformKey(`host:${host}`), HOST_TTL, async () => (await reposProvider().stores.getByHost(host))?.id ?? null);
  const storeId = toStoreId(id);
  memory.set(host, { storeId, at: Date.now() });
  return storeId;
}

async function storeIdForSlug(slug: string): Promise<StoreId | null> {
  if (!dbConfigured()) return null;
  return toStoreId((await reposProvider().stores.getBySlug(slug))?.id ?? null);
}

/**
 * Which store this request is for. BM_HOSTS first (explicit), then a preview deployment's own URL
 * (the demo store), then ?store=<slug> under `next dev`, then the stores' registered hosts.
 */
export async function resolveHost(rawHost: string, searchParams?: URLSearchParams): Promise<HostResolution> {
  const host = normalizeHost(rawHost);
  const config = platformHosts();
  if (config.bmHosts.has(host)) return { kind: "store", storeId: BM_STORE_ID };
  if (config.previewDeploymentHosts.has(host)) {
    const storeId = await storeIdForSlug(config.previewStoreSlug);
    return storeId ? { kind: "store", storeId } : { kind: "unknown" };
  }
  const slug = config.devStoreParam ? searchParams?.get("store") : null;
  if (slug) {
    const storeId = await storeIdForSlug(slug);
    return storeId ? { kind: "store", storeId } : { kind: "unknown" };
  }
  const storeId = await storeIdForHost(host);
  return storeId ? { kind: "store", storeId } : { kind: "unknown" };
}

export type StoreState = {
  id: StoreId;
  name: string;
  slug: string;
  status: StoreStatus;
  /** What the store may do right now: a trial or paid period that ended counts as expired. */
  effectiveStatus: StoreStatus;
  planId: string | null;
  accentColor: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
};

/** Blue Mood is the platform's own store: always active, no plan, no end date. */
const BM_STATE: StoreState = { id: BM_STORE_ID, name: "Blue Mood", slug: "blue-mood", status: "active", effectiveStatus: "active", planId: null, accentColor: null, trialEndsAt: null, currentPeriodEnd: null };

export function effectiveStatus(state: Pick<StoreState, "status" | "trialEndsAt" | "currentPeriodEnd">, now = Date.now()): StoreStatus {
  if (state.status === "suspended" || state.status === "expired") return state.status;
  if (state.status === "trial" && state.trialEndsAt && Date.parse(state.trialEndsAt) <= now) return "expired";
  if (state.status === "active" && state.currentPeriodEnd && Date.parse(state.currentPeriodEnd) <= now) return "expired";
  return state.status;
}

export const isStoreOpen = (state: StoreState) => state.effectiveStatus === "active" || state.effectiveStatus === "trial";

export async function getStoreState(storeId: StoreId): Promise<StoreState | null> {
  if (isBm(storeId)) return BM_STATE;
  if (!dbConfigured()) return null;
  const raw = await cachedLookup(platformKey(`store:${storeId}`), STORE_TTL, async () => {
    const store = await reposProvider().stores.getById(storeId);
    if (!store) return null;
    return JSON.stringify({
      id: store.id,
      name: store.name,
      slug: store.slug,
      status: store.status,
      planId: store.planId,
      accentColor: store.accentColor,
      trialEndsAt: store.trialEndsAt?.toISOString() ?? null,
      currentPeriodEnd: store.currentPeriodEnd?.toISOString() ?? null,
    });
  });
  if (!raw) return null;
  const state = JSON.parse(raw) as Omit<StoreState, "effectiveStatus">;
  return { ...state, id: storeId, effectiveStatus: effectiveStatus(state) };
}

export async function membershipRole(storeId: StoreId, userId: string): Promise<MemberRole | null> {
  if (!dbConfigured()) return null;
  const role = await cachedLookup(platformKey(`member:${storeId}:${userId}`), MEMBER_TTL, async () => {
    const memberships = await reposProvider().memberships.listForUser(userId);
    return memberships.find((member) => member.storeId === storeId)?.role ?? null;
  });
  return role === "owner" || role === "admin" || role === "staff" ? role : null;
}

export type UserState = { active: boolean; isPlatformAdmin: boolean; name: string };

export async function getUserState(userId: string): Promise<UserState | null> {
  if (!dbConfigured()) return null;
  const raw = await cachedLookup(platformKey(`user:${userId}`), USER_TTL, async () => {
    const user = await reposProvider().users.getById(userId);
    return user ? JSON.stringify({ active: user.status === "active", isPlatformAdmin: user.isPlatformAdmin, name: user.name }) : null;
  });
  return raw ? (JSON.parse(raw) as UserState) : null;
}

const PLAN_TTL = 600;

/** A plan's limits (cached 10 minutes; null when there is no such plan or no database). */
export async function getPlanLimits(planId: string): Promise<PlanLimits | null> {
  if (!dbConfigured()) return null;
  const raw = await cachedLookup(platformKey(`plan:${planId}`), PLAN_TTL, async () => {
    const plan = await reposProvider().plans.get(planId);
    return plan ? JSON.stringify(plan.limits) : null;
  });
  return raw ? (JSON.parse(raw) as PlanLimits) : null;
}

/** Called after every write that changes a store, a host, a membership, a user or a plan. */
export async function invalidate(entries: { storeId?: string; hosts?: string[]; member?: { storeId: string; userId: string }; userId?: string; planId?: string }) {
  const keys: string[] = [];
  if (entries.planId) keys.push(platformKey(`plan:${entries.planId}`));
  if (entries.storeId) keys.push(platformKey(`store:${entries.storeId}`));
  for (const host of entries.hosts ?? []) {
    keys.push(platformKey(`host:${normalizeHost(host)}`));
    memory.delete(normalizeHost(host));
  }
  if (entries.member) keys.push(platformKey(`member:${entries.member.storeId}:${entries.member.userId}`));
  if (entries.userId) keys.push(platformKey(`user:${entries.userId}`));
  if (keys.length) await redisPipeline([["DEL", ...keys]], "write");
}
