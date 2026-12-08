import test from "node:test";
import assert from "node:assert/strict";
import { setPriceClock } from "../lib/site-data.ts";

setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

import { mergeAllOrders } from "../lib/all-orders.ts";
import { orderFinance } from "../lib/finance.ts";
import { companyTotals, knownCompanies, sanitizeShipment, sanitizeTransfer, shipEntries, shipmentMoney, transferredByOrder, tripKey, tripMoney, tripsTotals } from "../lib/shipment.ts";

const ABAYA = "bm-abaya-002";
const products = [{ modelId: ABAYA, category: "abayas", quantity: 2, fit: "" }];
const A = "BM-AAAAAAAAAAAAAAAAAAA1";
const NOW = new Date("2026-12-08T10:00:00.000Z");
let next = 0;
const makeId = () => `ctrip${++next}`;
const site = (status, extra = {}) => ({ orderId: A, createdAt: "2026-11-10T10:00:00.000Z", day: "2026-11-10", subtotal: 700, shippingCost: 80, total: 780, governorate: "القاهرة", offerName: "بدون عرض — قطع منفردة", products, firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: "2026-11-10T12:00:00.000Z", confirmedValue: null, soldAt: "2026-11-10T12:00:00.000Z", ...extra });
const row = (order) => mergeAllOrders([{ order, details: null }], [])[0];
// One abaya (350) exchanged for a piece of 450 → she pays 100 more, through the shipping company.
const swap = { id: "rswap0001", modelId: ABAYA, quantity: 1, amount: 350, state: "in_stock", at: "2026-11-15T10:00:00.000Z", stateAt: "2026-11-15T10:00:00.000Z", note: "", outcome: "exchange", via: "courier", swap: { modelId: "bm-winter-pajama-045", quantity: 1, price: 450, cost: 200, at: "2026-11-15T10:00:00.000Z" } };
const trip = (extra = {}) => ({ id: "tabcde12345", company: "J&T", tracking: "", stage: "delivered", fee: 60, feeBy: "customer", returnIds: [swap.id], charges: [], collected: null, collectedAt: null, note: "", at: "2026-11-15T10:00:00.000Z", ...extra });
const box = (extra = {}) => ({ company: "بوسطة", tracking: "", charges: [], collected: 700, collectedAt: "2026-11-11T10:00:00.000Z", ...extra });

test("sanitize: trips kept when not sent, checked when sent, one piece on one trip only", () => {
  const first = sanitizeShipment({ company: "بوسطة", collected: 700, trips: [{ company: " J&T ", stage: "with-courier", fee: 60, feeBy: "customer", returnIds: [swap.id], charges: [{ kind: "weight", amount: 15 }], collected: null }] }, undefined, NOW, makeId).shipment;
  assert.equal(first.trips.length, 1);
  const saved = first.trips[0];
  assert.match(saved.id, /^t[\da-z]+$/);
  assert.equal(saved.company, "J&T");
  assert.equal(saved.charges[0].amount, 15);
  // The other windows save the box without trips: they stay.
  assert.deepEqual(sanitizeShipment({ company: "بوسطة", collected: 700 }, first, NOW, makeId).shipment.trips, first.trips);
  // Editing keeps its id and time.
  const edited = sanitizeShipment({ company: "بوسطة", collected: 700, trips: [{ ...saved, stage: "delivered", collected: 100 }] }, first, new Date("2026-12-09T10:00:00Z"), makeId).shipment.trips[0];
  assert.equal(edited.id, saved.id);
  assert.equal(edited.at, saved.at);
  assert.equal(edited.collected, 100);
  // Cleared with an empty list.
  assert.equal(sanitizeShipment({ company: "بوسطة", collected: 700, trips: [] }, first, NOW, makeId).shipment.trips, undefined);
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [{ stage: "nope", fee: 0, feeBy: "me" }] }, undefined, NOW, makeId));
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: -1, feeBy: "me" }] }, undefined, NOW, makeId));
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: 10 }] }, undefined, NOW, makeId), "who paid the shipping");
  // Split: her part is kept, and needed, and not more than the whole shipping.
  assert.equal(sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: 60, feeBy: "split", customerShare: 20 }] }, undefined, NOW, makeId).shipment.trips[0].customerShare, 20);
  assert.equal(sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: 60, feeBy: "me", customerShare: 20 }] }, undefined, NOW, makeId).shipment.trips[0].customerShare, undefined);
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: 60, feeBy: "split" }] }, undefined, NOW, makeId), "her part is needed");
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [{ stage: "delivered", fee: 60, feeBy: "split", customerShare: 70 }] }, undefined, NOW, makeId), "more than the shipping");
  const twice = { stage: "delivered", fee: 0, feeBy: "me", returnIds: [swap.id] };
  assert.ok("error" in sanitizeShipment({ company: "x", trips: [twice, twice] }, undefined, NOW, makeId), "same piece on two trips");
});

test("the first delivery is not touched by the pieces the trip carries; the trip collects the difference", () => {
  const without = row(site("delivered", { returns: [swap], shipment: box() }));
  assert.equal(shipmentMoney(without).owed, 800, "no trip: the difference is on the first delivery (as before)");
  const order = row(site("delivered", { returns: [swap], shipment: box({ trips: [trip()] }) }));
  const first = shipmentMoney(order);
  assert.equal(first.owed, 700);
  assert.equal(first.remaining, 0, "the first delivery was paid in full");
  // She paid 100 difference + 60 shipping; the company keeps 60 → owes 100.
  const money = tripMoney(order, trip());
  assert.equal(money.difference, 100);
  assert.equal(money.collection, 160);
  assert.equal(money.owed, 100);
  assert.equal(money.cost, 0, "she paid the shipping");
  // The store pays the shipping: collected 100, company keeps 60 → owes 40; 60 is a cost on the order.
  const mine = tripMoney(order, trip({ feeBy: "me" }));
  assert.equal(mine.collection, 100);
  assert.equal(mine.owed, 40);
  assert.equal(mine.cost, 60);
  // Split: she paid 20 of the 60, the store 40 → collected 100 + 20, owes 120 − 60 = 60; 40 is a cost on the order.
  const split = tripMoney(order, trip({ feeBy: "split", customerShare: 20 }));
  assert.equal(split.collection, 120);
  assert.equal(split.owed, 60);
  assert.equal(split.cost, 40);
  // Still on the way: nothing owed yet.
  assert.equal(tripMoney(order, trip({ stage: "with-courier" })).owed, null);
  // Came back (no exchange): nothing collected, the company keeps the shipping and charges → owed below zero, a cost.
  const back = tripMoney(order, trip({ stage: "returned", charges: [{ id: "c1", kind: "return", amount: 20, note: "", at: "" }] }));
  assert.equal(back.collection, 0);
  assert.equal(back.owed, -80);
  assert.equal(back.cost, 80);
  // She gets money back (a cheaper piece): the courier pays her, the store owes the company.
  const cheaper = { ...swap, swap: { ...swap.swap, price: 250 } };
  const refundOrder = row(site("delivered", { returns: [cheaper], shipment: box({ trips: [trip({ feeBy: "me" })] }) }));
  assert.equal(tripMoney(refundOrder, trip({ feeBy: "me" })).owed, -160);
  // A difference she paid the store directly is not collected on the trip.
  const direct = row(site("delivered", { returns: [{ ...swap, via: "me" }], shipment: box({ trips: [trip()] }) }));
  assert.equal(tripMoney(direct, trip()).collection, 60);
});

test("company page: the trip is a line of its own under its company; transfers paid to it by its key", () => {
  const order = row(site("delivered", { returns: [swap], shipment: box({ trips: [trip({ collected: 50 })] }) }));
  const entries = shipEntries(order);
  assert.deepEqual(entries.map((entry) => [entry.key, entry.company]), [[A, "بوسطة"], [tripKey(A, "tabcde12345"), "J&T"]]);
  const totals = companyTotals([order]);
  const bosta = totals.find((item) => item.company === "بوسطة");
  const jt = totals.find((item) => item.company === "J&T");
  assert.equal(bosta.owed, 700);
  assert.equal(bosta.remaining, 0);
  assert.equal(jt.orders, 1);
  assert.equal(jt.owed, 100);
  assert.equal(jt.remaining, 50);
  assert.deepEqual(knownCompanies([order]).toSorted(), ["J&T", "بوسطة"].toSorted());
  // A transfer paying the trip's other 50 (by its key).
  const key = tripKey(A, "tabcde12345");
  const paid = transferredByOrder([sanitizeTransfer({ company: "J&T", amount: 50, date: "2026-12-08", allocations: [{ orderId: key, amount: 50 }] }, "t1", NOW)]);
  const withLedger = { ...order, tripLedger: { tabcde12345: { transferred: paid[key], charges: 0 } } };
  assert.equal(companyTotals([withLedger]).find((item) => item.company === "J&T").remaining, 0);
});

test("profit: the trip's cost comes off the order, its gain is added; nothing when she paid the shipping", () => {
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const profit = (shipment) => orderFinance({ live: [site("delivered", { returns: [swap], shipment })], old: [], costs, expenses: [] })[A];
  const base = profit(box());
  const paidByHer = profit(box({ trips: [trip({ collected: 100 })] }));
  assert.equal(paidByHer.courierCharges, base.courierCharges);
  assert.equal(paidByHer.netProfit, base.netProfit);
  const paidByMe = profit(box({ trips: [trip({ feeBy: "me", collected: 40 })] }));
  assert.equal(paidByMe.courierCharges, base.courierCharges + 60);
  assert.equal(paidByMe.netProfit, base.netProfit - 60);
  const split = profit(box({ trips: [trip({ feeBy: "split", customerShare: 20, collected: 60 })] }));
  assert.equal(split.netProfit, base.netProfit - 40, "only the store's part of the shipping");
  // The company paid 30 more than the trip owed: gain.
  const over = profit(box({ trips: [trip({ collected: 130 })] }));
  assert.equal(over.shippingGain, base.shippingGain + 30);
  assert.deepEqual(tripsTotals({ orderId: A, returns: [swap], shipment: box({ trips: [trip({ feeBy: "me", collected: 40 })] }) }), { cost: 60, gain: 0 });
});
