// Server-only: links the inventory to the store. A tracked product whose stock reaches 0 shows "نفدت الكمية"
// on the store by itself, and comes back when stock is added (arrival, count, cancelled order…).
//
// Key (prefix bm:{prod|preview|dev}:v1:)
//   catalog:soldout:auto   SET   product IDs out of stock by the inventory (rewritten on every sync)
// The admin's own "نفذ" switch (catalog:soldout) is separate and always wins.
import { revalidateTag } from "next/cache";

import { loadAllOrdersForSummary } from "./analytics-store.ts";
import { AUTO_SOLD_OUT, CUSTOM_PRODUCTS_TAG, PRODUCT_STATS, ensureCustomProducts } from "./custom-products-store.ts";
import { loadDirectSales } from "./finance-store.ts";
import { buildStock, outOfStockIds } from "./inventory.ts";
import { buildPiecesReport, productStats } from "./piece-analytics.ts";
import { loadSoldBefore, loadStockMoves } from "./inventory-store.ts";
import { loadOldOrders } from "./old-orders-store.ts";
import { isOrderVaultConfigured } from "./order-vault.ts";
import { redisPipeline } from "./redis.ts";
import { isBm, storeCacheTag, type StoreId } from "./store-keys.ts";
import { catalog } from "./site-data.ts";

export { outOfStockIds };

/** Stock of every store product, from orders, direct sales / personal takes and stock moves. */
export async function computeStock(storeId: StoreId) {
  await ensureCustomProducts(storeId);
  const vault = isOrderVaultConfigured();
  const [live, old, direct, moves, soldBefore] = await Promise.all([
    loadAllOrdersForSummary(storeId),
    vault ? loadOldOrders(storeId) : Promise.resolve({ orders: [], unreadable: 0 }),
    loadDirectSales(storeId),
    loadStockMoves(storeId),
    loadSoldBefore(storeId),
  ]);
  // The built-in catalog is Blue Mood's: another store never counts (or marks sold out) bm's products.
  const input = { productIds: isBm(storeId) ? catalog.map((product) => product.id) : [], moves, live: live.map((item) => item.order), old: old.orders, direct };
  const rows = buildStock(input);
  return { rows, moves, vault, input, soldBefore };
}

/** Rewrites the auto sold-out set when it changed, and refreshes the store pages. */
export async function writeAutoSoldOut(storeId: StoreId, ids: string[]) {
  const [current] = await redisPipeline([["SMEMBERS", AUTO_SOLD_OUT(storeId)]], "write");
  const before = (Array.isArray(current) ? current.map(String) : []).toSorted();
  if (before.length === ids.length && before.every((id, index) => id === ids[index])) return false;
  await redisPipeline([["DEL", AUTO_SOLD_OUT(storeId)], ...(ids.length ? [["SADD", AUTO_SOLD_OUT(storeId), ...ids]] : [])], "write");
  await ensureCustomProducts(storeId, true);
  revalidateTag(storeCacheTag(storeId, CUSTOM_PRODUCTS_TAG), { expire: 0 });
  return true;
}

type Stock = Awaited<ReturnType<typeof computeStock>>;

/** Store numbers: sold / left / best seller per product. Rewritten only when they changed; true = changed. */
function storeStats(stock: Stock) {
  const { rows, input } = stock;
  const report = buildPiecesReport({ live: input.live, old: input.old, direct: input.direct, moves: input.moves, stock: rows });
  return productStats(report, rows, stock.soldBefore);
}

async function writeProductStats(storeId: StoreId, stats: ReturnType<typeof storeStats>) {
  const next = JSON.stringify(stats);
  const [current] = await redisPipeline([["GET", PRODUCT_STATS(storeId)]], "write");
  if (current === next) return false;
  await redisPipeline([["SET", PRODUCT_STATS(storeId), next]], "write");
  revalidateTag(storeCacheTag(storeId, CUSTOM_PRODUCTS_TAG), { expire: 0 });
  return true;
}

/** Brings everything the store shows from the inventory up to date (sold out, sold / left counts). */
export async function writeStoreStock(storeId: StoreId, stock: Stock) {
  const stats = storeStats(stock);
  await writeAutoSoldOut(storeId, outOfStockIds(stock.rows));
  await writeProductStats(storeId, stats);
  return stats;
}

/**
 * Call after anything that changes stock (order status or pieces, stock moves, direct sales). Never throws:
 * the action the admin did already succeeded; the store catches up on the next sync.
 */
export async function syncStoreStock(storeId: StoreId) {
  try {
    await writeStoreStock(storeId, await computeStock(storeId));
  } catch (error) {
    console.error("[stock] store sync failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
  }
}
