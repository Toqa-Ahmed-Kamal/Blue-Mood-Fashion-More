// Stock log, product order and pricing calculator of stores other than Blue Mood.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { applyProductOrder, cleanOrder, sanitizeProductOrder } from "../lib/shop-product-order.ts";
import { pricingRows } from "../lib/shop-pricing.ts";
import { STOCK_REASONS, cleanBy, parseStockMove, stockLogRows } from "../lib/shop-stock-log.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const p = (n) => `p-aaaaaaa${n}`;

test("stock log lines are checked when read back", () => {
  const move = { at: "2026-12-14T10:00:00.000Z", productId: p(1), change: -2, after: 5, reason: "order", ref: "12", by: "" };
  assert.deepEqual(parseStockMove(move), move);
  assert.equal(parseStockMove({ ...move, reason: "weird" }).reason, "other");
  assert.equal(parseStockMove({ ...move, ref: "<b>" }).ref, "");
  assert.equal(parseStockMove({ ...move, after: null }).after, null);
  assert.equal(parseStockMove({ ...move, productId: "bm-pajama" }), null);
  assert.equal(parseStockMove({ ...move, change: 1.5 }), null);
  assert.equal(parseStockMove({ ...move, at: "yesterday" }), null);
  assert.equal(cleanBy('Sa"ra\\\n'), "Sara");
  assert.ok(Object.keys(STOCK_REASONS).includes("return"));
});

test("stock log rows: names, one product, newest first", () => {
  const moves = [
    { at: "2026-12-14T09:00:00.000Z", productId: p(1), change: 10, after: 10, reason: "start", ref: "", by: "Toqa" },
    { at: "2026-12-14T11:00:00.000Z", productId: p(1), change: -2, after: 8, reason: "order", ref: "3", by: "" },
    { at: "2026-12-14T10:00:00.000Z", productId: p(2), change: 1, after: 4, reason: "return", ref: "1", by: "" },
  ];
  const names = new Map([[p(1), "فستان"]]);
  const rows = stockLogRows(moves, names);
  assert.deepEqual(rows.map((row) => row.at.slice(11, 13)), ["11", "10", "09"]);
  assert.equal(rows[0].label, "أوردر جديد");
  assert.equal(rows[1].name, "منتج اتمسح");
  assert.equal(stockLogRows(moves, names, p(1)).length, 2);
});

test("product order: new products first, then the chosen order", () => {
  const products = [{ id: p(4) }, { id: p(3) }, { id: p(2) }, { id: p(1) }];
  assert.deepEqual(applyProductOrder(products, []).map((x) => x.id), [p(4), p(3), p(2), p(1)]);
  assert.deepEqual(applyProductOrder(products, [p(1), p(2), p(3)]).map((x) => x.id), [p(4), p(1), p(2), p(3)]);
  assert.deepEqual(applyProductOrder(products, [p(9), p(2)]).map((x) => x.id), [p(4), p(3), p(1), p(2)]);
  assert.equal(cleanOrder([p(1), p(1)]).length, 1);
  assert.equal(cleanOrder(["bad"]), null);
});

test("product order: one section's order keeps the others in their places", () => {
  const products = [{ id: p(4) }, { id: p(3) }, { id: p(2) }, { id: p(1) }];
  // p(3) and p(1) are one section: swapping them leaves p(4) and p(2) where they were.
  assert.deepEqual(sanitizeProductOrder({ ids: [p(1), p(3)] }, products, []), { ids: [p(4), p(1), p(2), p(3)] });
  assert.deepEqual(sanitizeProductOrder({ ids: [p(2), p(1)] }, products, [p(1), p(2), p(3), p(4)]), { ids: [p(2), p(1), p(3), p(4)] });
  assert.ok("error" in sanitizeProductOrder({ ids: [p(7)] }, products, []));
  assert.ok("error" in sanitizeProductOrder({ ids: [] }, products, []));
  assert.ok("error" in sanitizeProductOrder(null, products, []));
});

test("pricing calculator: full cost, profit and the suggested price; never a product without cost", () => {
  const rows = pricingRows(
    [
      { id: p(1), name: "أ", cost: 200, price: 400 },
      { id: p(2), name: "ب", cost: null, price: 300 },
      { id: p(3), name: "ج", cost: 330, price: 350 },
    ],
    { expenses: 1000, pieces: 20, profitPercent: 30 },
  );
  assert.deepEqual(rows.map((row) => row.productId), [p(1), p(3)]);
  assert.deepEqual(rows[0], { productId: p(1), name: "أ", cost: 200, expenseShare: 50, fullCost: 250, price: 400, profit: 150, profitPercent: 60, suggestedPrice: 325 });
  assert.equal(rows[1].profit, -30);
  assert.equal(pricingRows([{ id: p(1), name: "أ", cost: 100, price: 150 }], { expenses: 500, pieces: 0, profitPercent: -5 })[0].suggestedPrice, 100);
});

test("stock moves keep their reasons; the stock script stays one key and the log never stops an order", () => {
  const store = read("../lib/shop-store.ts");
  assert.match(store, /\["EVAL", TAKE, 1, STOCK\(storeId\)/);
  assert.match(store, /\["EVAL", GIVE, 1, STOCK\(storeId\)/);
  assert.match(store, /catch \{\s*console\.error\("\[shop\] stock log not written"\)/);
  assert.match(store, /const STOCK_LOG = \(storeId: StoreId\) => key\(storeId, "shop:stock:log"\)/);
  assert.match(store, /const PRODUCT_ORDER = \(storeId: StoreId\) => key\(storeId, "shop:product-order"\)/);
  const orders = read("../lib/shop-orders-store.ts");
  for (const reason of ["cancel", "reorder", "edit", "return", "return-undo"]) assert.ok(orders.includes(`reason: "${reason}"`), reason);
  assert.match(read("../app/api/shop/orders/route.ts"), /takeStock\(storeId, pieces, \{ reason: "order", ref: String\(number\) \}\)/);
  assert.match(read("../app/api/admin/shop/stock-log/route.ts"), /requireShopAccess\(request, \["catalog", "inventory"\], \{ feature: "productTools" \}\)/);
  assert.match(read("../app/api/admin/shop/products/order/route.ts"), /requireShopAccess\(request, \["catalog"\], \{ write: true, feature: "productTools" \}\)/);
  // The calculator only reads: no price is written from it.
  assert.ok(!/fetch|send\(/.test(read("../lib/shop-pricing.ts")));
});
