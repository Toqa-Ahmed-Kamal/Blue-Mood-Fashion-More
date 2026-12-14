// Server-only storage of a store's own catalog and settings (stores other than Blue Mood). Same Upstash Redis,
// every key through key(storeId, …), so each store reads and writes only its own.
//
//   shop:settings        STR   JSON ShopSettings
//   shop:categories      STR   JSON ShopCategory[] (in order)
//   shop:products        HASH  productId → JSON ShopProduct
//   shop:stock           HASH  productId → pieces left (only products whose stock is counted)
//   shop:product-order   STR   JSON productId[]: the order the owner chose (newer products come first)
//   shop:stock:log       LIST  newest first, JSON StockMove (every change to a counted stock), last 1000 kept
//   shop:images          HASH  imageId → upload time (ms): the photos this store uploaded
//   productimg:{imageId} STR   JSON { type, data (base64) } — served by /api/product-images/{imageId}
//   (offers and reviews: lib/shop-marketing-store.ts; review photos count as used here)
import { redisPipeline, type RedisCommand } from "./redis.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";
import { marketingKey, parseMarketingJson } from "./shop-marketing-store.ts";
import { applyProductOrder, cleanOrder } from "./shop-product-order.ts";
import { STOCK_LOG_KEEP, cleanBy, parseStockMove, stockMoveJson, type StockMove, type StockReason } from "./shop-stock-log.ts";
import { MAX_STORE_IMAGES, PRODUCT_ID, parseCategories, parseShopProduct, parseShopSettings, sortProducts, usedImages, type ShopCategory, type ShopProduct, type ShopSettings } from "./shop.ts";

const SETTINGS = (storeId: StoreId) => key(storeId, "shop:settings");
const CATEGORIES = (storeId: StoreId) => key(storeId, "shop:categories");
const PRODUCTS = (storeId: StoreId) => key(storeId, "shop:products");
const IMAGES = (storeId: StoreId) => key(storeId, "shop:images");
const STOCK = (storeId: StoreId) => key(storeId, "shop:stock");
const STOCK_LOG = (storeId: StoreId) => key(storeId, "shop:stock:log");
const PRODUCT_ORDER = (storeId: StoreId) => key(storeId, "shop:product-order");
const IMAGE = (storeId: StoreId, imageId: string) => key(storeId, `productimg:${imageId}`);
/** An uploaded photo no product or logo uses is removed after this long (a form left without saving). */
const UNUSED_IMAGE_MS = 24 * 60 * 60 * 1000;

/** Blue Mood has its own catalog: these functions refuse it, so they can never write next to its keys. */
function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  return storeId;
}

const parseJson = (raw: unknown) => {
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/** HGETALL of shop:stock → productId → pieces. */
function parseStock(flat: unknown): Map<string, number> {
  const list = Array.isArray(flat) ? flat : [];
  const stock = new Map<string, number>();
  for (let index = 0; index + 1 < list.length; index += 2) {
    const value = Number(list[index + 1]);
    if (Number.isInteger(value)) stock.set(String(list[index]), Math.max(0, value));
  }
  return stock;
}

function parseProducts(flat: unknown, stock: Map<string, number> = new Map()): ShopProduct[] {
  const list = Array.isArray(flat) ? flat : [];
  const products: ShopProduct[] = [];
  for (let index = 1; index < list.length; index += 2) {
    const product = parseShopProduct(parseJson(list[index]));
    if (product) products.push({ ...product, stock: stock.get(product.id) ?? null });
  }
  return sortProducts(products);
}

export type Shop = { settings: ShopSettings; categories: ShopCategory[]; products: ShopProduct[] };

export async function loadShop(storeId: StoreId): Promise<Shop> {
  own(storeId);
  const [settings, categories, products, stock, order] = await redisPipeline([["GET", SETTINGS(storeId)], ["GET", CATEGORIES(storeId)], ["HGETALL", PRODUCTS(storeId)], ["HGETALL", STOCK(storeId)], ["GET", PRODUCT_ORDER(storeId)]], "read", 5000);
  return {
    settings: parseShopSettings(parseJson(settings) ?? {}),
    categories: parseCategories(parseJson(categories) ?? []),
    products: applyProductOrder(parseProducts(products, parseStock(stock)), cleanOrder(parseJson(order)) ?? []),
  };
}

/** The saved product order (IDs; [] = newest first). */
export async function loadProductOrder(storeId: StoreId): Promise<string[]> {
  own(storeId);
  const [order] = await redisPipeline([["GET", PRODUCT_ORDER(storeId)]], "write");
  return cleanOrder(parseJson(order)) ?? [];
}

export async function saveProductOrder(storeId: StoreId, ids: readonly string[]) {
  own(storeId);
  await redisPipeline([["SET", PRODUCT_ORDER(storeId), JSON.stringify(ids)]], "write");
}

export async function saveSettings(storeId: StoreId, settings: ShopSettings) {
  own(storeId);
  const [, stored] = await redisPipeline([["SET", SETTINGS(storeId), JSON.stringify(settings)], ["GET", SETTINGS(storeId)]], "write");
  await removeUnusedImages(storeId).catch(() => undefined);
  return typeof stored === "string" ? parseShopSettings(parseJson(stored)) : null;
}

export async function saveCategories(storeId: StoreId, categories: ShopCategory[]) {
  own(storeId);
  const [, stored] = await redisPipeline([["SET", CATEGORIES(storeId), JSON.stringify(categories)], ["GET", CATEGORIES(storeId)]], "write");
  return typeof stored === "string" ? parseCategories(parseJson(stored)) : null;
}

export async function loadProduct(storeId: StoreId, productId: string) {
  own(storeId);
  const [raw, stock] = await redisPipeline([["HGET", PRODUCTS(storeId), productId], ["HGET", STOCK(storeId), productId]], "write");
  const product = parseShopProduct(parseJson(raw));
  return product && { ...product, stock: stock === null || stock === undefined ? null : Math.max(0, Number(stock) || 0) };
}

export async function countProducts(storeId: StoreId) {
  own(storeId);
  const [count] = await redisPipeline([["HLEN", PRODUCTS(storeId)]], "write");
  return Number(count) || 0;
}

/**
 * Saves a product and reads it back; photos the product no longer uses are cleared afterwards.
 * The stock is written only when `setStock` (a new product, or the count was changed in the form), so a save
 * never undoes pieces that orders took in the meantime.
 */
export async function saveProduct(storeId: StoreId, product: ShopProduct, { setStock = false, before = null as number | null, by = "" } = {}) {
  own(storeId);
  const { stock, ...rest } = product;
  const commands: RedisCommand[] = [["HSET", PRODUCTS(storeId), product.id, JSON.stringify(rest)]];
  if (setStock) commands.push(stock === null ? ["HDEL", STOCK(storeId), product.id] : ["HSET", STOCK(storeId), product.id, stock]);
  // The count set by hand goes in the stock log (a product whose count is switched off is noted too).
  if (setStock && (stock ?? null) !== before) {
    const move: StockMove = { at: new Date().toISOString(), productId: product.id, change: (stock ?? 0) - (before ?? 0), after: stock, reason: before === null ? "start" : stock === null ? "untracked" : "count", ref: "", by: cleanBy(by) };
    commands.push(["LPUSH", STOCK_LOG(storeId), stockMoveJson(move)], ["LTRIM", STOCK_LOG(storeId), 0, STOCK_LOG_KEEP - 1]);
  }
  await redisPipeline(commands, "write", 8000);
  await removeUnusedImages(storeId).catch(() => undefined);
  return loadProduct(storeId, product.id);
}

/**
 * Takes the pieces of each line from counted stock, all or nothing. Returns { short } (the product that has too
 * few) or the counted products with the pieces left after, for the stock log: { '', id, left, id, left… }.
 */
const TAKE = `for i = 1, #ARGV, 2 do
  local left = redis.call('HGET', KEYS[1], ARGV[i])
  if left and tonumber(left) < tonumber(ARGV[i + 1]) then return { ARGV[i] } end
end
local moved = { '' }
for i = 1, #ARGV, 2 do
  if redis.call('HEXISTS', KEYS[1], ARGV[i]) == 1 then
    local after = redis.call('HINCRBY', KEYS[1], ARGV[i], -tonumber(ARGV[i + 1]))
    table.insert(moved, ARGV[i])
    table.insert(moved, after)
  end
end
return moved`;
/** Gives pieces back (only to products whose stock is still counted); returns the same list as TAKE. */
const GIVE = `local moved = { '' }
for i = 1, #ARGV, 2 do
  if redis.call('HEXISTS', KEYS[1], ARGV[i]) == 1 then
    local after = redis.call('HINCRBY', KEYS[1], ARGV[i], tonumber(ARGV[i + 1]))
    table.insert(moved, ARGV[i])
    table.insert(moved, after)
  end
end
return moved`;

export type StockLine = { productId: string; quantity: number };
/** Why stock moves, for the log: which order (number) and who, both optional. */
export type StockWhy = { reason: StockReason; ref?: string; by?: string };
const stockTotals = (lines: readonly StockLine[]) => {
  const totals = new Map<string, number>();
  for (const line of lines) if (line.quantity > 0 && PRODUCT_ID.test(line.productId)) totals.set(line.productId, (totals.get(line.productId) ?? 0) + Math.round(line.quantity));
  return totals;
};
const stockArgs = (totals: Map<string, number>) => [...totals].flatMap(([id, quantity]) => [id, String(quantity)]);

/** Writes what moved to the stock log. Never stops the order or the change: a failed log write is only noted. */
async function logMoves(storeId: StoreId, moved: unknown, totals: Map<string, number>, sign: 1 | -1, why: StockWhy) {
  const list = Array.isArray(moved) ? moved : [];
  const at = new Date().toISOString();
  const lines: string[] = [];
  for (let index = 1; index + 1 < list.length; index += 2) {
    const productId = String(list[index]);
    const quantity = totals.get(productId);
    if (quantity === undefined) continue;
    const move = parseStockMove({ at, productId, change: sign * quantity, after: Number(list[index + 1]), reason: why.reason, ref: why.ref ?? "", by: why.by ?? "" });
    if (move) lines.push(stockMoveJson(move));
  }
  if (lines.length === 0) return;
  try {
    await redisPipeline([["LPUSH", STOCK_LOG(storeId), ...lines.reverse()], ["LTRIM", STOCK_LOG(storeId), 0, STOCK_LOG_KEEP - 1]], "write");
  } catch {
    console.error("[shop] stock log not written");
  }
}

export async function takeStock(storeId: StoreId, lines: readonly StockLine[], why: StockWhy = { reason: "other" }): Promise<string | null> {
  own(storeId);
  const totals = stockTotals(lines);
  if (totals.size === 0) return null;
  const [result] = await redisPipeline([["EVAL", TAKE, 1, STOCK(storeId), ...stockArgs(totals)]], "write");
  const first = Array.isArray(result) ? result[0] : result;
  if (typeof first === "string" && first) return first;
  await logMoves(storeId, result, totals, -1, why);
  return null;
}

export async function giveStock(storeId: StoreId, lines: readonly StockLine[], why: StockWhy = { reason: "other" }) {
  own(storeId);
  const totals = stockTotals(lines);
  if (totals.size === 0) return;
  const [result] = await redisPipeline([["EVAL", GIVE, 1, STOCK(storeId), ...stockArgs(totals)]], "write");
  await logMoves(storeId, result, totals, 1, why);
}

/** The newest stock moves (at most `count`). */
export async function loadStockLog(storeId: StoreId, count = 300): Promise<StockMove[]> {
  own(storeId);
  const [raw] = await redisPipeline([["LRANGE", STOCK_LOG(storeId), 0, Math.max(0, Math.min(STOCK_LOG_KEEP, count) - 1)]], "read", 5000);
  return (Array.isArray(raw) ? raw : []).flatMap((line) => {
    const move = parseStockMove(parseJson(line));
    return move ? [move] : [];
  });
}

export async function deleteProduct(storeId: StoreId, productId: string) {
  own(storeId);
  const [removed] = await redisPipeline([["HDEL", PRODUCTS(storeId), productId], ["HDEL", STOCK(storeId), productId]], "write");
  await removeUnusedImages(storeId).catch(() => undefined);
  return Number(removed) === 1;
}

/** Which of these photo IDs this store uploaded (and still has). */
export async function knownImages(storeId: StoreId, imageIds: readonly string[]): Promise<Set<string>> {
  own(storeId);
  if (imageIds.length === 0) return new Set();
  const [times] = await redisPipeline([["HMGET", IMAGES(storeId), ...imageIds]], "write");
  const list = Array.isArray(times) ? times : [];
  return new Set(imageIds.filter((_, index) => list[index] !== null && list[index] !== undefined));
}

export type ImageSaveResult = { ok: true } | { ok: false; reason: "FULL" };

/** Stores an uploaded photo for this store (refused when the store already keeps MAX_STORE_IMAGES photos). */
export async function saveImage(storeId: StoreId, image: { id: string; type: string; data: string }, now = Date.now()): Promise<ImageSaveResult> {
  own(storeId);
  const [count] = await redisPipeline([["HLEN", IMAGES(storeId)]], "write");
  if ((Number(count) || 0) >= MAX_STORE_IMAGES) {
    await removeUnusedImages(storeId, now).catch(() => undefined);
    const [again] = await redisPipeline([["HLEN", IMAGES(storeId)]], "write");
    if ((Number(again) || 0) >= MAX_STORE_IMAGES) return { ok: false, reason: "FULL" };
  }
  await redisPipeline([["SET", IMAGE(storeId, image.id), JSON.stringify({ type: image.type, data: image.data })], ["HSET", IMAGES(storeId), image.id, String(now)]], "write", 8000);
  return { ok: true };
}

/**
 * Deletes photos that nothing uses: removed from a product, a replaced logo, or uploaded in a form that was never
 * saved (kept a day first, so a form still open keeps its photos).
 */
export async function removeUnusedImages(storeId: StoreId, now = Date.now()) {
  own(storeId);
  const [uploads, settings, products, marketing] = await redisPipeline(
    [["HGETALL", IMAGES(storeId)], ["GET", SETTINGS(storeId)], ["HGETALL", PRODUCTS(storeId)], ["GET", marketingKey(storeId)]],
    "write",
    5000,
  );
  const used = usedImages(parseProducts(products), parseShopSettings(parseJson(settings) ?? {}));
  // Review photos are in use too.
  for (const review of parseMarketingJson(marketing).reviews) used.add(review.imageId);
  const list = Array.isArray(uploads) ? uploads : [];
  const commands: RedisCommand[] = [];
  for (let index = 0; index + 1 < list.length; index += 2) {
    const id = String(list[index]);
    const at = Number(list[index + 1]) || 0;
    if (used.has(id)) continue;
    // A photo dropped from a product or the logo goes right away only when it is older than the grace period;
    // a fresh upload waits (the form that uploaded it may still be open).
    if (now - at < UNUSED_IMAGE_MS) continue;
    commands.push(["DEL", IMAGE(storeId, id)], ["HDEL", IMAGES(storeId), id]);
  }
  if (commands.length) await redisPipeline(commands, "write", 8000);
  return commands.length / 2;
}
