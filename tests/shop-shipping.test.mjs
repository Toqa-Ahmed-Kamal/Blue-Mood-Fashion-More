// Shipping companies of a store other than Blue Mood: the shipping box on an order, and what each company owes.
import assert from "node:assert/strict";
import test from "node:test";
import { applyOrderChange, parseOrderChange } from "../lib/shop-order-tools.ts";
import { moneyReport } from "../lib/shop-money.ts";
import { shopCompanyTotals, shopShipmentMoney } from "../lib/shop-shipping.ts";

const NOW = new Date("2026-12-14T10:00:00Z");
const line = { productId: "p1", size: "M", color: "", quantity: 2, name: "بلوزة", price: 300, cost: 150, image: null };
const order = (extra = {}) => ({ number: 1001, createdAt: "2026-12-10T10:00:00Z", updatedAt: "2026-12-10T10:00:00Z", status: "shipped", lines: [line], subtotal: 600, shippingFee: 60, total: 660, governorate: "القاهرة", sealed: "x", ...extra });
const box = (extra = {}) => ({ company: "بوسطة", tracking: "BX1", charges: [], collected: null, collectedAt: null, ...extra });

test("the shipping box is saved on the order and removed with null", () => {
  const change = parseOrderChange({ shipment: { company: " بوسطة ", tracking: "BX1", charges: [{ kind: "weight", amount: 25, note: "" }], collected: null } });
  assert.equal(change.kind, "shipment");
  const result = applyOrderChange(order(), change, NOW);
  assert.equal(result.order.shipment.company, "بوسطة");
  assert.equal(result.order.shipment.charges[0].amount, 25);
  assert.deepEqual(result.give, []);
  assert.deepEqual(result.take, []);
  const removed = applyOrderChange(result.order, parseOrderChange({ shipment: null }), NOW);
  assert.equal(removed.order.shipment, undefined);
});

test("a bad box is refused, and exchange trips are never stored for a store", () => {
  assert.ok("error" in applyOrderChange(order(), { kind: "shipment", raw: { company: "x", charges: [{ kind: "weight", amount: -3 }] } }, NOW));
  const result = applyOrderChange(order(), { kind: "shipment", raw: { company: "بوسطة", trips: [{ stage: "delivered", feeBy: "me", fee: 10 }] } }, NOW);
  assert.equal(result.order.shipment.trips, undefined);
});

test("money with the company: on the way, delivered, cancelled with a charge, own delivery", () => {
  assert.deepEqual(
    { owed: shopShipmentMoney(order({ shipment: box() })).owed, expected: shopShipmentMoney(order({ shipment: box() })).expected },
    { owed: null, expected: 600 },
  );
  const delivered = shopShipmentMoney(order({ status: "delivered", deposit: { amount: 100, at: "" }, shipment: box({ charges: [{ id: "c1", kind: "weight", amount: 20, note: "", at: "" }], collected: 400 }) }));
  // collects 660 − 100 deposit = 560; keeps 60 shipping and 20 charges: owes 480, paid 400 → 80 left.
  assert.equal(delivered.collection, 560);
  assert.equal(delivered.owed, 480);
  assert.equal(delivered.remaining, 80);
  const cancelled = shopShipmentMoney(order({ status: "cancelled", shipment: box({ charges: [{ id: "c2", kind: "return", amount: 45, note: "", at: "" }] }) }));
  assert.equal(cancelled.owed, -45);
  assert.equal(cancelled.remaining, -45);
  const own = shopShipmentMoney(order({ status: "delivered", shipment: box({ company: "مندوبنا", self: true }) }));
  assert.equal(own.owed, 660);
});

test("totals per company keep companies apart and skip orders without a box", () => {
  const totals = shopCompanyTotals([
    order({ number: 1, status: "delivered", shipment: box({ collected: 600 }) }),
    order({ number: 2, status: "shipped", shipment: box() }),
    order({ number: 3, status: "delivered", shipment: box({ company: "J&T", collected: 500 }) }),
    order({ number: 4, status: "delivered" }),
  ]);
  const bosta = totals.find((row) => row.company === "بوسطة");
  assert.equal(bosta.orders, 2);
  assert.equal(bosta.onTheWay, 600);
  assert.equal(bosta.owed, 600);
  assert.equal(bosta.remaining, 0);
  const jt = totals.find((row) => row.company === "J&T");
  assert.equal(jt.remaining, 100);
  assert.equal(totals.length, 2);
});

test("the company's extra charges come off the period's net profit", () => {
  const report = moneyReport([order({ status: "delivered", shipment: box({ charges: [{ id: "c1", kind: "weight", amount: 30, note: "", at: "" }] }) }), order({ status: "cancelled", shipment: box({ charges: [{ id: "c2", kind: "return", amount: 40, note: "", at: "" }] }) })], [], "2026-12-01", "2026-12-31");
  assert.equal(report.shippingCharges, 70);
  assert.equal(report.gross, 300);
  assert.equal(report.net, 230);
});
