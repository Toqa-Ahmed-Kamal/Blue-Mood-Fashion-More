// Server-only storage for admin-added products and their photos (same Upstash Redis, no TTL).
//
// Keys (prefix bm:{prod|preview|dev}:v1:)
//   catalog:custom         HASH  productId → JSON CatalogProduct
//   productimg:{imageId}   STR   JSON { type, data (base64) } — the product photo, served by /api/product-images
//   catalog:soldout        SET   product IDs marked "نفدت الكمية" (built-in or added)
//   catalog:prices         HASH  productId → selling price changed from the admin (built-in products)
//   catalog:wasprices      HASH  productId → price before the discount ("بدل كذا"), any product
//   catalog:soldout:auto   SET   product IDs whose inventory reached 0 (written by lib/stock-sync.ts)
//   catalog:edits          HASH  productId → JSON ProductEdit: a built-in product's name / description / size / hidden
//   catalog:order          HASH  category → JSON [productId…]: the order of the products in that store section
//   catalog:shipping       HASH  governorate → shipping price changed from the admin ("none" = confirmed with the customer)
import { parseShippingFees, shippingFeeWrites } from "./shipping-fees.ts";
import { setShippingFees, type ShippingFees } from "./shipping-rates.ts";
import { parseCustomProduct, parseProductEdit } from "./custom-products.ts";
import { parseProductOrder } from "./product-order.ts";
import { redisPipeline } from "./redis.ts";
import { isBm, key, storeCacheTag, type StoreId } from "./store-keys.ts";
import type { ProductStat } from "./piece-analytics.ts";
import { baseWasPriceOf, christmasLimitedFromCosts, findProduct, offerExcludedFromCosts, setChristmasLimited, offerLimitedFromCosts, setBigSize, setCustomProducts, setOfferExcluded, setOfferLimited, setPriceOverrides, setProductEdits, setProductOrder, setSoldOut, setWasPrices, type CatalogCategory, type CatalogProduct, type ProductEdit, type ProductOrder } from "./site-data.ts";
import { loadProductCosts } from "./finance-store.ts";
import { setBundles, type Bundle } from "./bundles.ts";
import { BUNDLES, loadBundles, parseBundles } from "./bundles-store.ts";

export const CUSTOM_PRODUCTS_TAG = "custom-products";
const PRODUCTS = (storeId: StoreId) => key(storeId, "catalog:custom");
const IMAGE = (storeId: StoreId, imageId: string) => key(storeId, `productimg:${imageId}`);
const SOLD_OUT = (storeId: StoreId) => key(storeId, "catalog:soldout");
const PRICES = (storeId: StoreId) => key(storeId, "catalog:prices");
const WAS_PRICES = (storeId: StoreId) => key(storeId, "catalog:wasprices");
export const AUTO_SOLD_OUT = (storeId: StoreId) => key(storeId, "catalog:soldout:auto");
/** SET product IDs shown in the store's "بيج سايز" section (picked from the admin). */
const BIG_SIZE = (storeId: StoreId) => key(storeId, "catalog:bigsize");
const EDITS = (storeId: StoreId) => key(storeId, "catalog:edits");
/** HASH category → JSON list of product IDs: the order of the products in each store section. */
const ORDER = (storeId: StoreId) => key(storeId, "catalog:order");
/** HASH governorate → shipping price set from the admin. */
const SHIPPING = (storeId: StoreId) => key(storeId, "catalog:shipping");
/** Factory prices (finance-store); read here only to find the offer's "one per offer" pajamas. */
const COSTS = (storeId: StoreId) => key(storeId, "finance:costs");

/** HGETALL of finance:costs → the entries, for the offer rules (only IDs leave this file, never prices). */
function parseCosts(flat: unknown) {
  const list = Array.isArray(flat) ? flat : [];
  const costs: { productId?: unknown; cost?: unknown }[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      costs.push(JSON.parse(String(list[index])));
    } catch {
      // Skip a corrupt entry.
    }
  }
  return costs;
}

/** HGETALL result → { productId: edit } (bad entries skipped). */
function parseEdits(flat: unknown): Record<string, ProductEdit> {
  const list = Array.isArray(flat) ? flat : [];
  const edits: Record<string, ProductEdit> = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    try {
      const edit = parseProductEdit(JSON.parse(String(list[index + 1])));
      if (edit) edits[String(list[index])] = edit;
    } catch {
      // Skip a corrupt entry.
    }
  }
  return edits;
}

export async function loadProductEdits(storeId: StoreId): Promise<Record<string, ProductEdit>> {
  const [flat] = await redisPipeline([["HGETALL", EDITS(storeId)]], "read", 5000);
  return parseEdits(flat);
}

/** Saves a built-in product's edit (an empty edit removes it = back to the code's version), then reads it back. */
export async function saveProductEdit(storeId: StoreId, productId: string, edit: ProductEdit) {
  const empty = Object.keys(edit).length === 0;
  const [, stored] = await redisPipeline([empty ? ["HDEL", EDITS(storeId), productId] : ["HSET", EDITS(storeId), productId, JSON.stringify(edit)], ["HGET", EDITS(storeId), productId]], "write");
  cached = null;
  if (empty) return stored === null || stored === undefined;
  return typeof stored === "string" && stored === JSON.stringify(edit);
}

export async function loadProductOrder(storeId: StoreId): Promise<ProductOrder> {
  const [flat] = await redisPipeline([["HGETALL", ORDER(storeId)]], "read", 5000);
  return parseProductOrder(flat);
}

/** Saves one section's order (an empty list removes it = back to the code's order), then reads it back. */
export async function saveProductOrder(storeId: StoreId, category: CatalogCategory, ids: readonly string[]) {
  const value = JSON.stringify(ids);
  const [, stored] = await redisPipeline([ids.length === 0 ? ["HDEL", ORDER(storeId), category] : ["HSET", ORDER(storeId), category, value], ["HGET", ORDER(storeId), category]], "write");
  cached = null;
  if (ids.length === 0) return stored === null || stored === undefined;
  return typeof stored === "string" && stored === value;
}

export async function loadShippingFees(storeId: StoreId): Promise<ShippingFees> {
  const [flat] = await redisPipeline([["HGETALL", SHIPPING(storeId)]], "read", 5000);
  return parseShippingFees(flat);
}

/** Saves the changed shipping prices (the others stay as they are) and returns all of them, read back. */
export async function saveShippingFees(storeId: StoreId, fees: ShippingFees): Promise<ShippingFees> {
  const { set, remove } = shippingFeeWrites(fees);
  const results = await redisPipeline([
    ...(set.length ? [["HSET", SHIPPING(storeId), ...set]] : []),
    ...(remove.length ? [["HDEL", SHIPPING(storeId), ...remove]] : []),
    ["HGETALL", SHIPPING(storeId)],
  ], "write");
  cached = null;
  return parseShippingFees(results.at(-1));
}

/** STR JSON { productId: { sold, left, best? } } shown on the store (written by lib/stock-sync.ts). */
export const PRODUCT_STATS = (storeId: StoreId) => key(storeId, "catalog:stats");

/** HGETALL result → { productId: price } (bad entries skipped). */
function parsePrices(flat: unknown): Record<string, number> {
  const list = Array.isArray(flat) ? flat : [];
  const prices: Record<string, number> = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const price = Number(list[index + 1]);
    if (Number.isFinite(price) && price > 0) prices[String(list[index])] = price;
  }
  return prices;
}

export async function loadPrices(storeId: StoreId): Promise<Record<string, number>> {
  const [flat] = await redisPipeline([["HGETALL", PRICES(storeId)]], "read", 5000);
  return parsePrices(flat);
}

/** Like parsePrices, but keeps 0 ("discount removed" for a product whose code has one). */
function parseWasPrices(flat: unknown): Record<string, number> {
  const list = Array.isArray(flat) ? flat : [];
  const prices: Record<string, number> = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const price = Number(list[index + 1]);
    if (Number.isFinite(price) && price >= 0) prices[String(list[index])] = price;
  }
  return prices;
}

export async function loadWasPrices(storeId: StoreId): Promise<Record<string, number>> {
  const [flat] = await redisPipeline([["HGETALL", WAS_PRICES(storeId)]], "read", 5000);
  return parseWasPrices(flat);
}

/**
 * Saves the price before the discount, then reads it back. null = no discount shown: the entry is removed,
 * or saved as 0 when the product's code has a discount of its own (so removing it sticks).
 */
export async function setProductWasPrice(storeId: StoreId, productId: string, price: number | null) {
  const product = findProduct(productId);
  const codeWas = product ? baseWasPriceOf(product) : undefined;
  const command = price !== null ? ["HSET", WAS_PRICES(storeId), productId, String(price)] : codeWas ? ["HSET", WAS_PRICES(storeId), productId, "0"] : ["HDEL", WAS_PRICES(storeId), productId];
  const [, stored] = await redisPipeline([command, ["HGET", WAS_PRICES(storeId), productId]], "write");
  cached = null;
  return stored === null || stored === undefined || Number(stored) === 0 ? null : Number(stored);
}

/** Saves a built-in product's new selling price (null = back to the original price), then reads it back. */
export async function setProductPrice(storeId: StoreId, productId: string, price: number | null) {
  const [, stored] = await redisPipeline([price === null ? ["HDEL", PRICES(storeId), productId] : ["HSET", PRICES(storeId), productId, String(price)], ["HGET", PRICES(storeId), productId]], "write");
  cached = null;
  return stored === null || stored === undefined ? null : Number(stored);
}
const CACHE_MS = 30_000;

function parseList(flat: unknown): CatalogProduct[] {
  const list = Array.isArray(flat) ? flat : [];
  const products: CatalogProduct[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      const product = parseCustomProduct(JSON.parse(String(list[index])));
      if (product) products.push(product);
    } catch {
      // Skip a corrupt entry.
    }
  }
  return products.toSorted((a, b) => a.id.localeCompare(b.id));
}

/** Fresh read (admin, writes). */
export async function loadCustomProducts(storeId: StoreId): Promise<CatalogProduct[]> {
  const [flat] = await redisPipeline([["HGETALL", PRODUCTS(storeId)]], "read", 5000);
  return parseList(flat);
}

export async function loadSoldOut(storeId: StoreId): Promise<string[]> {
  const [members] = await redisPipeline([["SMEMBERS", SOLD_OUT(storeId)]], "read", 5000);
  return Array.isArray(members) ? members.map(String).toSorted() : [];
}

export async function loadBigSize(storeId: StoreId): Promise<string[]> {
  const [members] = await redisPipeline([["SMEMBERS", BIG_SIZE(storeId)]], "read", 5000);
  return Array.isArray(members) ? members.map(String).toSorted() : [];
}

/** Adds / removes a product from the Big Size section, then reads the flag back. */
export async function setProductBigSize(storeId: StoreId, productId: string, bigSize: boolean) {
  const [, member] = await redisPipeline([[bigSize ? "SADD" : "SREM", BIG_SIZE(storeId), productId], ["SISMEMBER", BIG_SIZE(storeId), productId]], "write");
  cached = null;
  return Number(member) === 1;
}

export async function loadAutoSoldOut(storeId: StoreId): Promise<string[]> {
  const [members] = await redisPipeline([["SMEMBERS", AUTO_SOLD_OUT(storeId)]], "read", 5000);
  return Array.isArray(members) ? members.map(String).toSorted() : [];
}

/** Marks / unmarks a product as sold out, then reads the flag back. */
export async function setProductSoldOut(storeId: StoreId, productId: string, soldOut: boolean) {
  const [, member] = await redisPipeline([[soldOut ? "SADD" : "SREM", SOLD_OUT(storeId), productId], ["SISMEMBER", SOLD_OUT(storeId), productId]], "write");
  cached = null;
  return Number(member) === 1;
}

let cached: { at: number; products: CatalogProduct[] } | null = null;

/**
 * Makes sure this server instance's catalog includes the admin-added products (orders, tracking,
 * dashboards). Cached for 30 s per instance; a Redis problem keeps the last known list.
 */
export async function ensureCustomProducts(storeId: StoreId, force = false) {
  // The built-in catalog (lib/site-data.ts) and the in-memory overrides filled here belong to Blue Mood.
  // Another store must never fill or read them, so it gets an empty list (its own catalog comes later).
  if (!isBm(storeId)) return [];
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.products;
  try {
    const [products, soldOut, autoSoldOut, prices, wasPrices, bigSize, edits, costs, bundles, order, shippingFees] = await Promise.all([loadCustomProducts(storeId), loadSoldOut(storeId), loadAutoSoldOut(storeId), loadPrices(storeId), loadWasPrices(storeId), loadBigSize(storeId), loadProductEdits(storeId), loadProductCosts(storeId), loadBundles(storeId), loadProductOrder(storeId), loadShippingFees(storeId)]);
    cached = { at: Date.now(), products };
    setProductEdits(edits);
    setOfferLimited(offerLimitedFromCosts(Object.values(costs)));
    setChristmasLimited(christmasLimitedFromCosts(Object.values(costs)));
    setBundles(bundles);
    setCustomProducts(products);
    // After the added products are in the catalog, so an added pajama gets the pajama limit.
    setOfferExcluded(offerExcludedFromCosts(Object.values(costs)));
    setSoldOut(soldOut, autoSoldOut);
    setBigSize(bigSize);
    setPriceOverrides(prices);
    setWasPrices(wasPrices);
    setProductOrder(order);
    setShippingFees(shippingFees);
    return products;
  } catch {
    return cached?.products ?? [];
  }
}

/**
 * For store pages: read through Next's data cache (tag "custom-products", refreshed every minute and
 * immediately when the admin changes a product), so a page view costs no Redis command.
 */
function parseStats(raw: unknown): Record<string, ProductStat> {
  if (typeof raw !== "string") return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, ProductStat>) : {};
  } catch {
    return {};
  }
}

export async function loadCustomProductsForPage(storeId: StoreId): Promise<{ products: CatalogProduct[]; soldOut: string[]; prices: Record<string, number>; wasPrices: Record<string, number>; stats: Record<string, ProductStat>; bigSize: string[]; edits: Record<string, ProductEdit>; offerLimited: string[]; christmasLimited: string[]; offerExcluded: string[]; bundles: Bundle[]; order: ProductOrder; shippingFees: ShippingFees }> {
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = (process.env.KV_REST_API_READ_ONLY_TOKEN ?? process.env.KV_REST_API_TOKEN)?.trim();
  if (!url || !token) return { products: [], soldOut: [], prices: {}, wasPrices: {}, stats: {}, bigSize: [], edits: {}, offerLimited: [], christmasLimited: [], offerExcluded: [], bundles: [], order: {}, shippingFees: {} };
  const read = async (command: string) => {
    try {
      const response = await fetch(`${url}/${command}`, {
        headers: { Authorization: `Bearer ${token}` },
        next: { revalidate: 60, tags: [storeCacheTag(storeId, CUSTOM_PRODUCTS_TAG)] },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return null;
      return ((await response.json()) as { result?: unknown }).result ?? null;
    } catch {
      return null;
    }
  };
  const [products, soldOut, autoSoldOut, prices, wasPrices, stats, bigSize, edits, costs, bundles, order, shippingFees] = await Promise.all([
    read(`hgetall/${encodeURIComponent(PRODUCTS(storeId))}`),
    read(`smembers/${encodeURIComponent(SOLD_OUT(storeId))}`),
    read(`smembers/${encodeURIComponent(AUTO_SOLD_OUT(storeId))}`),
    read(`hgetall/${encodeURIComponent(PRICES(storeId))}`),
    read(`hgetall/${encodeURIComponent(WAS_PRICES(storeId))}`),
    read(`get/${encodeURIComponent(PRODUCT_STATS(storeId))}`),
    read(`smembers/${encodeURIComponent(BIG_SIZE(storeId))}`),
    read(`hgetall/${encodeURIComponent(EDITS(storeId))}`),
    read(`hgetall/${encodeURIComponent(COSTS(storeId))}`),
    read(`hgetall/${encodeURIComponent(BUNDLES(storeId))}`),
    read(`hgetall/${encodeURIComponent(ORDER(storeId))}`),
    read(`hgetall/${encodeURIComponent(SHIPPING(storeId))}`),
  ]);
  // The store does not need to know why a product is out: the admin's switch and the inventory both count.
  const out = [...new Set([...(Array.isArray(soldOut) ? soldOut : []), ...(Array.isArray(autoSoldOut) ? autoSoldOut : [])].map(String))];
  const list = parseList(products);
  const addedCategory = new Map(list.map((product) => [product.id, product.category]));
  const categoryOf = (id: string) => addedCategory.get(id) ?? findProduct(id)?.category;
  return { products: list, soldOut: out, prices: parsePrices(prices), wasPrices: parseWasPrices(wasPrices), stats: parseStats(stats), bigSize: Array.isArray(bigSize) ? bigSize.map(String) : [], edits: parseEdits(edits), offerLimited: offerLimitedFromCosts(parseCosts(costs)), christmasLimited: christmasLimitedFromCosts(parseCosts(costs)), offerExcluded: offerExcludedFromCosts(parseCosts(costs), categoryOf), bundles: parseBundles(bundles).filter((bundle) => bundle.status === "live"), order: parseProductOrder(order), shippingFees: parseShippingFees(shippingFees) };
}

/** Saves a product (and its photo when given), then reads it back before reporting success. */
export async function saveCustomProduct(storeId: StoreId, product: CatalogProduct, image?: { id: string; type: string; data: string }) {
  const commands: (string | number)[][] = [];
  if (image) commands.push(["SET", IMAGE(storeId, image.id), JSON.stringify({ type: image.type, data: image.data })]);
  commands.push(["HSET", PRODUCTS(storeId), product.id, JSON.stringify(product)], ["HGET", PRODUCTS(storeId), product.id]);
  const results = await redisPipeline(commands, "write", 8000);
  const stored = results.at(-1);
  cached = null;
  return typeof stored === "string" ? parseCustomProduct(JSON.parse(stored)) : null;
}

/** Deletes an admin-added product and its photo (only for products never approved, so never in an order). */
export async function deleteCustomProduct(storeId: StoreId, product: CatalogProduct) {
  const imageId = product.image.startsWith("/api/product-images/") ? product.image.slice("/api/product-images/".length) : "";
  const [removed] = await redisPipeline([["HDEL", PRODUCTS(storeId), product.id], ...(imageId ? [["DEL", IMAGE(storeId, imageId)]] : [])], "write");
  cached = null;
  return Number(removed) === 1;
}

export async function loadCustomProduct(storeId: StoreId, id: string) {
  const [raw] = await redisPipeline([["HGET", PRODUCTS(storeId), id]], "write");
  return typeof raw === "string" ? parseCustomProduct(JSON.parse(raw)) : null;
}

export async function loadProductImage(storeId: StoreId, imageId: string): Promise<{ type: string; data: Buffer } | null> {
  const [raw] = await redisPipeline([["GET", IMAGE(storeId, imageId)]], "read", 5000);
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw) as { type: string; data: string };
    return { type: value.type, data: Buffer.from(value.data, "base64") };
  } catch {
    return null;
  }
}
