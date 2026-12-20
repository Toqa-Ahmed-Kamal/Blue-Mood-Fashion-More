import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { sumOrders } from "../lib/platform/store-numbers.ts";

const now = Date.parse("2026-12-14T10:00:00Z");
const line = (price, quantity = 1) => ({ productId: "p1", size: "M", color: "أسود", quantity, name: "فستان", price, cost: null, image: null });
const order = (status, createdAt, lines, extra = {}) => {
  const subtotal = lines.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return { status, createdAt, lines, subtotal, shippingFee: 50, total: subtotal + 50, ...extra };
};

test("a store's last 30 days: every order counted, sales as in its own accounts", () => {
  const sums = sumOrders(
    [
      order("delivered", "2026-12-10T12:00:00Z", [line(500, 2)]),
      order("confirmed", "2026-12-01T12:00:00Z", [line(300)], { discount: 50 }),
      order("new", "2026-12-13T12:00:00Z", [line(400)]),
      order("cancelled", "2026-12-12T12:00:00Z", [line(900)]),
      order("delivered", "2026-11-01T12:00:00Z", [line(700)]),
    ],
    now,
  );
  assert.equal(sums.orders, 4);
  assert.equal(sums.cancelled, 1);
  // 1000 + (300 − 50); a new order isn't a sale yet, a cancelled one never is, and November is outside.
  assert.equal(sums.sales, 1250);
});

test("pieces given back come off the sales", () => {
  const sums = sumOrders([order("delivered", "2026-12-10T12:00:00Z", [line(500, 2)], { returns: [{ productId: "p1", size: "M", color: "أسود", quantity: 1, at: "2026-12-11T12:00:00Z" }] })], now);
  assert.equal(sums.sales, 500);
});

test("only the super admin reads the numbers, and they leave Blue Mood out", () => {
  const route = readFileSync(new URL("../app/api/platform/stores/numbers/route.ts", import.meta.url), "utf8");
  assert.match(route, /requirePlatformAdmin\(request\)/);
  const source = readFileSync(new URL("../lib/platform/store-numbers.ts", import.meta.url), "utf8");
  assert.match(source, /if \(isBm\(storeId\)\) return null/);
  assert.doesNotMatch(source, /"(SET|DEL|HSET|INCR|LPUSH)"/);
});
