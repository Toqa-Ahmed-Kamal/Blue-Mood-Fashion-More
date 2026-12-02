// Server-only storage for the inventory (same Upstash Redis, no TTL — kept until deleted).
//
// Keys (prefix bm:{prod|preview|dev}:v1:)
//   inventory:moves   HASH  moveId → JSON StockMove (counts, arrivals, adjustments). No customer data.
//   inventory:target  STR   JSON StockTarget ("عندي كذا قطعة" and when it was set)
import type { StockMove, StockTarget } from "./inventory.ts";
import { redisPipeline } from "./redis.ts";
import { key, type StoreId } from "./store-keys.ts";

const MOVES = (storeId: StoreId) => key(storeId, "inventory:moves");
const TARGET = (storeId: StoreId) => key(storeId, "inventory:target");
/** HASH productId → pieces sold before the system (typed in by the owner; shown to customers only). */
const SOLD_BEFORE = (storeId: StoreId) => key(storeId, "catalog:soldbefore");

export async function loadSoldBefore(storeId: StoreId): Promise<Record<string, number>> {
  const [flat] = await redisPipeline([["HGETALL", SOLD_BEFORE(storeId)]], "read", 5000);
  const list = Array.isArray(flat) ? flat : [];
  const result: Record<string, number> = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const count = Number(list[index + 1]);
    if (Number.isInteger(count) && count > 0) result[String(list[index])] = count;
  }
  return result;
}

/** Saves the number (0 / null = remove it), then reads it back. */
export async function saveSoldBefore(storeId: StoreId, productId: string, count: number | null) {
  const [, stored] = await redisPipeline([count ? ["HSET", SOLD_BEFORE(storeId), productId, String(count)] : ["HDEL", SOLD_BEFORE(storeId), productId], ["HGET", SOLD_BEFORE(storeId), productId]], "write");
  return stored === null || stored === undefined ? 0 : Number(stored);
}

export async function loadStockTarget(storeId: StoreId): Promise<StockTarget | null> {
  const [raw] = await redisPipeline([["GET", TARGET(storeId)]], "read", 5000);
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as StockTarget;
  } catch {
    return null;
  }
}

/** Saves the total (null = remove it), then reads it back. */
export async function saveStockTarget(storeId: StoreId, target: StockTarget | null) {
  const [, stored] = await redisPipeline([target ? ["SET", TARGET(storeId), JSON.stringify(target)] : ["DEL", TARGET(storeId)], ["GET", TARGET(storeId)]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as StockTarget) : null;
}

export async function loadStockMoves(storeId: StoreId): Promise<StockMove[]> {
  const [flat] = await redisPipeline([["HGETALL", MOVES(storeId)]], "read", 5000);
  const list = Array.isArray(flat) ? flat : [];
  const moves: StockMove[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      moves.push(JSON.parse(String(list[index])) as StockMove);
    } catch {
      // Skip a corrupt entry instead of failing the whole page.
    }
  }
  return moves.toSorted((a, b) => b.at.localeCompare(a.at));
}

/** Saves a move and reads it back before reporting success. */
export async function saveStockMove(storeId: StoreId, move: StockMove) {
  const [, stored] = await redisPipeline([["HSET", MOVES(storeId), move.id, JSON.stringify(move)], ["HGET", MOVES(storeId), move.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as StockMove) : null;
}

export async function deleteStockMove(storeId: StoreId, id: string) {
  const [removed] = await redisPipeline([["HDEL", MOVES(storeId), id]], "write");
  return Number(removed) === 1;
}
