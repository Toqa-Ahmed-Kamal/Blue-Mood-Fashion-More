// Orders of stores other than Blue Mood (lib/shop-orders.ts): the cart and checkout are checked against the
// store's own catalog and settings; prices never come from the browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EMPTY_SETTINGS } from "../lib/shop.ts";
import { checkCheckout, cleanCart, isOrderStatus, MAX_QUANTITY, whatsappLink } from "../lib/shop-orders.ts";

const base = { description: "", categoryId: null, wasPrice: null, images: [], hidden: false, soldOut: false, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
const dress = { ...base, id: "p-dress0001", name: "فستان", price: 500, sizes: ["S", "M"], colors: ["أسود"], images: ["img-aaaaaaaa1"] };
const bag = { ...base, id: "p-bag000001", name: "شنطة", price: 300, sizes: [], colors: [] };
const hidden = { ...base, id: "p-hidden001", name: "مخفي", price: 100, sizes: [], colors: [], hidden: true };
const gone = { ...base, id: "p-gone00001", name: "خلص", price: 100, sizes: [], colors: [], soldOut: true };
const products = [dress, bag, hidden, gone];
const settings = { ...EMPTY_SETTINGS, defaultShippingFee: 60, shippingFees: { "القاهرة": 40 }, freeShippingFrom: 2000 };
const customer = { name: "عميل تجربة", phone: "010 1234 5678", governorate: "القاهرة", area: "مدينة نصر", address: "شارع التجربة عمارة 5", notes: "" };

test("cart: same product + size + colour merged, bad lines dropped, quantity capped", () => {
  const cart = cleanCart([
    { productId: "p-dress0001", size: "S", color: "أسود", quantity: 2 },
    { productId: "p-dress0001", size: "S", color: "أسود", quantity: 30 },
    { productId: "p-dress0001", size: "M", color: "أسود", quantity: 1 },
    { productId: "", quantity: 1 },
    { productId: "p-bag000001", quantity: 0 },
    "junk",
  ]);
  assert.equal(cart.length, 2);
  assert.equal(cart[0].quantity, MAX_QUANTITY);
});

test("checkout: prices from the catalog (a price sent by the browser is ignored), delivery by governorate", () => {
  const result = checkCheckout({ lines: [{ productId: "p-dress0001", size: "M", color: "أسود", quantity: 2, price: 1 }, { productId: "p-bag000001", quantity: 1 }], customer }, products, settings);
  assert.ok("lines" in result, JSON.stringify(result));
  assert.equal(result.subtotal, 1300);
  assert.equal(result.shippingFee, 40);
  assert.equal(result.total, 1340);
  assert.equal(result.lines[0].price, 500);
  assert.equal(result.lines[0].image, "img-aaaaaaaa1");
  assert.equal(result.customer.phone, "01012345678");
});

test("checkout: free delivery above the limit; no fee set → null (agreed later)", () => {
  const free = checkCheckout({ lines: [{ productId: "p-dress0001", size: "S", color: "أسود", quantity: 4 }], customer: { ...customer, governorate: "أسوان" } }, products, settings);
  assert.equal(free.shippingFee, 0);
  const unknown = checkCheckout({ lines: [{ productId: "p-bag000001", quantity: 1 }], customer }, products, EMPTY_SETTINGS);
  assert.equal(unknown.shippingFee, null);
  assert.equal(unknown.total, 300);
});

test("checkout: hidden, sold out or unknown products and missing size / colour are refused", () => {
  const order = (line) => checkCheckout({ lines: [line], customer }, products, settings);
  assert.ok("error" in order({ productId: "p-hidden001", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-gone00001", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-nothere01", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-dress0001", color: "أسود", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-dress0001", size: "XXL", color: "أسود", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-dress0001", size: "S", quantity: 1 }));
  assert.ok("error" in order({ productId: "p-bag000001", size: "S", quantity: 1 }));
  assert.ok("error" in checkCheckout({ lines: [], customer }, products, settings));
});

test("checkout: customer's name, phone, governorate, area and address are required", () => {
  const order = (patch) => checkCheckout({ lines: [{ productId: "p-bag000001", quantity: 1 }], customer: { ...customer, ...patch } }, products, settings);
  assert.ok("error" in order({ name: "ا" }));
  assert.ok("error" in order({ phone: "12345" }));
  assert.ok("error" in order({ governorate: "باريس" }));
  assert.ok("error" in order({ area: "" }));
  assert.ok("error" in order({ address: "قصير" }));
  assert.ok("lines" in order({ notes: "" }));
});

test("statuses and WhatsApp links", () => {
  assert.ok(isOrderStatus("shipped"));
  assert.ok(!isOrderStatus("lost"));
  assert.equal(whatsappLink("01012345678", "طلب 1001"), `https://wa.me/201012345678?text=${encodeURIComponent("طلب 1001")}`);
  assert.equal(whatsappLink("123", "x"), null);
});

test("the public order route: store gate, not Blue Mood, same origin, rate limit, customer sealed", () => {
  const source = readFileSync(new URL("../app/api/shop/orders/route.ts", import.meta.url), "utf8");
  for (const check of ["await storeGate(request)", "if (isBm(storeId)) return shopFail(404", "if (!isSameOrigin(request))", "allowOrder(storeId", "sealRecord(storeId, customerAad(number), checked.customer)"]) {
    assert.ok(source.includes(check), check);
  }
  const store = readFileSync(new URL("../lib/shop-orders-store.ts", import.meta.url), "utf8");
  assert.match(store, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  // The stored order keeps no customer details in the clear.
  const types = readFileSync(new URL("../lib/shop-orders.ts", import.meta.url), "utf8");
  const stored = types.slice(types.indexOf("export type ShopOrder = {"), types.indexOf("};", types.indexOf("export type ShopOrder = {")));
  for (const field of ["name", "phone", "address"]) assert.ok(!new RegExp(`\\b${field}:`).test(stored), field);
});

test("orders dashboard routes are gated by the orders permission", () => {
  for (const path of ["orders/route.ts", "orders/[orderNumber]/route.ts"]) {
    const source = readFileSync(new URL(`../app/api/admin/shop/${path}`, import.meta.url), "utf8");
    assert.match(source, /requireShopAccess\(request, \["orders"\]/, path);
  }
});
