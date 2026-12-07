import test from "node:test";
import assert from "node:assert/strict";
import { setPriceClock } from "../lib/site-data.ts";

// Prices go up after the offer countdown: tests use a fixed time before it.
setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

import { courierCollection, matchesChoice, mergeAllOrders } from "../lib/all-orders.ts";
import { confirmedValueOf } from "../lib/analytics-report.ts";
import { buildFinanceReport } from "../lib/finance.ts";
import { buildStock } from "../lib/inventory.ts";
import { sanitizeOldOrder } from "../lib/old-orders.ts";
import { backInStock, keptLines, netReturned, returnDifference, returnedAmount, sanitizeReturns, settledDirectly, swapLines, swapValue } from "../lib/order-returns.ts";
import { bmInvoice } from "../lib/order-invoice-data.ts";
import { shipmentMoney } from "../lib/shipment.ts";
import { buildPiecesReport, goodsTotal } from "../lib/piece-analytics.ts";
import { buildQuantitySummary } from "../lib/quantity-summary.ts";

const ROBE = "bm-robe-003";
const ABAYA = "bm-abaya-002";
const products = [{ modelId: ROBE, category: "robes", quantity: 2, fit: "روب" }, { modelId: ABAYA, category: "abayas", quantity: 1, fit: "" }];
function site(orderId, status, extra = {}) {
  return { orderId, createdAt: "2026-11-10T10:00:00.000Z", day: "2026-11-10", subtotal: 850, shippingCost: 80, total: 930, governorate: "القاهرة", offerName: "بدون عرض — قطع منفردة", products, firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: "2026-11-10T12:00:00.000Z", confirmedValue: null, soldAt: "2026-11-10T12:00:00.000Z", ...extra };
}
const ret = (modelId, quantity, amount, state, stateAt = "2026-11-15T10:00:00.000Z") => ({ id: `r${modelId.replace(/\W/g, "")}${state.length}`, modelId, quantity, amount, state, at: "2026-11-14T10:00:00.000Z", stateAt, note: "" });
const NOW = new Date("2026-11-20T10:00:00.000Z");
let next = 0;
const makeId = () => `rtest${++next}`;

test("sanitize: pieces from the order only, never more than ordered, a clear state", () => {
  const ok = sanitizeReturns([{ modelId: ABAYA, quantity: 1, amount: 350, state: "with_courier", note: "  المقاس   صغير " }], products, undefined, NOW, makeId);
  assert.ok("returns" in ok);
  assert.deepEqual(ok.returns[0], { id: "rtest1", modelId: ABAYA, quantity: 1, amount: 350, state: "with_courier", at: NOW.toISOString(), stateAt: NOW.toISOString(), note: "المقاس صغير", outcome: "refund", via: "courier" }, "a return without a choice: refund through the shipping company (how it was counted before)");
  assert.ok("error" in sanitizeReturns([{ modelId: "bm-robe-999", quantity: 1, amount: 0, state: "in_stock" }], products, undefined, NOW, makeId));
  assert.ok("error" in sanitizeReturns([{ modelId: ABAYA, quantity: 2, amount: 0, state: "in_stock" }], products, undefined, NOW, makeId), "more than ordered");
  assert.ok("error" in sanitizeReturns([{ modelId: ROBE, quantity: 1, amount: 0, state: "in_stock" }, { modelId: ROBE, quantity: 2, amount: 0, state: "in_stock" }], products, undefined, NOW, makeId), "two rows add up past the order");
  assert.ok("error" in sanitizeReturns([{ modelId: ABAYA, quantity: 1, amount: -5, state: "in_stock" }], products, undefined, NOW, makeId));
  assert.ok("error" in sanitizeReturns([{ modelId: ABAYA, quantity: 1, amount: 0, state: "lost" }], products, undefined, NOW, makeId));
  assert.deepEqual(sanitizeReturns([], products, undefined, NOW, makeId), { returns: [] }, "an empty list removes them all");
});

test("sanitize: an existing return keeps its first time; the state time moves only with the state", () => {
  const before = [ret(ABAYA, 1, 350, "with_courier", "2026-11-15T10:00:00.000Z")];
  const same = sanitizeReturns([{ id: before[0].id, modelId: ABAYA, quantity: 1, amount: 300, state: "with_courier" }], products, before, NOW, makeId);
  assert.equal(same.returns[0].id, before[0].id);
  assert.equal(same.returns[0].at, "2026-11-14T10:00:00.000Z");
  assert.equal(same.returns[0].stateAt, "2026-11-15T10:00:00.000Z");
  assert.equal(same.returns[0].amount, 300);
  const moved = sanitizeReturns([{ id: before[0].id, modelId: ABAYA, quantity: 1, amount: 350, state: "in_stock" }], products, before, NOW, makeId);
  assert.equal(moved.returns[0].stateAt, NOW.toISOString());
  assert.equal(moved.returns[0].at, "2026-11-14T10:00:00.000Z");
});

test("kept lines: same lines, returned pieces taken out", () => {
  const lines = [{ modelId: ROBE, quantity: 1 }, { modelId: ROBE, quantity: 2 }, { modelId: ABAYA, quantity: 1 }];
  assert.deepEqual(keptLines(lines, [ret(ROBE, 2, 0, "in_stock"), ret(ABAYA, 1, 0, "with_customer")]).map((line) => line.quantity), [0, 1, 0]);
  assert.equal(keptLines(lines, undefined), lines);
  assert.equal(returnedAmount([ret(ROBE, 1, 250, "in_stock"), ret(ABAYA, 1, 349.5, "in_stock")]), 599.5);
  assert.deepEqual(backInStock([ret(ROBE, 1, 0, "with_courier"), ret(ABAYA, 1, 0, "in_stock", "2026-11-16T00:00:00.000Z")]), [{ productId: ABAYA, quantity: 1, at: "2026-11-16T00:00:00.000Z" }]);
});

test("the order: history kept, value and courier collection less the returned piece", () => {
  const returns = [ret(ABAYA, 1, 350, "with_courier")];
  const order = site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { returns });
  assert.equal(confirmedValueOf(order), 580);
  assert.equal(confirmedValueOf({ ...order, confirmedValue: 900 }), 550, "a collected amount entered earlier also loses the returned piece");
  const [row] = mergeAllOrders([{ order, details: null }], []);
  assert.equal(row.products.reduce((sum, line) => sum + line.quantity, 0), 3, "all the pieces she ordered stay in the order");
  assert.deepEqual(row.returns, returns);
  assert.equal(row.value, 580);
  assert.equal(courierCollection(row).amount, 580);
  assert.equal(matchesChoice(row, [], { returns: true }), true);
  assert.equal(matchesChoice(row, [], { "return-open": true }), true);
  assert.equal(matchesChoice({ ...row, returns: [ret(ABAYA, 1, 350, "in_stock")] }, [], { "return-open": true }), false);
  assert.equal(matchesChoice({ ...row, returns: [] }, [], { returns: false }), true);
});

test("finance: the returned piece is neither sold nor a products cost", () => {
  const costs = { [ROBE]: { productId: ROBE, cost: 150, factory: "", updatedAt: "" }, [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const base = buildFinanceReport({ live: [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered")], old: [], costs, expenses: [] });
  const after = buildFinanceReport({ live: [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { returns: [ret(ABAYA, 1, 350, "with_customer")] })], old: [], costs, expenses: [] });
  assert.equal(base.totals.sales, 850);
  assert.equal(base.totals.productsCost, 500);
  assert.equal(after.totals.sales, 500);
  assert.equal(after.totals.productsCost, 300);
  assert.equal(after.totals.netProfit, 200);
});

test("finance: a Telegram order with a returned piece", () => {
  const order = sanitizeOldOrder({ orderId: "BM-CCCCCCCCCCCCCCCCCCC1", createdAt: "2026-11-08T10:00:00.000Z", status: "delivered", customerName: "هالة", phone: "01198765432", governorate: "الجيزة", area: "الدقي", address: "عنوان", offerName: "بدون عرض — قطع منفردة", products: [{ modelId: ABAYA, name: "عباية", size: "", color: "", quantity: 2, unitPrice: 350 }], itemsTotal: 700, shippingCost: 80, total: 780 });
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const report = buildFinanceReport({ live: [], old: [{ ...order, returns: [ret(ABAYA, 1, 350, "in_stock")] }], costs, expenses: [] });
  assert.equal(report.totals.sales, 350);
  assert.equal(report.totals.productsCost, 200);
});

test("stock: the returned piece comes back only once it reached us, from that time", () => {
  const move = (kind, quantity, at) => ({ id: `${kind}-${at}`, productId: ABAYA, kind, quantity, at, note: "" });
  const stock = (returns, moves = [move("count", 5, "2026-11-01T00:00:00.000Z")]) => buildStock({ productIds: [ABAYA], moves, live: [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { returns })], old: [], direct: [] })[0].stock;
  assert.equal(stock(undefined), 4);
  assert.equal(stock([ret(ABAYA, 1, 350, "with_customer")]), 4, "still with her: not in the stock");
  assert.equal(stock([ret(ABAYA, 1, 350, "with_courier")]), 4, "with the shipping company: not in the stock");
  assert.equal(stock([ret(ABAYA, 1, 350, "in_stock")]), 5, "back with us");
  // Counted after it came back: the count already has it.
  assert.equal(stock([ret(ABAYA, 1, 350, "in_stock", "2026-11-15T10:00:00.000Z")], [move("count", 7, "2026-11-16T00:00:00.000Z")]), 7);
  // A whole order returned: every piece back, the partial return does not count twice.
  assert.equal(buildStock({ productIds: [ABAYA], moves: [move("count", 5, "2026-11-01T00:00:00.000Z")], live: [site("BM-AAAAAAAAAAAAAAAAAAA1", "returned", { returns: [ret(ABAYA, 1, 350, "in_stock")] })], old: [], direct: [] })[0].stock, 5);
});

test("pieces analysis and the factory summary leave the returned piece out", () => {
  const order = site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { returns: [ret(ROBE, 1, 250, "with_courier")] });
  const pieces = buildPiecesReport({ live: [order], old: [], direct: [], stock: [], moves: [], from: "2026-11-01", to: "2026-11-30" });
  assert.equal(pieces.totals.sold, 2);
  assert.equal(pieces.totals.returned, 1);
  assert.equal(pieces.totals.returning, 1, "with the shipping company: still on its way back");
  assert.equal(pieces.totals.delivered, 2);
  assert.equal(goodsTotal(pieces).returning, 1);
  const home = buildPiecesReport({ live: [{ ...order, returns: [ret(ROBE, 1, 250, "in_stock")] }], old: [], direct: [], stock: [], moves: [], from: "2026-11-01", to: "2026-11-30" });
  assert.equal(home.totals.returning, 0);
  const summary = buildQuantitySummary({ live: [{ order, fits: [] }], old: [] });
  const robe = summary.products.find((row) => row.productId === ROBE);
  assert.equal(robe.pieces.delivered, 1);
});

// ── Refund or exchange, and who handled the money ──
const swapRet = (modelId, quantity, amount, swap, via = "me", state = "in_stock") => ({ ...ret(modelId, quantity, amount, state), outcome: "exchange", via, swap: { cost: null, at: "2026-11-16T10:00:00.000Z", quantity: 1, ...swap } });
const refund = (modelId, quantity, amount, via = "me", state = "in_stock") => ({ ...ret(modelId, quantity, amount, state), outcome: "refund", via });

test("sanitize: an exchange needs a store product and its price; the saved cost / time stay while the product does", () => {
  const known = (id) => id === ROBE || id === ABAYA;
  const input = (swap, extra = {}) => [{ modelId: ABAYA, quantity: 1, amount: 350, state: "in_stock", outcome: "exchange", via: "me", swap, ...extra }];
  const ok = sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: 250 }), products, undefined, NOW, makeId, known);
  assert.deepEqual(ok.returns[0].swap, { modelId: ROBE, quantity: 1, price: 250, cost: null, at: NOW.toISOString() });
  assert.equal(ok.returns[0].via, "me");
  assert.ok("error" in sanitizeReturns(input({ modelId: "bm-nothing", quantity: 1, price: 250 }), products, undefined, NOW, makeId, known), "not a store product");
  assert.ok("error" in sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: "" }), products, undefined, NOW, makeId, known), "no price");
  assert.ok("error" in sanitizeReturns(input({ modelId: ROBE, quantity: 0, price: 250 }), products, undefined, NOW, makeId, known), "no pieces");
  assert.ok("error" in sanitizeReturns(input(undefined), products, undefined, NOW, makeId, known), "no piece chosen");
  assert.ok("error" in sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: 250 }, { via: "post" }), products, undefined, NOW, makeId, known));
  assert.ok("error" in sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: 250 }, { outcome: "gift" }), products, undefined, NOW, makeId, known));
  // Saved again: same product keeps its cost and time; another product starts over.
  const saved = [{ ...ok.returns[0], swap: { ...ok.returns[0].swap, cost: 120, at: "2026-11-16T10:00:00.000Z" } }];
  const again = sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: 260 }, { id: saved[0].id }), products, saved, NOW, makeId, known);
  assert.deepEqual(again.returns[0].swap, { modelId: ROBE, quantity: 1, price: 260, cost: 120, at: "2026-11-16T10:00:00.000Z" });
  const other = sanitizeReturns(input({ modelId: ABAYA, quantity: 1, price: 350 }, { id: saved[0].id }), products, saved, NOW, makeId, known);
  assert.equal(other.returns[0].swap.cost, null);
  // A refund keeps no piece even when one is sent.
  const back = sanitizeReturns(input({ modelId: ROBE, quantity: 1, price: 250 }, { outcome: "refund" }), products, undefined, NOW, makeId, known);
  assert.equal(back.returns[0].swap, undefined);
});

test("the difference: + she pays, − she gets back; only what the store handled itself is settled directly", () => {
  assert.equal(returnDifference(refund(ABAYA, 1, 350)), -350);
  assert.equal(returnDifference(swapRet(ABAYA, 1, 350, { modelId: ROBE, price: 250 })), -100, "cheaper piece: 100 back to her");
  assert.equal(returnDifference(swapRet(ABAYA, 1, 250, { modelId: ABAYA, price: 350 })), 100, "dearer piece: she pays 100");
  const returns = [refund(ABAYA, 1, 350, "courier"), swapRet(ROBE, 1, 250, { modelId: ABAYA, price: 350 }, "me")];
  assert.equal(swapValue(returns), 350);
  assert.equal(netReturned(returns), 250, "600 back, 350 taken instead");
  assert.equal(settledDirectly(returns), 100, "only the exchange went through the store");
  assert.deepEqual(swapLines(returns), [{ modelId: ABAYA, quantity: 1, price: 350, at: "2026-11-16T10:00:00.000Z", cost: null }]);
  assert.equal(netReturned([ret(ABAYA, 1, 350, "in_stock")]), 350, "an old return: as before");
});

test("shipping company: a piece refunded by the store herself is no shipping gain", () => {
  // Paid in full at the door (930 − 80 shipping = 850 transferred), then she gave the abaya back and got 350 from the store.
  const ship = (returns) => shipmentMoney({ status: "delivered", courier: null, total: 930, value: 0, shippingCost: 80, governorate: "القاهرة", deposit: null, returns, shipment: { company: "x", tracking: "", charges: [], collected: 850, collectedAt: null } });
  const throughCourier = ship([refund(ABAYA, 1, 350, "courier")]);
  assert.equal(throughCourier.owed, 500, "the company kept her 350 at the door: it owes 500");
  assert.equal(throughCourier.extra, 350, "850 came in: counted as more than owed");
  const byMe = ship([refund(ABAYA, 1, 350, "me")]);
  assert.equal(byMe.owed, 850, "the company collected the whole order");
  assert.equal(byMe.extra, 0);
  assert.equal(byMe.remaining, 0);
  // Exchanged for a dearer piece, she paid the 100 to the courier on his second trip: the company owes it too.
  const swapCourier = ship([swapRet(ABAYA, 1, 250, { modelId: ROBE, price: 350 }, "courier")]);
  assert.equal(swapCourier.owed, 950);
  // Same, paid to the store directly: the company owes what it collected at first.
  assert.equal(ship([swapRet(ABAYA, 1, 250, { modelId: ROBE, price: 350 }, "me")]).owed, 850);
});

test("an exchange in the order, finance, stock, pieces and the invoice", () => {
  const costs = { [ROBE]: { productId: ROBE, cost: 150, factory: "", updatedAt: "" }, [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  // The abaya (350) is exchanged for a robe at 250 (saved cost 140): 100 goes back to her.
  const returns = [swapRet(ABAYA, 1, 350, { modelId: ROBE, price: 250, cost: 140 })];
  const order = site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { returns });
  assert.equal(confirmedValueOf(order), 830, "930 − 350 + 250");
  const [row] = mergeAllOrders([{ order, details: null }], []);
  assert.equal(row.value, 830);
  assert.equal(courierCollection(row).amount, 930, "the store gave the 100 back herself: the courier collected the whole order");
  const report = buildFinanceReport({ live: [order], old: [], costs, expenses: [] });
  assert.equal(report.totals.sales, 750, "500 robes + 250 robe taken instead");
  assert.equal(report.totals.productsCost, 440, "2 robes × 150 + the new robe's saved 140");
  const move = (productId, quantity) => ({ id: `count-${productId}`, productId, kind: "count", quantity, at: "2026-11-01T00:00:00.000Z", note: "" });
  const stock = buildStock({ productIds: [ROBE, ABAYA], moves: [move(ROBE, 10), move(ABAYA, 5)], live: [order], old: [], direct: [] });
  assert.equal(stock.find((item) => item.productId === ROBE).stock, 7, "2 ordered + 1 taken instead");
  assert.equal(stock.find((item) => item.productId === ABAYA).stock, 5, "the abaya came back");
  const pieces = buildPiecesReport({ live: [order], old: [], direct: [], stock: [], moves: [], from: "2026-11-01", to: "2026-11-30" });
  assert.equal(pieces.totals.sold, 3);
  const invoice = bmInvoice(row);
  assert.equal(invoice.lines.at(-1).detail, "قطعة بديلة");
  assert.equal(invoice.lines.at(-1).total, 250);
  assert.deepEqual(invoice.rows.slice(-3).map((item) => [item.label, item.amount]), [["قطع مرتجعة", 350], ["قطع بديلة", 250], ["المتبقي", 830]]);
});
