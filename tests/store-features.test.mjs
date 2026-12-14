import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ALL_ON, FEATURE_IDS, parseFeatures, sanitizeFeatures } from "../lib/platform/store-feature-list.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("stored features: everything on unless stored as false", () => {
  assert.deepEqual(parseFeatures(null), ALL_ON);
  assert.deepEqual(parseFeatures("not json"), ALL_ON);
  assert.deepEqual(parseFeatures("[]"), ALL_ON);
  assert.deepEqual(parseFeatures(JSON.stringify({ shipping: "no", unknown: false })), ALL_ON);
  const parsed = parseFeatures(JSON.stringify({ shipping: false, stats: false }));
  assert.equal(parsed.shipping, false);
  assert.equal(parsed.stats, false);
  assert.equal(parsed.marketing, true);
  assert.deepEqual(FEATURE_IDS.sort(), ["alerts", "marketing", "productTools", "shipping", "stats"]);
});

test("a change from the super admin: only known features, only true or false", () => {
  const off = sanitizeFeatures({ alerts: false }, ALL_ON);
  assert.ok("features" in off);
  assert.equal(off.features.alerts, false);
  assert.equal(off.features.shipping, true);
  const back = sanitizeFeatures({ alerts: true }, off.features);
  assert.deepEqual(back.features, ALL_ON);
  assert.ok("error" in sanitizeFeatures({ alerts: "false" }, ALL_ON));
  assert.ok("error" in sanitizeFeatures({ payments: false }, ALL_ON));
  assert.ok("error" in sanitizeFeatures(null, ALL_ON));
  assert.ok("error" in sanitizeFeatures([], ALL_ON));
});

test("Blue Mood always has everything and can't be switched", () => {
  const source = read("../lib/platform/store-features.ts");
  assert.match(source, /if \(isBm\(storeId\)\) return \{ \.\.\.ALL_ON \}/);
  assert.match(source, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  const panel = read("../lib/platform/admin-api.ts");
  assert.match(panel, /if \(!id \|\| isBm\(id\)\) throw new PlatformError\("STORE_NOT_FOUND"\)/);
});

test("only the super admin switches features, and every feature route checks its switch", () => {
  const route = read("../app/api/platform/stores/[storeId]/features/route.ts");
  assert.match(route, /requirePlatformAdmin\(request\)/);
  assert.match(route, /requirePlatformAdmin\(request, true\)/);
  const access = read("../lib/platform/shop-access.ts");
  assert.match(access, /if \(feature && !\(await loadStoreFeatures\(access\.storeId\)\)\[feature\]\) return featureOff\(\)/);
  const gated = {
    "couriers/route.ts": "shipping",
    "couriers/[companyId]/route.ts": "shipping",
    "alerts/route.ts": "alerts",
    "marketing/route.ts": "marketing",
    "marketing/[itemId]/route.ts": "marketing",
    "stats/route.ts": "stats",
    "stock-log/route.ts": "productTools",
    "products/order/route.ts": "productTools",
  };
  for (const [path, feature] of Object.entries(gated)) {
    const source = read(`../app/api/admin/shop/${path}`);
    const handlers = source.match(/export async function (GET|POST|PUT|PATCH|DELETE)/g) ?? [];
    const gates = source.match(new RegExp(`requireShopAccess\\(request, \\[[^\\]]+\\], \\{ (write: true, )?feature: "${feature}" \\}\\)`, "g")) ?? [];
    assert.equal(gates.length, handlers.length, path);
  }
});

test("a switched-off feature stays off in the shop itself", () => {
  const orders = read("../app/api/shop/orders/route.ts");
  assert.match(orders, /features\.marketing/);
  assert.match(orders, /if \(features\.alerts\) after\(/);
  assert.match(read("../app/api/shop/visit/route.ts"), /if \(!\(await loadStoreFeatures\(gate\.storeId\)\)\.stats\) return/);
  assert.match(read("../components/platform/storefront-frame.tsx"), /data\.features\.stats && <StoreTracking/);
  assert.match(read("../app/api/admin/shop/orders/[orderNumber]/route.ts"), /featureOff\(\)/);
});
