import test from "node:test";
import assert from "node:assert/strict";

import { ADMIN_PERMISSIONS, cleanPermissions } from "../lib/admin-users.ts";
import { buildStock, sanitizeStockMove } from "../lib/inventory.ts";
import { countNote, lastCounts, parseCount } from "../lib/stock-count.ts";

const move = (productId, kind, quantity, at) => ({ id: `${productId}-${at}`, productId, kind, quantity, at, note: "" });

test("a count: a whole number from 0; anything else is refused with a message", () => {
  assert.deepEqual(parseCount({ productId: "bm-robe-003", quantity: 12 }), { productId: "bm-robe-003", quantity: 12 });
  assert.deepEqual(parseCount({ productId: "bm-robe-003", quantity: "7" }), { productId: "bm-robe-003", quantity: 7 }, "typed as text");
  assert.deepEqual(parseCount({ productId: "bm-robe-003", quantity: 0 }), { productId: "bm-robe-003", quantity: 0 }, "none left is a count too");
  for (const quantity of [-1, 2.5, "abc", "", null, undefined, 1_000_001]) assert.ok("error" in parseCount({ productId: "bm-robe-003", quantity }), String(quantity));
  assert.ok("error" in parseCount({ quantity: 3 }), "no product");
  assert.ok("error" in parseCount(null));
});

test("the last count of each product; arrivals and adjustments are not counts", () => {
  const counts = lastCounts([
    move("a", "count", 5, "2026-12-01T10:00:00.000Z"),
    move("a", "count", 8, "2026-12-30T10:00:00.000Z"),
    move("a", "arrival", 20, "2026-12-31T10:00:00.000Z"),
    move("b", "adjust", -1, "2026-12-30T10:00:00.000Z"),
  ]);
  assert.deepEqual(counts, { a: { quantity: 8, at: "2026-12-30T10:00:00.000Z" } });
});

test("a saved count sets the stock to that number from then on", () => {
  const checked = sanitizeStockMove({ productId: "bm-robe-003", kind: "count", quantity: 9, note: countNote("أمل") }, "m1", new Date("2026-12-31T08:00:00Z"));
  assert.ok("move" in checked);
  assert.equal(checked.move.note, "جرد من صفحة الجرد · أمل", "the stock history shows who counted");
  const rows = buildStock({ productIds: ["bm-robe-003"], moves: [move("bm-robe-003", "arrival", 30, "2026-12-01T08:00:00.000Z"), checked.move], live: [], old: [], direct: [] });
  assert.equal(rows.find((row) => row.productId === "bm-robe-003").stock, 9, "30 before, counted 9: now 9");
});

test("\"الجرد\" is a section a user can be given on its own", () => {
  assert.ok(ADMIN_PERMISSIONS.some((item) => item.id === "count"));
  assert.deepEqual(cleanPermissions(["count"]), ["count"]);
  assert.deepEqual(cleanPermissions(["count", "nope"]), ["count"]);
});
