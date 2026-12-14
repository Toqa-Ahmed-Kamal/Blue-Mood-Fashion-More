// Visits, charts and the Meta Pixel of stores other than Blue Mood (lib/shop-visits.ts, store tracking).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EMPTY_SETTINGS, sanitizeShopSettings } from "../lib/shop.ts";
import { daysBetween, parseCounters, parseVisit, visitSource, visitsReport } from "../lib/shop-visits.ts";

const ids = { sessionId: "sessionabcdef12", visitorId: "visitorabcdef12" };

test("a page view from the browser is checked", () => {
  assert.deepEqual(parseVisit({ ...ids, page: "product", productId: "p-abcd1234", url: "https://x.example/p/p-abcd1234", referrer: "" }), { ...ids, page: "product", productId: "p-abcd1234", url: "https://x.example/p/p-abcd1234", referrer: "" });
  assert.equal(parseVisit({ ...ids, page: "home", productId: "p-abcd1234" }).productId, null);
  assert.equal(parseVisit({ ...ids, page: "weird" }).page, "other");
  assert.equal(parseVisit({ sessionId: "x", visitorId: ids.visitorId }), null);
  assert.equal(parseVisit("junk"), null);
});

test("where a visit came from", () => {
  assert.equal(visitSource("https://x.example/?utm_source=facebook&utm_medium=paid", ""), "Facebook Ads");
  assert.equal(visitSource("https://x.example/?fbclid=abc", "https://l.facebook.com/"), "Facebook Organic");
  assert.equal(visitSource("https://x.example/", ""), "Direct");
  assert.equal(visitSource("not a url", ""), "Unknown");
});

test("days of a period", () => {
  assert.deepEqual(daysBetween("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(daysBetween("2026-12-02", "2026-12-01"), []);
  assert.equal(daysBetween("2026-01-01", "2027-12-31").length, 366);
});

test("report: visits next to orders and sales per day, sources and top products", () => {
  const stored = [
    { day: "2026-12-01", counters: parseCounters(["all", "10", "views", "6", "cart", "3", "s:Direct", "4", "s:Facebook Ads", "6", "p:p-aaaa1111", "4", "p:p-bbbb2222", "2"]), visitors: 8 },
    { day: "2026-12-02", counters: parseCounters(["all", "5", "s:Facebook Ads", "5", "s:Bogus", "9"]), visitors: 5 },
  ];
  const orders = [
    { day: "2026-12-01", value: 700, sold: true },
    { day: "2026-12-01", value: 300, sold: false },
    { day: "2026-12-02", value: 450, sold: true },
  ];
  const report = visitsReport(stored, orders);
  assert.deepEqual(report.days[0], { day: "2026-12-01", visits: 10, visitors: 8, productViews: 6, carts: 3, orders: 1, sales: 700 });
  assert.deepEqual(report.totals, { visits: 15, visitors: 13, productViews: 6, carts: 3, orders: 2, sales: 1150, conversion: 13.3 });
  assert.deepEqual(report.sources.map((row) => [row.source, row.visits]), [["Facebook Ads", 11], ["Direct", 4]]);
  assert.equal(report.sources[0].label, "إعلانات فيسبوك");
  assert.deepEqual(report.products, [{ productId: "p-aaaa1111", views: 4 }, { productId: "p-bbbb2222", views: 2 }]);
});

test("the store's own pixel ID: digits only, empty = none", () => {
  const base = { whatsapp: "", phone: "" };
  assert.equal(sanitizeShopSettings({ ...base, metaPixelId: " 1234567890 " }).settings.metaPixelId, "1234567890");
  assert.equal(sanitizeShopSettings(base).settings.metaPixelId, "");
  assert.ok("error" in sanitizeShopSettings({ ...base, metaPixelId: "12ab" }));
  assert.ok("error" in sanitizeShopSettings({ ...base, metaPixelId: "');alert(1)//" }));
  assert.equal(EMPTY_SETTINGS.metaPixelId, "");
});

test("visit storage is per store and refuses Blue Mood; the pixel loads only the store's own ID", () => {
  const store = readFileSync(new URL("../lib/shop-visits-store.ts", import.meta.url), "utf8");
  assert.match(store, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  assert.ok(!/redisPipeline\(\[\[\s*"[A-Z]+",\s*"/.test(store));
  const route = readFileSync(new URL("../app/api/shop/visit/route.ts", import.meta.url), "utf8");
  assert.match(route, /if \(isBm\(gate\.storeId\)\) return shopFail\(404/);
  const tracking = readFileSync(new URL("../components/platform/store-tracking.tsx", import.meta.url), "utf8");
  assert.match(tracking, /\/\^\\d\{5,20\}\$\/\.test\(pixelId\)/);
  assert.ok(!/NEXT_PUBLIC_META_PIXEL_ID/.test(tracking));
  const stats = readFileSync(new URL("../app/api/admin/shop/stats/route.ts", import.meta.url), "utf8");
  assert.match(stats, /requireShopAccess\(request, \["money", "marketing"\], \{ feature: "stats" \}\)/);
});
