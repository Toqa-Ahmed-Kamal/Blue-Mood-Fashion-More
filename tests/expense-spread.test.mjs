// Expenses spread over the orders of days the owner picks (from day … to day …), not by month.
// Expenses saved before this existed (no days) keep their own month, so old numbers do not move.
import test from "node:test";
import assert from "node:assert/strict";

import { setPriceClock } from "../lib/site-data.ts";

setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

const { buildFinanceReport, expenseSpreadOf, monthBounds, orderFinance, sanitizeExpense } = await import("../lib/finance.ts");

const ABAYA = "bm-abaya-002";
const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
const NOW = new Date("2026-12-03T10:00:00.000Z");
// Every order: 2 pieces.
const order = (orderId, day, status = "delivered") => ({ orderId, createdAt: `${day}T10:00:00.000Z`, day, subtotal: 700, shippingCost: 80, total: 780, governorate: "القاهرة", offerName: "بدون عرض — قطع منفردة", products: [{ modelId: ABAYA, category: "abayas", quantity: 2, fit: "" }], firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: `${day}T12:00:00.000Z`, confirmedValue: null, soldAt: status === "submitted" ? null : `${day}T12:00:00.000Z` });
const expense = (amount, date, spread) => sanitizeExpense({ name: "إعلان", category: "ads", amount, date, ...(spread ? { spreadFrom: spread[0], spreadTo: spread[1] } : {}) }, `e-${amount}-${date}`, NOW);
const shares = (live, expenses) => Object.fromEntries(Object.entries(orderFinance({ live, old: [], costs, expenses })).map(([id, money]) => [id, money.expenseShare]));

test("an expense keeps the days it is spread over; both days or none; start before end; a year at most", () => {
  const ok = expense(300, "2026-11-30", ["2026-11-25", "2026-12-05"]);
  assert.deepEqual([ok.spreadFrom, ok.spreadTo], ["2026-11-25", "2026-12-05"]);
  assert.equal(sanitizeExpense({ name: "x", category: "ads", amount: 1, date: "2026-11-30", spreadFrom: "2026-11-25" }, "e", NOW), null, "one day alone");
  assert.equal(expense(1, "2026-11-30", ["2026-12-05", "2026-11-25"]), null, "end before start");
  assert.equal(expense(1, "2026-11-30", ["2026-01-01", "2027-01-02"]), null, "longer than a year");
  const old = expense(300, "2026-11-05");
  assert.equal("spreadFrom" in old, false, "no days given: stored as before");
  assert.deepEqual(expenseSpreadOf(old), { from: "2026-11-01", to: "2026-11-30" }, "an old expense keeps its month");
  assert.deepEqual(monthBounds("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
});

test("an old expense (no days) still spreads over its own month: the numbers do not move", () => {
  const live = [order("BM-A", "2026-11-10"), order("BM-B", "2026-12-02")];
  assert.deepEqual(shares(live, [expense(300, "2026-11-05")]), { "BM-A": 300, "BM-B": 0 });
});

test("an expense spreads over the orders of the days she picked, across months, and nothing outside them", () => {
  // 400 spread from 25 Nov to 5 Dec: C (28 Nov) and B (2 Dec) carry it; A (10 Nov) and D (6 Dec) do not.
  const live = [order("BM-A", "2026-11-10"), order("BM-C", "2026-11-28"), order("BM-B", "2026-12-02"), order("BM-D", "2026-12-06")];
  const result = shares(live, [expense(400, "2026-11-30", ["2026-11-25", "2026-12-05"])]);
  assert.deepEqual(result, { "BM-A": 0, "BM-C": 200, "BM-B": 200, "BM-D": 0 });
  const money = orderFinance({ live, old: [], costs, expenses: [expense(400, "2026-11-30", ["2026-11-25", "2026-12-05"])] });
  assert.equal(money["BM-A"].spreads, 0, "no expense covers A's day");
  assert.equal(money["BM-C"].spreads, 1);
});

test("two expenses over overlapping days add up per order; each one is spread over its own days only", () => {
  const live = [order("BM-A", "2026-11-10"), order("BM-B", "2026-11-20")];
  // 100 over 1–30 Nov (A and B: 50 each) + 60 over 15–30 Nov (B only).
  assert.deepEqual(shares(live, [expense(100, "2026-11-01", ["2026-11-01", "2026-11-30"]), expense(60, "2026-11-15", ["2026-11-15", "2026-11-30"])]), { "BM-A": 50, "BM-B": 110 });
});

test("a waiting order is counted as if the waiting orders of those days were confirmed with it; cancelled orders carry nothing", () => {
  const live = [order("BM-A", "2026-11-10"), order("BM-P", "2026-11-11", "submitted"), order("BM-X", "2026-11-12", "cancelled")];
  const result = shares(live, [expense(300, "2026-11-10", ["2026-11-01", "2026-11-30"])]);
  assert.equal(result["BM-A"], 300, "the sold order carries it all");
  assert.equal(result["BM-P"], 150, "expected share once confirmed: 300 over 4 pieces × 2");
  assert.equal(result["BM-X"], undefined);
});

test("the report still counts each expense once, on its own date; only the per-order share follows the days", () => {
  const live = [order("BM-A", "2026-11-10"), order("BM-B", "2026-12-02")];
  const expenses = [expense(400, "2026-11-30", ["2026-11-25", "2026-12-05"])];
  const november = buildFinanceReport({ live, old: [], costs, expenses, from: "2026-11-01", to: "2026-11-30" });
  assert.equal(november.totals.expenses, 400);
  const b = buildFinanceReport({ live, old: [], costs, expenses }).orders.find((row) => row.orderId === "BM-B");
  assert.equal(b.expenseShare, 400, "B is the only order in the days, so it carries the whole 400");
});

test("an order says which of its products have no factory price (to type it from the order card)", () => {
  const live = [order("BM-A", "2026-11-10")];
  assert.deepEqual(orderFinance({ live, old: [], costs: {}, expenses: [] })["BM-A"].missingProducts, [ABAYA]);
  const priced = orderFinance({ live, old: [], costs, expenses: [] })["BM-A"];
  assert.deepEqual([priced.missingProducts, priced.costState, priced.productsCost], [[], "estimated", 400]);
});