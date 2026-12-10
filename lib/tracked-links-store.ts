// Server-only: the tracking links ("لينكات المتابعة") and the journeys of the visitors who came by them.
// Keys are listed in lib/analytics-store.ts (links, link:{code}, journey:{visitorId}).
import { JOURNEY_MAX_ENTRIES } from "./analytics-store.ts";
import { parseJourney, type JourneyEntry } from "./journey.ts";
import { redisPipeline } from "./redis.ts";
import { key, type StoreId } from "./store-keys.ts";
import { MAX_LINK_VISITORS, MAX_TRACKED_LINKS } from "./tracked-links.ts";

export type LinkVisitor = { id: string; lastAt: string; journey: JourneyEntry[] };
export type TrackedLink = { code: string; visitors: LinkVisitor[] };

/** Every link with its latest visitors (newest first) and each one's journey. */
export async function loadTrackedLinks(storeId: StoreId): Promise<TrackedLink[]> {
  const [members] = await redisPipeline([["SMEMBERS", key(storeId, "links")]], "read");
  const codes = (Array.isArray(members) ? members.map(String) : []).toSorted().slice(0, MAX_TRACKED_LINKS);
  if (codes.length === 0) return [];
  const lists = await redisPipeline(codes.map((code) => ["ZREVRANGE", key(storeId, `link:${code}`), 0, MAX_LINK_VISITORS - 1, "WITHSCORES"]), "read");
  const visitors = codes.map((code, index) => {
    const flat = Array.isArray(lists[index]) ? (lists[index] as unknown[]).map(String) : [];
    const rows: { visitorId: string; at: number }[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) rows.push({ visitorId: flat[i], at: Number(flat[i + 1]) });
    return { code, rows };
  });
  const all = visitors.flatMap((link) => link.rows.map((row) => row.visitorId));
  const journeys = all.length ? await redisPipeline(all.map((visitorId) => ["LRANGE", key(storeId, `journey:${visitorId}`), -JOURNEY_MAX_ENTRIES, -1]), "read") : [];
  let cursor = 0;
  return visitors.map(({ code, rows }) => ({
    code,
    visitors: rows.map((row) => ({
      // A short, stable label (the full anonymous ID never leaves the server).
      id: row.visitorId.replace(/-/g, "").slice(0, 6),
      lastAt: new Date(row.at).toISOString(),
      journey: parseJourney(journeys[cursor++]),
    })),
  }));
}

/** Adds a link before anyone opened it (so it shows in the list). False when there are too many links already. */
export async function addTrackedLink(storeId: StoreId, code: string) {
  const [count, exists] = await redisPipeline([["SCARD", key(storeId, "links")], ["SISMEMBER", key(storeId, "links"), code]], "read");
  if (Number(exists) === 1) return true;
  if (Number(count) >= MAX_TRACKED_LINKS) return false;
  await redisPipeline([["SADD", key(storeId, "links"), code]], "write");
  return true;
}

/** Removes a link and its visitor list (the visitors' own journeys stay, like any visitor's). */
export async function removeTrackedLink(storeId: StoreId, code: string) {
  await redisPipeline([["SREM", key(storeId, "links"), code], ["DEL", key(storeId, `link:${code}`)]], "write");
}
