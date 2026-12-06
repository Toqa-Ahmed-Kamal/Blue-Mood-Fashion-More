// Orders of stores other than Blue Mood (lib/shop-orders.ts): the cart and checkout are checked against the
// store's own catalog and settings; prices never come from the browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EMPTY_SETTINGS } from "../lib/shop.ts";
import { checkCheckout, checkOrderEdit, cleanCart, isOrderStatus, MAX_QUANTITY, stockChange, whatsappLink } from "../lib/shop-orders.ts";

const base = { description: "", categoryId: null, wasPrice: null, images: [], hidden: false, soldOut: false, stock: null, cost: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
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

test("checkout: stock — more than what is left is refused (all lines of a product together)", () => {
  const counted = { ...bag, stock: 2 };
  const list = [dress, counted];
  assert.ok("lines" in checkCheckout({ lines: [{ productId: bag.id, quantity: 2 }], customer }, list, settings));
  const over = checkCheckout({ lines: [{ productId: bag.id, quantity: 3 }], customer }, list, settings);
  assert.ok("error" in over && over.error.includes("المتاح 2"));
  assert.ok("error" in checkCheckout({ lines: [{ productId: bag.id, quantity: 1 }], customer }, [dress, { ...bag, stock: 0 }], settings));
});

test("checkout: each line keeps the product's cost at that time", () => {
  const result = checkCheckout({ lines: [{ productId: bag.id, quantity: 1 }], customer }, [dress, { ...bag, cost: 120 }], settings);
  assert.equal(result.lines[0].cost, 120);
});

test("stock change between two versions of an order", () => {
  const change = stockChange(
    [{ productId: "a", quantity: 2 }, { productId: "b", quantity: 1 }],
    [{ productId: "a", quantity: 3 }, { productId: "c", quantity: 1 }],
  );
  assert.deepEqual(change.take.sort((x, y) => x.productId.localeCompare(y.productId)), [{ productId: "a", quantity: 1 }, { productId: "c", quantity: 1 }]);
  assert.deepEqual(change.give, [{ productId: "b", quantity: 1 }]);
});

test("order edit: kept lines keep their price; new lines take today's; the order's own pieces count as available", () => {
  const order = { status: "confirmed", stockTaken: true, lines: [{ productId: bag.id, size: "", color: "", quantity: 2, name: "شنطة قديمة", price: 250, cost: 100, image: null }] };
  const list = [dress, { ...bag, price: 350, stock: 1 }];
  // 2 in the order + 1 left = 3 available to this order.
  const edited = checkOrderEdit({ lines: [{ productId: bag.id, quantity: 3 }, { productId: dress.id, size: "S", color: "أسود", quantity: 1 }], customer, shippingFee: "45", note: " اتصلت بيها " }, order, list);
  assert.ok("lines" in edited, JSON.stringify(edited));
  assert.equal(edited.lines[0].price, 250);
  assert.equal(edited.lines[0].name, "شنطة قديمة");
  assert.equal(edited.lines[1].price, 500);
  assert.equal(edited.subtotal, 1250);
  assert.equal(edited.shippingFee, 45);
  assert.equal(edited.total, 1295);
  assert.equal(edited.note, "اتصلت بيها");
  assert.ok("error" in checkOrderEdit({ lines: [{ productId: bag.id, quantity: 4 }], customer }, order, list));
  assert.ok("error" in checkOrderEdit({ lines: [], customer }, order, list));
  assert.ok("error" in checkOrderEdit({ lines: [{ productId: dress.id, quantity: 1 }], customer }, order, list), "size required on a new line");
  // A cancelled order holds no stock: no stock check.
  assert.ok("lines" in checkOrderEdit({ lines: [{ productId: bag.id, quantity: 9 }], customer }, { ...order, status: "cancelled", stockTaken: false }, list));
});

test("money report: sold = confirmed / shipped / delivered; cost per line; expenses of the period; Cairo days", async () => {
  const { moneyReport, checkRange, sanitizeExpense, cairoDay } = await import("../lib/shop-money.ts");
  const line = (productId, price, quantity, cost) => ({ productId, size: "", color: "", quantity, name: productId, price, cost, image: null });
  const orders = [
    { createdAt: "2026-11-30T22:30:00.000Z", status: "delivered", lines: [line("a", 500, 2, 200)], subtotal: 1000, shippingFee: 50 }, // 1 Dec in Cairo
    { createdAt: "2026-12-03T10:00:00.000Z", status: "confirmed", lines: [line("b", 300, 1, null)], subtotal: 300, shippingFee: null },
    { createdAt: "2026-12-04T10:00:00.000Z", status: "new", lines: [line("a", 500, 1, 200)], subtotal: 500, shippingFee: 50 },
    { createdAt: "2026-12-05T10:00:00.000Z", status: "cancelled", lines: [line("a", 500, 1, 200)], subtotal: 500, shippingFee: 50 },
    { createdAt: "2026-11-20T10:00:00.000Z", status: "delivered", lines: [line("a", 500, 1, 200)], subtotal: 500, shippingFee: 50 },
  ];
  const report = moneyReport(orders, [{ date: "2026-12-02", amount: 150 }, { date: "2026-11-02", amount: 999 }], "2026-12-01", "2026-12-31");
  assert.equal(cairoDay("2026-11-30T22:30:00.000Z"), "2026-12-01");
  assert.deepEqual(report.sold, { orders: 2, pieces: 3, revenue: 1300, delivery: 50 });
  assert.deepEqual(report.waiting, { orders: 1, revenue: 500 });
  assert.equal(report.cost, 400);
  assert.equal(report.linesWithoutCost, 1);
  assert.equal(report.gross, 900);
  assert.equal(report.expenses, 150);
  assert.equal(report.net, 750);
  assert.equal(report.orders.cancelled, 1);
  assert.equal(report.topProducts[0].productId, "a");
  assert.ok("error" in checkRange("2026-12-05", "2026-12-01"));
  assert.ok("error" in checkRange("2025-01-01", "2026-12-01"));
  assert.ok("error" in checkRange("2026-02-30", "2026-03-01"));
  assert.ok("from" in checkRange("2026-12-01", "2026-12-31"));
  assert.ok("input" in sanitizeExpense({ name: "إعلانات", amount: "300", date: "2026-12-02" }));
  assert.ok("error" in sanitizeExpense({ name: "إعلانات", amount: "0", date: "2026-12-02" }));
  assert.ok("error" in sanitizeExpense({ name: "إعلانات", amount: "10", date: "12/2/2026" }));
});

test("money, team and order-edit routes are gated by their own permission", () => {
  const gates = {
    "money/route.ts": /requireShopAccess\(request, \["money"\]\)/,
    "money/expenses/route.ts": /requireShopAccess\(request, \["money"\], \{ write: true \}\)/,
    "money/expenses/[expenseId]/route.ts": /requireShopAccess\(request, \["money"\], \{ write: true \}\)/,
    "team/route.ts": /requireShopAccess\(request, \["team"\], \{ write: true \}\)/,
    "team/[userId]/route.ts": /requireShopAccess\(request, \["team"\], \{ write: true \}\)/,
  };
  for (const [path, pattern] of Object.entries(gates)) assert.match(readFileSync(new URL(`../app/api/admin/shop/${path}`, import.meta.url), "utf8"), pattern, path);
  const team = readFileSync(new URL("../app/api/admin/shop/team/[userId]/route.ts", import.meta.url), "utf8");
  assert.ok(team.includes('member.role === "owner"') && team.includes("userId === gate.access.userId"), "owners and oneself cannot be changed");
  const orders = readFileSync(new URL("../app/api/admin/shop/orders/route.ts", import.meta.url), "utf8");
  assert.ok(orders.includes('shopCan(gate.access, "money") ? orders'), "line costs only for money");
});

test("'called the customer, waiting for the reply' on store orders: open orders only, ended by a status change", async () => {
  const { canAwaitReply } = await import("../lib/shop-orders.ts");
  assert.ok(canAwaitReply("new") && canAwaitReply("confirmed"));
  assert.ok(!canAwaitReply("shipped") && !canAwaitReply("delivered") && !canAwaitReply("cancelled"));
  const store = readFileSync(new URL("../lib/shop-orders-store.ts", import.meta.url), "utf8");
  assert.ok(store.includes("const keep = status === order.status && awaitingReplyAt ? { awaitingReplyAt } : {};"));
  assert.ok(store.includes('if (on && !canAwaitReply(order.status)) return { ok: false, reason: "CLOSED" };'));
  const route = readFileSync(new URL("../app/api/admin/shop/orders/[orderNumber]/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes('typeof body.awaitingReply !== "boolean"'));
});
