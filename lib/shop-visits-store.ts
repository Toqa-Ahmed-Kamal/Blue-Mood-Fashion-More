// Server-only storage of a store's visits (stores other than Blue Mood), through key(storeId, …):
//
//   shop:visits:{day}      HASH  all | views | cart | s:<source> | p:<productId>          (TTL 400 days)
//   shop:visitors:{day}    HLL   anonymous browser IDs, for unique visitors               (TTL 400 days)
//   shop:seen:{sessionId}  STR   one visit per browsing session (and one cart open)       (TTL 24 h)
//   shop:rl:visit:{ip}     STR   page views per hashed IP per hour                         (TTL 1 h)
// The IP is never stored: only a keyed, daily-rotating hash names the rate-limit counter.
import { redisPipeline, type RedisCommand } from "./redis.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";
import { daysBetween, parseCounters, visitSource, type StoredDay, type VisitInput } from "./shop-visits.ts";

const DAY_TTL = 400 * 24 * 60 * 60;
const MAX_PER_HOUR = 300;

const VISITS = (storeId: StoreId, day: string) => key(storeId, `shop:visits:${day}`);
const VISITORS = (storeId: StoreId, day: string) => key(storeId, `shop:visitors:${day}`);
const SEEN = (storeId: StoreId, sessionId: string) => key(storeId, `shop:seen:${sessionId}`);
const LIMIT = (storeId: StoreId, ipHash: string) => key(storeId, `shop:rl:visit:${ipHash}`);

function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  return storeId;
}

export const cairoToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/** Counts one page view. Returns false when this IP sent too many this hour. */
export async function recordShopVisit(storeId: StoreId, visit: VisitInput, ipHash: string, now = new Date()): Promise<boolean> {
  own(storeId);
  const day = cairoToday(now);
  const first: RedisCommand[] = [
    ["INCR", LIMIT(storeId, ipHash)],
    ["EXPIRE", LIMIT(storeId, ipHash), 3600, "NX"],
    ["SET", SEEN(storeId, visit.sessionId), "1", "NX", "EX", 86400],
  ];
  if (visit.page === "checkout") first.push(["SET", SEEN(storeId, `${visit.sessionId}:cart`), "1", "NX", "EX", 86400]);
  const [count, , firstOfSession, firstCart] = await redisPipeline(first, "write");
  if ((Number(count) || 0) > MAX_PER_HOUR) return false;
  const visits = VISITS(storeId, day);
  const commands: RedisCommand[] = [["PFADD", VISITORS(storeId, day), visit.visitorId], ["EXPIRE", VISITORS(storeId, day), DAY_TTL]];
  if (firstOfSession === "OK") commands.push(["HINCRBY", visits, "all", 1], ["HINCRBY", visits, `s:${visitSource(visit.url, visit.referrer, now.toISOString())}`, 1]);
  if (visit.productId) commands.push(["HINCRBY", visits, "views", 1], ["HINCRBY", visits, `p:${visit.productId}`, 1]);
  if (visit.page === "checkout" && firstCart === "OK") commands.push(["HINCRBY", visits, "cart", 1]);
  commands.push(["EXPIRE", visits, DAY_TTL]);
  await redisPipeline(commands, "write");
  return true;
}

/** The stored days from `from` to `to` (YYYY-MM-DD, at most 366 days). */
export async function loadShopVisits(storeId: StoreId, from: string, to: string): Promise<StoredDay[]> {
  own(storeId);
  const days = daysBetween(from, to);
  if (days.length === 0) return [];
  const results = await redisPipeline(days.flatMap((day): RedisCommand[] => [["HGETALL", VISITS(storeId, day)], ["PFCOUNT", VISITORS(storeId, day)]]), "read", 8000);
  return days.map((day, index) => ({ day, counters: parseCounters(results[index * 2]), visitors: Number(results[index * 2 + 1]) || 0 }));
}
