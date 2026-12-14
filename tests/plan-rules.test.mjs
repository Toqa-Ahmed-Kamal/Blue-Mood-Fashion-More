import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { cairoMonthStart, ordersFull, planNotice, productsFull, sanitizePlan } from "../lib/platform/plan-rules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a plan from the plans screen", () => {
  const ok = sanitizePlan({ id: " Gold ", name: "ذهبي", price: "450", products: "300", staff: "4", ordersPerMonth: "3000" });
  assert.deepEqual(ok.plan, { id: "gold", name: "ذهبي", limits: { products: 300, staff: 4, orders_per_month: 3000, price: 450 } });
  assert.equal(sanitizePlan({ id: "basic", name: "Basic", price: 0, products: 100, staff: 0, ordersPerMonth: 1000 }).plan.limits.staff, 0);
  assert.equal(sanitizePlan({ id: "x", name: "ذهبي", price: 0, products: 1, staff: 0, ordersPerMonth: 1 }).error, "PLAN_ID_FORMAT");
  assert.equal(sanitizePlan({ id: "gold", name: "ذ", price: 0, products: 1, staff: 0, ordersPerMonth: 1 }).error, "NAME_TOO_SHORT");
  assert.equal(sanitizePlan({ id: "gold", name: "ذهبي", price: 0, products: 0, staff: 0, ordersPerMonth: 1 }).error, "LIMIT_FORMAT");
  assert.equal(sanitizePlan({ id: "gold", name: "ذهبي", price: -1, products: 1, staff: 0, ordersPerMonth: 1 }).error, "LIMIT_FORMAT");
  assert.equal(sanitizePlan({ id: "gold", name: "ذهبي", price: 0, products: 2.5, staff: 0, ordersPerMonth: 1 }).error, "LIMIT_FORMAT");
  assert.equal(sanitizePlan({ id: "gold", name: "ذهبي", price: 0, products: 1, staff: "", ordersPerMonth: 1 }).error, "LIMIT_FORMAT");
});

test("the month starts on the 1st at midnight in Cairo, winter and summer time", () => {
  assert.equal(new Date(cairoMonthStart(Date.parse("2026-12-14T10:00:00Z"))).toISOString(), "2026-11-30T22:00:00.000Z");
  assert.equal(new Date(cairoMonthStart(Date.parse("2026-11-30T23:30:00Z"))).toISOString(), "2026-11-30T22:00:00.000Z");
  assert.equal(new Date(cairoMonthStart(Date.parse("2026-07-15T12:00:00Z"))).toISOString(), "2026-06-30T21:00:00.000Z");
});

test("limits: full at the limit, never without a plan", () => {
  const limits = { products: 3, staff: 1, orders_per_month: 10 };
  assert.equal(productsFull(2, limits), false);
  assert.equal(productsFull(3, limits), true);
  assert.equal(productsFull(5000, null), false);
  assert.equal(ordersFull(9, limits), false);
  assert.equal(ordersFull(10, limits), true);
  assert.equal(ordersFull(10, null), false);
  assert.equal(planNotice(7, limits), null);
  assert.match(planNotice(8, limits), /قرب/);
  assert.match(planNotice(10, limits), /وصل/);
  assert.equal(planNotice(100, null), null);
});

test("the limits are checked where products and orders are added, and Blue Mood has none", () => {
  assert.match(read("../app/api/admin/shop/products/route.ts"), /if \(limits && productsFull\(count, limits\)\) return shopFail\(409, "PLAN_PRODUCTS_FULL"/);
  const orders = read("../app/api/shop/orders/route.ts");
  assert.match(orders, /if \(thisMonth && ordersFull\(thisMonth\.since, limits\)\) return shopFail\(409, "STORE_FULL"/);
  assert.ok(orders.indexOf("ordersFull(") < orders.indexOf("await nextOrderNumber(storeId)"));
  assert.match(read("../lib/platform/plan-limits.ts"), /if \(isBm\(storeId\)\) return null/);
  const route = read("../app/api/platform/plans/route.ts");
  assert.match(route, /requirePlatformAdmin\(request\)/);
  assert.match(route, /requirePlatformAdmin\(request, true\)/);
  assert.match(read("../lib/platform/admin-api.ts"), /await invalidate\(\{ planId: plan\.id \}\)/);
});
