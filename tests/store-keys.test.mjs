// Proves the multi-store change kept Blue Mood's Redis keys exactly as they were, and that every other
// store's keys, cache tags and encryption keys are separate.
//
// tests/fixtures/bm-redis-keys.before-multistore.json was recorded from the code BEFORE the change (no storeId):
// every Redis command each store function sends, with every key it touches. Here the same calls run with
// storeId "bm" and must produce the identical commands and keys.
import "./support/next-cache-stub.mjs";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

process.env.KV_REST_API_URL = "https://fake.upstash.test";
process.env.KV_REST_API_TOKEN = "w";
process.env.KV_REST_API_READ_ONLY_TOKEN = "r";
process.env.ORDER_DATA_KEY = Buffer.alloc(32, 7).toString("base64url");
process.env.ADMIN_SESSION_SECRET = "x".repeat(40);
delete process.env.VERCEL_ENV;

let current = [];
const isKey = (value) => typeof value === "string" && value.startsWith("bm:");
function answer(command) {
  const [name, ...args] = command;
  switch (name) {
    case "GET": return String(args[0]).includes(":order:") ? JSON.stringify(ORDER) : null;
    case "SET": return "OK";
    case "MGET": return args.map(() => null);
    case "ZRANGE": return ["BM-1"];
    case "EXISTS": return String(args[0]).includes(":order:") ? 1 : 0;
    case "HGETALL": case "SMEMBERS": case "LRANGE": return [];
    case "HSETNX": case "HEXISTS": case "INCR": case "HSET": case "SADD": case "HDEL": case "SISMEMBER": return 1;
    default: return null;
  }
}
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.endsWith("/pipeline")) {
    const commands = JSON.parse(init.body);
    for (const command of commands) current.push([command[0], ...command.slice(1).filter(isKey)]);
    return new Response(JSON.stringify(commands.map((command) => ({ result: answer(command) }))), { status: 200 });
  }
  current.push(["REST", decodeURIComponent(text.replace("https://fake.upstash.test/", ""))]);
  return new Response(JSON.stringify({ result: null }), { status: 200 });
};

const ORDER = {
  orderId: "BM-1", createdAt: "2026-11-01T10:00:00.000Z", day: "2026-11-01", subtotal: 100, shippingCost: 50, total: 150,
  governorate: "cairo", offerName: "", products: [{ modelId: "p1", category: "c", quantity: 1 }], firstTouch: null, lastTouch: null,
  source: "direct", sourceType: "direct", campaign: "", adContent: "", landingPage: "", status: "confirmed", statusAt: null, confirmedValue: 100,
};
const lib = (name) => import(new URL(`../lib/${name}.ts`, import.meta.url).href);
const [analytics, bundles, couriers, products, finance, inventory, oldOrders, reviews, stock, team, users] = await Promise.all(
  ["analytics-store", "bundles-store", "couriers-store", "custom-products-store", "finance-store", "inventory-store", "old-orders-store", "reviews-store", "stock-sync", "team-auth", "admin-users"].map(lib),
);

const touch = { source: "", utmSource: "fb", utmMedium: "", utmCampaign: "camp", utmContent: "ad", fbclid: "", referrer: "", landingPage: "/" };
const oldOrder = { orderId: "OLD-1", createdAt: "2026-01-01T00:00:00.000Z", products: [], status: "delivered", archived: false };
const review = { id: "r1", imageId: "img1" };
const product = { id: "c1", image: "/api/product-images/img2" };
const CALLS = [
  ["analytics.recordVisit", () => analytics.recordVisit, [{ sessionId: "s1", visitorId: "v1", touch, ipHash: "ip", now: new Date("2026-11-01T10:00:00Z") }]],
  ["analytics.recordEvents", () => analytics.recordEvents, [{ sessionId: "s1", visitorId: "v1", ipHash: "ip", batchId: "b1", now: new Date("2026-11-01T10:00:00Z"), events: [{ type: "page", path: "/" }, { type: "view", productId: "p1" }, { type: "add", productId: "p1", quantity: 1 }, { type: "checkout" }] }]],
  ["analytics.saveOrder", () => analytics.saveOrder, [ORDER, { sealedDetails: "v1.x.y.z", visit: { sessionId: "s1", visitorId: "v1" } }]],
  ["analytics.loadOrdersDetails", () => analytics.loadOrdersDetails, [["BM-1", "BM-2"]]],
  ["analytics.loadOrderDetails", () => analytics.loadOrderDetails, ["BM-1"]],
  ["analytics.liveOrderStates", () => analytics.liveOrderStates, [["BM-1"]]],
  ["analytics.backfillOrderDetails", () => analytics.backfillOrderDetails, [[{ orderId: "BM-1", sealed: "v1.a.b.c" }]]],
  ["analytics.setOrderStatus", () => analytics.setOrderStatus, ["BM-1", "delivered", 100]],
  ["analytics.setOrderCancelReason", () => analytics.setOrderCancelReason, ["BM-1", null]],
  ["analytics.setOrderCourier", () => analytics.setOrderCourier, ["BM-1", "told", true]],
  ["analytics.setOrderDeposit", () => analytics.setOrderDeposit, ["BM-1", 50]],
  ["analytics.setOrderReturns", () => analytics.setOrderReturns, ["BM-1", []]],
  ["analytics.setOrderShipment", () => analytics.setOrderShipment, ["BM-1", null]],
  ["analytics.editSiteOrder", () => analytics.editSiteOrder, ["BM-1", {}]],
  ["analytics.loadReport", () => analytics.loadReport, [["2026-11-01", "2026-11-02"]]],
  ["analytics.loadAllOrdersForSummary", () => analytics.loadAllOrdersForSummary, []],
  ["analytics.isLoginLocked", () => analytics.isLoginLocked, ["ip"]],
  ["analytics.recordLoginFailure", () => analytics.recordLoginFailure, ["ip"]],
  ["analytics.clearLoginFailures", () => analytics.clearLoginFailures, ["ip"]],
  ["bundles.loadBundles", () => bundles.loadBundles, []],
  ["bundles.loadBundle", () => bundles.loadBundle, ["b1"]],
  ["bundles.saveBundle", () => bundles.saveBundle, [{ id: "b1" }]],
  ["bundles.deleteBundle", () => bundles.deleteBundle, ["b1"]],
  ["couriers.loadCourierCompanies", () => couriers.loadCourierCompanies, []],
  ["couriers.saveCourierCompany", () => couriers.saveCourierCompany, [{ id: "c1" }]],
  ["couriers.deleteCourierCompany", () => couriers.deleteCourierCompany, ["c1"]],
  ["products.loadProductEdits", () => products.loadProductEdits, []],
  ["products.saveProductEdit", () => products.saveProductEdit, ["p1", { name: "x" }]],
  ["products.loadPrices", () => products.loadPrices, []],
  ["products.loadWasPrices", () => products.loadWasPrices, []],
  ["products.setProductWasPrice", () => products.setProductWasPrice, ["p1", 300]],
  ["products.setProductPrice", () => products.setProductPrice, ["p1", 250]],
  ["products.loadCustomProducts", () => products.loadCustomProducts, []],
  ["products.loadSoldOut", () => products.loadSoldOut, []],
  ["products.loadBigSize", () => products.loadBigSize, []],
  ["products.setProductBigSize", () => products.setProductBigSize, ["p1", true]],
  ["products.loadAutoSoldOut", () => products.loadAutoSoldOut, []],
  ["products.setProductSoldOut", () => products.setProductSoldOut, ["p1", true]],
  ["products.ensureCustomProducts", () => products.ensureCustomProducts, [true]],
  ["products.loadCustomProductsForPage", () => products.loadCustomProductsForPage, []],
  ["products.saveCustomProduct", () => products.saveCustomProduct, [product, { id: "img2", type: "image/webp", data: "AA" }]],
  ["products.deleteCustomProduct", () => products.deleteCustomProduct, [product]],
  ["products.loadCustomProduct", () => products.loadCustomProduct, ["c1"]],
  ["products.loadProductImage", () => products.loadProductImage, ["img2"]],
  ["finance.loadFactories", () => finance.loadFactories, []],
  ["finance.addFactory", () => finance.addFactory, ["f"]],
  ["finance.loadProductCosts", () => finance.loadProductCosts, []],
  ["finance.productCostsFor", () => finance.productCostsFor, [["p1"]]],
  ["finance.saveProductCost", () => finance.saveProductCost, [{ productId: "p1" }]],
  ["finance.loadExpenses", () => finance.loadExpenses, []],
  ["finance.loadExpense", () => finance.loadExpense, ["e1"]],
  ["finance.saveExpense", () => finance.saveExpense, [{ id: "e1" }]],
  ["finance.deleteExpense", () => finance.deleteExpense, ["e1"]],
  ["finance.loadDirectSales", () => finance.loadDirectSales, []],
  ["finance.loadDirectSale", () => finance.loadDirectSale, ["d1"]],
  ["finance.saveDirectSale", () => finance.saveDirectSale, [{ id: "d1" }]],
  ["finance.deleteDirectSale", () => finance.deleteDirectSale, ["d1"]],
  ["inventory.loadSoldBefore", () => inventory.loadSoldBefore, []],
  ["inventory.saveSoldBefore", () => inventory.saveSoldBefore, ["p1", 3]],
  ["inventory.loadStockTarget", () => inventory.loadStockTarget, []],
  ["inventory.saveStockTarget", () => inventory.saveStockTarget, [{ count: 1 }]],
  ["inventory.loadStockMoves", () => inventory.loadStockMoves, []],
  ["inventory.saveStockMove", () => inventory.saveStockMove, [{ id: "m1" }]],
  ["inventory.deleteStockMove", () => inventory.deleteStockMove, ["m1"]],
  ["oldOrders.loadOldOrders", () => oldOrders.loadOldOrders, []],
  ["oldOrders.loadOldOrder", () => oldOrders.loadOldOrder, ["OLD-1"]],
  ["oldOrders.importOldOrders", () => oldOrders.importOldOrders, [[oldOrder]]],
  ["oldOrders.updateOldOrder", () => oldOrders.updateOldOrder, [oldOrder]],
  ["oldOrders.deleteOldOrder", () => oldOrders.deleteOldOrder, ["OLD-1"]],
  ["reviews.loadReviews", () => reviews.loadReviews, []],
  ["reviews.loadReview", () => reviews.loadReview, ["r1"]],
  ["reviews.saveReview", () => reviews.saveReview, [review, { type: "image/webp", data: "AA" }]],
  ["reviews.saveReviews", () => reviews.saveReviews, [[review]]],
  ["reviews.deleteReview", () => reviews.deleteReview, [review]],
  ["reviews.loadReviewsForPage", () => reviews.loadReviewsForPage, []],
  ["stock.computeStock", () => stock.computeStock, []],
  ["stock.writeAutoSoldOut", () => stock.writeAutoSoldOut, [["p1"]]],
  ["team.loadTeamPasswordHash", () => team.loadTeamPasswordHash, []],
  ["team.setTeamPassword", () => team.setTeamPassword, ["password123"]],
  ["users.loadUsers", () => users.loadUsers, []],
  ["users.loadUser", () => users.loadUser, ["0123456789abcdef"]],
  ["users.saveUser", () => users.saveUser, [{ id: "0123456789abcdef" }]],
  ["users.deleteUser", () => users.deleteUser, ["0123456789abcdef"]],
];

const { BM_STORE_ID, key, platformKey, storeCacheTag, bmOnly, toStoreId } = await lib("store-keys");
const vault = await lib("order-vault");

async function capture(storeId) {
  const result = {};
  for (const [label, get, args] of CALLS) {
    current = [];
    try {
      await get()(storeId, ...args);
    } catch (error) {
      current.push(["THREW", error instanceof Error ? error.name : "?"]);
    }
    result[label] = current;
  }
  return result;
}

test("Blue Mood: every store function sends exactly the commands and keys it sent before the change", async () => {
  const before = JSON.parse(readFileSync(new URL("./fixtures/bm-redis-keys.before-multistore.json", import.meta.url), "utf8"));
  const after = await capture(BM_STORE_ID);
  assert.deepEqual(Object.keys(after), Object.keys(before), "same functions covered");
  for (const name of Object.keys(before)) assert.deepEqual(after[name], before[name], name);
  const keys = new Set(Object.values(after).flat().flatMap((command) => command.slice(1)));
  assert.ok(keys.size > 40, `many distinct keys covered (${keys.size})`);
  assert.ok([...keys].every((value) => !value.includes(":s:") && !value.includes(":platform:")), "no bm key looks like another store's or the platform's");
});

test("another store: the same calls touch only its own s:<id>: keys, never a bm key", async () => {
  const leaked = await capture(toStoreId("teststore00001"));
  const values = Object.values(leaked).flat().filter((command) => command[0] !== "THREW").flatMap((command) => command.slice(1));
  assert.ok(values.length > 100, `calls were made (${values.length})`);
  for (const value of values) assert.ok(value.includes("s:teststore00001:"), `not scoped to the store: ${value}`);
});

test("key(): bm unchanged, other stores prefixed, bad IDs and reserved names refused", () => {
  assert.equal(key(BM_STORE_ID, "orders"), "bm:dev:v1:orders");
  assert.equal(key(toStoreId("abc123"), "orders"), "bm:dev:v1:s:abc123:orders");
  assert.equal(platformKey("host:x.vercel.app"), "bm:dev:v1:platform:host:x.vercel.app");
  assert.notEqual(key(toStoreId("abc123"), "orders"), key(toStoreId("abc1234"), "orders"));
  assert.throws(() => key("BM", "orders"), /INVALID_STORE_ID/);
  assert.throws(() => key("a:b", "orders"), /INVALID_STORE_ID/);
  assert.throws(() => key("", "orders"), /INVALID_STORE_ID/);
  assert.throws(() => key(BM_STORE_ID, "s:other:orders"), /INVALID_KEY_NAME/);
  assert.throws(() => key(BM_STORE_ID, "platform:sessions"), /INVALID_KEY_NAME/);
  assert.equal(toStoreId("Bad Id"), null);
  assert.equal(toStoreId(undefined), null);
});

test("cache tags and bm-only settings", () => {
  assert.equal(storeCacheTag(BM_STORE_ID, "custom-products"), "custom-products", "bm keeps its tag");
  assert.equal(storeCacheTag(toStoreId("abc123"), "custom-products"), "custom-products:s:abc123");
  assert.equal(bmOnly(BM_STORE_ID, () => "token"), "token");
  assert.equal(bmOnly(toStoreId("abc123"), () => "token"), null);
});

test("encryption: bm keeps ORDER_DATA_KEY; each other store has its own derived key; blobs never cross stores", () => {
  const a = toStoreId("storeaaaaaaaaa");
  const b = toStoreId("storebbbbbbbbb");
  assert.deepEqual(vault.storeVaultKey(BM_STORE_ID), Buffer.from(process.env.ORDER_DATA_KEY, "base64url"));
  assert.equal(vault.storeVaultKey(a).length, 32);
  assert.notDeepEqual(vault.storeVaultKey(a), vault.storeVaultKey(BM_STORE_ID));
  assert.notDeepEqual(vault.storeVaultKey(a), vault.storeVaultKey(b));
  assert.deepEqual(vault.storeVaultKey(a), vault.storeVaultKey(a), "stable");
  const sealed = vault.sealRecord(a, "order:1", { name: "secret-name" });
  assert.match(sealed, /^v1\./);
  assert.ok(!sealed.includes("secret-name"), "no plaintext");
  assert.deepEqual(vault.openRecord(a, "order:1", sealed), { name: "secret-name" });
  assert.equal(vault.openRecord(b, "order:1", sealed), null, "another store cannot open it");
  assert.equal(vault.openRecord(BM_STORE_ID, "order:1", sealed), null, "bm cannot open it");
  const bmSealed = vault.sealRecord(BM_STORE_ID, "order:1", { name: "y" });
  assert.equal(vault.openRecord(a, "order:1", bmSealed), null, "a store cannot open bm's data");
  const saved = process.env.ORDER_DATA_KEY;
  delete process.env.ORDER_DATA_KEY;
  assert.equal(vault.sealRecord(a, "order:1", { name: "x" }), null, "no key: nothing is stored (never plaintext)");
  process.env.ORDER_DATA_KEY = saved;
});

test("bm-only data: another store never gets bm's catalog, team password or built-in products", async () => {
  const other = toStoreId("teststore00001");
  const products = await lib("custom-products-store");
  const team = await lib("team-auth");
  assert.deepEqual(await products.ensureCustomProducts(other, true), []);
  assert.equal(await team.loadTeamPasswordHash(other), null);
  await assert.rejects(team.setTeamPassword(other, "password123"), /TEAM_ACCOUNT_BM_ONLY/);
  const stockSync = await lib("stock-sync");
  const stock = await stockSync.computeStock(other);
  assert.deepEqual(stock.input.productIds, [], "bm's built-in products are not counted for another store");
});
