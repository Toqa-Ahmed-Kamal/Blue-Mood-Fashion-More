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

// ── Order tools: deposit, shipping steps, cancel reason, returns, texts, filters, customers ──
const toolsOrder = (extra = {}) => ({
  number: 1001, createdAt: "2026-12-06T10:00:00.000Z", updatedAt: "2026-12-06T10:00:00.000Z", status: "delivered", governorate: "الجيزة", sealed: "x",
  lines: [{ productId: "p-a", size: "M", color: "", quantity: 2, name: "فستان", price: 500, cost: 200, image: null }, { productId: "p-b", size: "", color: "", quantity: 1, name: "شنطة", price: 300, cost: null, image: null }],
  subtotal: 1300, shippingFee: 50, total: 1350, ...extra,
});
const buyer = { name: "عميل تجربة", phone: "01012345678", governorate: "الجيزة", area: "الدقي", address: "شارع التجربة 5", notes: "" };

test("order tools: deposit, shipping steps and cancel reason follow the order's status", async () => {
  const { applyOrderChange, parseOrderChange, collectAmount } = await import("../lib/shop-order-tools.ts");
  const fresh = toolsOrder({ status: "new" });
  const deposit = applyOrderChange(fresh, parseOrderChange({ deposit: "200" }));
  assert.equal(deposit.order.deposit.amount, 200);
  assert.equal(collectAmount(deposit.order), 1150);
  assert.ok("error" in applyOrderChange(fresh, parseOrderChange({ deposit: 5000 })), "more than the total");
  assert.ok("error" in parseOrderChange({ deposit: 0 }));
  assert.equal(applyOrderChange(deposit.order, parseOrderChange({ deposit: null })).order.deposit, undefined);
  const packed = applyOrderChange(fresh, parseOrderChange({ courier: { step: "packed", done: true } })).order;
  assert.ok(packed.courier.packedAt && !packed.courier.notifiedAt);
  assert.equal(applyOrderChange(packed, parseOrderChange({ courier: { step: "packed", done: false } })).order.courier, undefined);
  assert.ok("error" in applyOrderChange(toolsOrder(), parseOrderChange({ courier: { step: "notified", done: true } })), "delivered orders have no shipping steps");
  assert.ok("error" in applyOrderChange(fresh, parseOrderChange({ cancelReason: "no-answer" })), "only cancelled orders");
  assert.equal(applyOrderChange(toolsOrder({ status: "cancelled" }), parseOrderChange({ cancelReason: "no-answer" })).order.cancelReason, "no-answer");
  assert.ok("error" in parseOrderChange({ cancelReason: "made-up" }));
  assert.equal(parseOrderChange({ status: "new" }), null);
});

test("order tools: pieces given back go back to stock and come off the sale and the money to collect", async () => {
  const { applyOrderChange, parseOrderChange, collectAmount, returnedAmount } = await import("../lib/shop-order-tools.ts");
  const { moneyReport } = await import("../lib/shop-money.ts");
  const order = toolsOrder({ deposit: { amount: 100, at: "x" } });
  const first = applyOrderChange(order, parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 1 }] }));
  assert.deepEqual(first.give, [{ productId: "p-a", quantity: 1 }]);
  assert.deepEqual(first.take, []);
  assert.equal(returnedAmount(first.order), 500);
  assert.equal(collectAmount(first.order), 1350 - 500 - 100);
  // Changing the list: one more of p-b given back, p-a taken off the list → p-a taken from stock again.
  const second = applyOrderChange(first.order, parseOrderChange({ returns: [{ productId: "p-b", size: "", color: "", quantity: 1 }] }));
  assert.deepEqual(second.give, [{ productId: "p-b", quantity: 1 }]);
  assert.deepEqual(second.take, [{ productId: "p-a", quantity: 1 }]);
  assert.ok("error" in applyOrderChange(order, parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 3 }] })), "more than ordered");
  assert.ok("error" in applyOrderChange(order, parseOrderChange({ returns: [{ productId: "p-a", size: "L", color: "", quantity: 1 }] })), "not a line of the order");
  assert.ok("error" in applyOrderChange(toolsOrder({ status: "shipped" }), parseOrderChange({ returns: [] })), "delivered orders only");
  assert.equal(applyOrderChange(first.order, parseOrderChange({ returns: [] })).order.returns, undefined);
  const report = moneyReport([first.order], [], "2026-12-01", "2026-12-31");
  assert.equal(report.sold.revenue, 800);
  assert.equal(report.sold.pieces, 2);
  assert.equal(report.cost, 200);
  // Storage refuses a status change or an edit while pieces given back are recorded.
  const store = readFileSync(new URL("../lib/shop-orders-store.ts", import.meta.url), "utf8");
  assert.ok(store.includes('if (order.returns?.length && status !== order.status) return { ok: false, reason: "HAS_RETURNS" };'));
  assert.ok(store.includes('if (order.returns?.length) return { ok: false, reason: "HAS_RETURNS" };'));
});

test("order tools: a returned piece exchanged for another product (stock, sale, cost, difference, invoice)", async () => {
  const { applyOrderChange, parseOrderChange, collectAmount, swapAmount, valueAfterReturns, shopReturnDifference, settledByStore, withoutCosts } = await import("../lib/shop-order-tools.ts");
  const { moneyReport } = await import("../lib/shop-money.ts");
  const { shopInvoice } = await import("../lib/order-invoice-data.ts");
  const catalog = [dress, { ...bag, cost: 120 }];
  const order = toolsOrder();
  // One dress (500) back, a bag (300) taken instead: 200 goes back to the customer, by the store itself.
  const exchange = (extra = {}, swap = {}) => parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 1, outcome: "exchange", via: "me", swap: { productId: bag.id, size: "", color: "", quantity: 1, ...swap }, ...extra }] });
  const done = applyOrderChange(order, exchange(), new Date("2026-12-07T10:00:00.000Z"), catalog);
  assert.deepEqual(done.order.returns[0].swap, { productId: bag.id, size: "", color: "", quantity: 1, name: "شنطة", price: 300, cost: 120, at: "2026-12-07T10:00:00.000Z" });
  assert.deepEqual(done.give, [{ productId: "p-a", quantity: 1 }]);
  assert.deepEqual(done.take, [{ productId: bag.id, quantity: 1 }]);
  assert.equal(swapAmount(done.order), 300);
  assert.equal(valueAfterReturns(done.order), 1150);
  assert.equal(shopReturnDifference(done.order, done.order.returns[0]), -200);
  assert.equal(settledByStore(done.order), -200);
  assert.equal(collectAmount(done.order), 1350, "the store gave the 200 back itself: the courier collected the whole order");
  const report = moneyReport([done.order], [], "2026-12-01", "2026-12-31");
  assert.equal(report.sold.revenue, 1100, "1300 − 500 + 300");
  assert.equal(report.sold.pieces, 3);
  assert.equal(report.cost, 320, "a dress kept (200) + the bag's saved 120");
  const invoice = shopInvoice(done.order, buyer, "متجر");
  assert.equal(invoice.lines.at(-1).name, "شنطة");
  assert.deepEqual(invoice.rows.slice(-3).map((row) => [row.label, row.amount]), [["قطع مرتجعة", 500], ["قطع بديلة", 300], ["المتبقي", 1150]]);
  assert.equal(withoutCosts(done.order).returns[0].swap.cost, null, "staff never see what it cost");
  // Same product kept: its saved cost stays; changed price typed by hand.
  const again = applyOrderChange(done.order, exchange({}, { price: 280 }), new Date("2026-12-08T10:00:00.000Z"), [dress, { ...bag, cost: 999 }]);
  assert.equal(again.order.returns[0].swap.cost, 120);
  assert.equal(again.order.returns[0].swap.price, 280);
  assert.deepEqual([again.give, again.take], [[], []], "nothing moves in the stock");
  // Dearer, paid through the courier: the courier collects it too.
  const dearer = applyOrderChange(order, exchange({ via: "courier" }, { productId: dress.id, size: "S", color: "أسود", quantity: 2 }), new Date(), catalog);
  assert.equal(dearer.order.returns[0].swap.price, 1000);
  assert.equal(collectAmount(dearer.order), 1850);
  // Back to a refund: the bag goes back to stock.
  const undo = applyOrderChange(done.order, parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 1 }] }), new Date(), catalog);
  assert.deepEqual(undo.give, [{ productId: bag.id, quantity: 1 }]);
  assert.equal(undo.order.returns[0].swap, undefined);
  assert.equal(undo.order.returns[0].outcome, "refund");
  // Refused: unknown product, missing size, bad price or quantity.
  assert.ok("error" in applyOrderChange(order, exchange({}, { productId: "p-none" }), new Date(), catalog));
  assert.ok("error" in applyOrderChange(order, exchange({}, { productId: dress.id }), new Date(), catalog), "the dress needs a size and colour");
  assert.ok("error" in exchange({}, { price: -1 }));
  assert.ok("error" in exchange({}, { quantity: 0 }));
  assert.ok("error" in parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 1, outcome: "exchange" }] }), "no product chosen");
  assert.ok("error" in parseOrderChange({ returns: [{ productId: "p-a", size: "M", color: "", quantity: 1, via: "post" }] }));
});

test("order tools: shipping company text, ready messages, filters and the customers list", async () => {
  const { courierText, orderMessages, matchesOrder, NO_FILTERS, customerList } = await import("../lib/shop-order-tools.ts");
  const order = toolsOrder({ status: "confirmed", deposit: { amount: 350, at: "x" } });
  const text = courierText(order, buyer);
  assert.ok(text.includes("المحتوى: 3 قطعة") && text.includes("المبلغ المطلوب تحصيله: 1,000 ج.م") && !text.includes("فستان"));
  const messages = orderMessages("متجر تجربة", order, buyer);
  assert.ok(messages[0].text.includes("فستان (M) × 2") && messages[0].text.includes("العربون المدفوع: 350 ج.م") && messages[0].text.endsWith("متجر تجربة"));
  const opened = { ...order, customer: buyer };
  assert.ok(matchesOrder(opened, { ...NO_FILTERS, facts: { deposit: true } }));
  assert.ok(!matchesOrder(opened, { ...NO_FILTERS, facts: { deposit: false } }));
  assert.ok(matchesOrder(opened, { ...NO_FILTERS, query: "0101234" }));
  assert.ok(matchesOrder(opened, { ...NO_FILTERS, query: "1001" }));
  assert.ok(!matchesOrder(opened, { ...NO_FILTERS, statuses: ["new"] }));
  assert.ok(matchesOrder(opened, { ...NO_FILTERS, statuses: ["new"] }, "statuses"));
  assert.ok(matchesOrder(opened, { ...NO_FILTERS, from: "2026-12-06", to: "2026-12-06", governorate: "الجيزة" }));
  assert.ok(!matchesOrder(opened, { ...NO_FILTERS, from: "2026-12-07" }));
  const rows = customerList([
    { ...opened, number: 1001, status: "delivered", createdAt: "2026-12-01T10:00:00.000Z" },
    { ...opened, number: 1002, status: "cancelled", createdAt: "2026-12-03T10:00:00.000Z", customer: { ...buyer, name: "الاسم الجديد" } },
    { ...opened, number: 1003, status: "new", createdAt: "2026-12-02T10:00:00.000Z", customer: { ...buyer, phone: "01198765432" } },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].name, rows[0].orders, rows[0].sold, rows[0].cancelled, rows[0].spent, rows[0].lastOrder], ["الاسم الجديد", 2, 1, 1, 1350, 1002]);
});

test("store templates: ready product sections with a line under each; sections keep their description", async () => {
  const { SHOP_TEMPLATES, findTemplate, templateCategories } = await import("../lib/shop-templates.ts");
  const { sanitizeCategories } = await import("../lib/shop.ts");
  assert.equal(findTemplate("empty").sections.length, 0);
  assert.equal(findTemplate("nope"), null);
  for (const template of SHOP_TEMPLATES) {
    let n = 0;
    const categories = templateCategories(template, () => `c-test${String(n++).padStart(4, "0")}`);
    const checked = sanitizeCategories(categories);
    assert.ok("categories" in checked, template.id);
    assert.deepEqual(checked.categories, categories, `${template.id} sections pass the sections' own check`);
    for (const section of template.sections) assert.ok(!/blue ?mood/i.test(section.name + section.description), "no store name on the store");
  }
  const kept = sanitizeCategories([{ id: "c-abcd1234", name: "قسم", description: "  سطر   قصير " }, { id: "c-abcd1235", name: "قسم آخر", description: "" }]);
  assert.deepEqual(kept.categories, [{ id: "c-abcd1234", name: "قسم", description: "سطر قصير" }, { id: "c-abcd1235", name: "قسم آخر" }]);
});
