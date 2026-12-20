// The order of the products in each store section, chosen from the admin's "ترتيب المنتجات".
import assert from "node:assert/strict";
import test from "node:test";

import { orderableCategories, parseProductOrder, sanitizeOrderInput } from "../lib/product-order.ts";
import { catalog, closedCategories, productsIn, setProductOrder, setSoldOut, visibleCatalog } from "../lib/site-data.ts";

const pajamaIds = () => visibleCatalog.filter((product) => product.category === "winter-pajamas").map((product) => product.id);

test("with nothing saved, a section keeps the code's order (the imported velvet pajamas first)", () => {
  setProductOrder({});
  setSoldOut([]);
  const ids = productsIn("winter-pajamas").map((product) => product.id);
  assert.deepEqual(ids, pajamaIds());
  assert.deepEqual(ids.slice(0, 2), ["bm-winter-pajama-057", "bm-winter-pajama-058"]);
});

test("a saved order is followed; products not in it come first, sold-out ones still go last", () => {
  setSoldOut([]);
  const ids = pajamaIds();
  const [first, second, third, ...rest] = ids;
  // Saved: third, first, then the rest; `second` is left out (as if added after saving).
  setProductOrder({ "winter-pajamas": [third, first, ...rest] });
  assert.deepEqual(productsIn("winter-pajamas").map((product) => product.id), [second, third, first, ...rest]);
  setSoldOut([third]);
  assert.deepEqual(productsIn("winter-pajamas").map((product) => product.id), [second, first, ...rest, third]);
  // Other sections are not touched.
  assert.deepEqual(productsIn("robes").map((product) => product.id), visibleCatalog.filter((product) => product.category === "robes").map((product) => product.id));
  setProductOrder({});
  setSoldOut([]);
});

test("the admin's order: only the section's own products, each once, closed sections refused", () => {
  const ids = pajamaIds();
  const ok = sanitizeOrderInput({ category: "winter-pajamas", ids: [ids[1], ids[0], ids[1]] });
  assert.deepEqual(ok, { category: "winter-pajamas", ids: [ids[1], ids[0]] });
  assert.deepEqual(sanitizeOrderInput({ category: "winter-pajamas", ids: [] }), { category: "winter-pajamas", ids: [] });
  const robe = catalog.find((product) => product.category === "robes").id;
  assert.ok("error" in sanitizeOrderInput({ category: "winter-pajamas", ids: [ids[0], robe] }));
  assert.ok("error" in sanitizeOrderInput({ category: "winter-pajamas", ids: ["bm-unknown-999"] }));
  assert.ok("error" in sanitizeOrderInput({ category: "winter-pajamas", ids: ["<script>"] }));
  assert.ok("error" in sanitizeOrderInput({ category: "nope", ids: [] }));
  for (const closed of closedCategories) {
    assert.ok(!orderableCategories.includes(closed));
    assert.ok("error" in sanitizeOrderInput({ category: closed, ids: [] }));
  }
});

test("the stored order is read back safely", () => {
  const order = parseProductOrder(["winter-pajamas", JSON.stringify(["bm-winter-pajama-001", "bm-winter-pajama-001", "bm-winter-pajama-002"]), "robes", "not json", "bogus", JSON.stringify(["bm-robe-001"]), "onesies", JSON.stringify([])]);
  assert.deepEqual(order, { "winter-pajamas": ["bm-winter-pajama-001", "bm-winter-pajama-002"] });
  assert.deepEqual(parseProductOrder(null), {});
});
