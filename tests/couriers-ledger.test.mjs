// Shipping companies' ledger (transfers, company charges) — rules, storage and money, as they behave today.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { setPriceClock } from "../lib/site-data.ts";

setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

// In-memory Upstash pipeline for the storage tests (hashes only), with a switch to make a request fail.
const hashes = new Map();
let failNext = false;
process.env.KV_REST_API_URL = "https://memory.redis.test";
process.env.KV_REST_API_TOKEN = "w";
process.env.KV_REST_API_READ_ONLY_TOKEN = "r";
globalThis.fetch = async (url, init) => {
  if (failNext) {
    failNext = false;
    throw new Error("network down");
  }
  const results = JSON.parse(init.body).map(([name, key, ...args]) => {
    const hash = hashes.get(key) ?? new Map();
    hashes.set(key, hash);
    switch (name) {
      case "HSET": { let added = 0; for (let i = 0; i < args.length; i += 2) { added += hash.has(args[i]) ? 0 : 1; hash.set(args[i], args[i + 1]); } return { result: added }; }
      case "HSETNX": return { result: hash.has(args[0]) ? 0 : (hash.set(args[0], args[1]), 1) };
      case "HGET": return { result: hash.get(args[0]) ?? null };
      case "HDEL": return { result: hash.delete(args[0]) ? 1 : 0 };
      case "HGETALL": return { result: [...hash.entries()].flat() };
      default: throw new Error(`unsupported ${name}`);
    }
  });
  return new Response(JSON.stringify(results), { status: 200 });
};

const { mergeAllOrders } = await import("../lib/all-orders.ts");
const { buildFinanceReport, orderFinance } = await import("../lib/finance.ts");
const { companyTotals, ledgerEffects, sanitizeCompanyCharge, sanitizeTransfer, shipmentMoney, transferredByOrder } = await import("../lib/shipment.ts");
const couriers = await import("../lib/couriers-store.ts");
const { BM_STORE_ID } = await import("../lib/store-keys.ts");
// Every store function takes the store first; these tests run on Blue Mood.
const store = Object.fromEntries(Object.entries(couriers).map(([name, fn]) => [name, (...args) => fn(BM_STORE_ID, ...args)]));

const ABAYA = "bm-abaya-002";
const products = [{ modelId: ABAYA, category: "abayas", quantity: 2, fit: "" }];
const site = (orderId, status, extra = {}) => ({ orderId, createdAt: "2026-11-10T10:00:00.000Z", day: "2026-11-10", subtotal: 700, shippingCost: 80, total: 780, governorate: "القاهرة", offerName: "بدون عرض — قطع منفردة", products, firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: "2026-11-10T12:00:00.000Z", confirmedValue: null, soldAt: "2026-11-10T12:00:00.000Z", ...extra });
const row = (order) => mergeAllOrders([{ order, details: null }], [])[0];
const box = (extra = {}) => ({ company: "بوسطة", tracking: "", charges: [], collected: null, collectedAt: null, ...extra });
const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
const NOW = new Date("2026-11-29T10:00:00.000Z");
const A = "BM-AAAAAAAAAAAAAAAAAAA1";
const B = "BM-AAAAAAAAAAAAAAAAAAA2";
const C = "BM-AAAAAAAAAAAAAAAAAAA3";
const transfer = (id, allocations, amount = allocations.reduce((s, a) => s + a.amount, 0)) => sanitizeTransfer({ company: "بوسطة", amount, date: "2026-11-29", allocations }, id, NOW);

test("typed amount + transfers are added once (never counted twice)", () => {
  const order = row(site(A, "delivered", { shipment: box({ collected: 300 }) }));
  const paid = transferredByOrder([transfer("t1", [{ orderId: A, amount: 400 }])]);
  const value = shipmentMoney({ ...order, transferred: paid[A] });
  assert.equal(value.manualCollected, 300);
  assert.equal(value.transferred, 400);
  assert.equal(value.collected, 700, "300 typed + 400 transferred, once each");
  assert.equal(value.remaining, 0);
  const [company] = companyTotals([{ ...order, transferred: paid[A] }]);
  assert.equal(company.collected, 700, "the company total counts it once too");
  // The same order in two transfers: both shares counted, each once.
  assert.deepEqual(transferredByOrder([transfer("t1", [{ orderId: A, amount: 400 }]), transfer("t2", [{ orderId: A, amount: 100 }])]), { [A]: 500 });
});

test("typed amount above what is owed: confirmed first in the table (as in the transfer window); cancel saves nothing", () => {
  const order = row(site(A, "delivered", { shipment: box({ collected: 700 }) }));
  // The rule itself: 700 typed + 700 transferred on 700 owed = 700 extra (counted as gain once confirmed).
  assert.equal(shipmentMoney({ ...order, transferred: 700 }).extra, 700);
  const ui = readFileSync(new URL("../components/admin/order-shipment.tsx", import.meta.url), "utf8");
  const cell = ui.slice(ui.indexOf("function CollectedCell"), ui.indexOf("function LedgerLists"));
  assert.match(cell, /const extra = stage === "delivered" && owed !== null \? round2\(\(value \?\? 0\) \+ transferred - Math\.max\(owed, 0\)\) : 0;/);
  assert.match(cell, /if \(!window\.confirm\(text\)\) \{\s*setDraft\(initial\);\s*return;/, "cancel: back to the old value, nothing saved");
  assert.ok(cell.indexOf("window.confirm") < cell.indexOf("saveShipment("), "the question comes before the save");
});

test("an order returned after it was paid by a transfer: the payment is due back to the company, profit unchanged", () => {
  const delivered = row(site(A, "delivered", { shipment: box() }));
  assert.equal(shipmentMoney({ ...delivered, transferred: 700 }).remaining, 0);
  const returned = shipmentMoney({ ...row(site(A, "returned", { shipment: box() })), transferred: 700 });
  assert.equal(returned.extra, 0, "never a gain");
  assert.equal(returned.remaining, -700, "700 due to the company");
  const before = buildFinanceReport({ live: [site(A, "returned", { shipment: box() })], old: [], costs, expenses: [] });
  const after = buildFinanceReport({ live: [site(A, "returned", { shipment: box() })], old: [], costs, expenses: [], transferred: { [A]: 700 } });
  assert.equal(after.totals.netProfit, before.totals.netProfit, "the period's profit does not move");
  assert.equal(after.totals.shippingGain, 0);
  const [company] = companyTotals([{ ...row(site(A, "returned", { shipment: box() })), transferred: 700 }]);
  assert.equal(company.remaining, -700);
  assert.equal(company.extra, 0);
  // With a return charge too: due to the company = the payment + the charge.
  const charged = shipmentMoney({ ...row(site(A, "returned", { shipment: box({ charges: [{ id: "r", kind: "return", amount: 60, note: "", at: "" }] }) })), transferred: 700 });
  assert.equal(charged.remaining, -760);
});

test("a cancelled order paid by a transfer stays in the company's balance as due back", () => {
  const cancelled = { ...row(site(A, "cancelled", { shipment: box() })), transferred: 700 };
  const value = shipmentMoney(cancelled);
  assert.equal(value.owed, 0);
  assert.equal(value.remaining, -700);
  assert.equal(value.extra, 0);
  const [company] = companyTotals([cancelled]);
  assert.equal(company.remaining, -700);
  assert.equal(company.collected, 700);
  // A cancelled order nobody paid or charged stays out of the balance as before.
  assert.equal(shipmentMoney(row(site(B, "cancelled", { shipment: box() }))).owed, null);
});

test("a transfer is one record: saving twice at once keeps both, nothing lost", async () => {
  hashes.clear();
  const first = transfer("11111111-1111-4111-8111-111111111111", [{ orderId: A, amount: 300 }]);
  const second = transfer("22222222-2222-4222-8222-222222222222", [{ orderId: B, amount: 200 }]);
  await Promise.all([store.saveCourierTransfer(first), store.saveCourierTransfer(second)]);
  const { transfers } = await store.loadCourierLedger();
  assert.equal(transfers.length, 2);
  assert.deepEqual(transferredByOrder(transfers), { [A]: 300, [B]: 200 });
});

test("a double click (or a retry) on save makes ONE transfer: one ID per window, saved with HSETNX", async () => {
  hashes.clear();
  const body = { company: "بوسطة", amount: 300, date: "2026-11-29", allocations: [{ orderId: A, amount: 300 }] };
  const id = "77777777-7777-4777-8777-777777777777";
  const [first, second] = await Promise.all([
    store.saveCourierTransferOnce(sanitizeTransfer(body, id, NOW)),
    store.saveCourierTransferOnce(sanitizeTransfer(body, id, NOW)),
  ]);
  assert.equal([first.created, second.created].filter(Boolean).length, 1, "exactly one of the two saved it");
  const { transfers } = await store.loadCourierLedger();
  assert.equal(transfers.length, 1);
  assert.deepEqual(transferredByOrder(transfers), { [A]: 300 }, "the order is paid once, not twice");
  // The route takes the ID from the window and uses the save-once call; the window locks on the first click.
  const route = readFileSync(new URL("../app/api/admin/couriers/transfers/route.ts", import.meta.url), "utf8");
  assert.match(route, /sanitizeTransfer\(body, body\.id\.toLowerCase\(\), new Date\(\)\)/);
  assert.match(route, /saveCourierTransferOnce\(storeOf\(request\), transfer\)/);
  const ui = readFileSync(new URL("../components/admin/order-shipment.tsx", import.meta.url), "utf8");
  assert.match(ui, /const transferId = useRef\(crypto\.randomUUID\(\)\);/);
  assert.match(ui, /if \(busy\.current\) return;\s*busy\.current = true;/);
  assert.match(ui, /disabled=\{saving \|\| open\.length === 0\}/, "the button is disabled while saving");
});

test("a failure while saving leaves nothing half-applied (the transfer is one write; orders are never written)", async () => {
  hashes.clear();
  failNext = true;
  await assert.rejects(store.saveCourierTransfer(transfer("33333333-3333-4333-8333-333333333333", [{ orderId: A, amount: 300 }, { orderId: B, amount: 200 }])));
  const { transfers } = await store.loadCourierLedger();
  assert.equal(transfers.length, 0, "no transfer stored");
  assert.deepEqual(transferredByOrder(transfers), {}, "no order got a share");
  // The route never writes the orders themselves (only the transfer record):
  const route = readFileSync(new URL("../app/api/admin/couriers/transfers/route.ts", import.meta.url), "utf8");
  assert.ok(!/setOrderShipment|updateOldOrder|saveShipment/.test(route));
});

test("deleting a transfer removes only its shares; typed amounts and older amounts stay", async () => {
  hashes.clear();
  const t1 = transfer("44444444-4444-4444-8444-444444444444", [{ orderId: A, amount: 300 }]);
  const t2 = transfer("55555555-5555-4555-8555-555555555555", [{ orderId: A, amount: 100 }, { orderId: B, amount: 50 }]);
  await store.saveCourierTransfer(t1);
  await store.saveCourierTransfer(t2);
  const order = row(site(A, "delivered", { shipment: box({ collected: 200, collectedAt: "2026-11-01T10:00:00.000Z" }) }));
  const before = shipmentMoney({ ...order, transferred: transferredByOrder((await store.loadCourierLedger()).transfers)[A] });
  assert.equal(before.collected, 600);
  assert.equal(await store.deleteCourierTransfer(t1.id), true);
  const after = shipmentMoney({ ...order, transferred: transferredByOrder((await store.loadCourierLedger()).transfers)[A] });
  assert.equal(after.collected, 300, "only t1's 300 came off");
  assert.equal(after.manualCollected, 200, "the typed amount is untouched");
  assert.equal(order.shipment.collectedAt, "2026-11-01T10:00:00.000Z", "the order record itself was never written");
  // An order with an amount recorded before transfers existed reads exactly as before.
  const old = row(site(B, "delivered", { shipment: box({ collected: 650 }) }));
  assert.equal(shipmentMoney(old).collected, 650);
  assert.equal(shipmentMoney(old).remaining, 50);
});

test("a company charge comes off the net profit once (not per order, not twice)", () => {
  const charge = sanitizeCompanyCharge({ company: "بوسطة", kind: "fee", amount: 150, date: "2026-11-15" }, "k1", NOW);
  const live = [site(A, "delivered", { shipment: box({ collected: 700 }) }), site(B, "delivered", { shipment: box({ collected: 700 }) })];
  const without = buildFinanceReport({ live, old: [], costs, expenses: [] });
  const withCharge = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: [charge], from: "2026-11-01", to: "2026-11-30" });
  assert.equal(withCharge.totals.netProfit, without.totals.netProfit - 150, "exactly once");
  assert.equal(withCharge.totals.courierCharges, 150);
  assert.deepEqual(withCharge.orders.map((o) => o.netProfit), without.orders.map((o) => o.netProfit), "no order carries it");
  const perOrder = orderFinance({ live, old: [], costs, expenses: [] });
  assert.equal(perOrder[A].netProfit + perOrder[B].netProfit, without.totals.netProfit, "the order cards never include it");
});

test("transfers and company charges: every API is behind the money permission", () => {
  for (const path of ["ledger/route.ts", "transfers/route.ts", "transfers/[transferId]/route.ts", "charges/route.ts", "charges/[chargeId]/route.ts"]) {
    const text = readFileSync(new URL(`../app/api/admin/couriers/${path}`, import.meta.url), "utf8");
    assert.match(text, /dashboardDenied\(request, \["money"\]\)/, path);
    assert.ok(!/\["orders"\]/.test(text), `${path} has no orders-only gate`);
  }
  // Shipment tracking (the companies table) stays with "orders".
  const companies = readFileSync(new URL("../app/api/admin/couriers/route.ts", import.meta.url), "utf8");
  assert.match(companies, /dashboardDenied\(request, \["orders"\]\)/);
  // The orders list sends each order's transfers only with "money".
  const allOrders = readFileSync(new URL("../app/api/admin/all-orders/route.ts", import.meta.url), "utf8");
  assert.match(allOrders, /showMoney && transferred\[order\.orderId\]/);
});

// ── Second round of cases (owner's list) ─────────────────────────────────────

// Orders with the ledger applied, as the APIs send them (transferred + charges entered as deductions).
const withLedger = (order, effects) => ({ ...order, transferred: effects.transferred[order.orderId] ?? 0, ledgerCharges: effects.orderCharges[order.orderId] ?? 0 });
const FEE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("the company takes back what it is owed from a later transfer: orders − deductions = what came in, and everything closes", () => {
  // A: paid 700 by t1, then charged 20 overweight. B: paid 300 by t1, then returned. A 100 fee on the company.
  // t2 pays C (700) and keeps 20 (A) + 300 (B) + 100 (fee): 280 came in.
  const fee = sanitizeCompanyCharge({ company: "بوسطة", kind: "fee", amount: 100, date: "2026-11-20" }, FEE_ID, NOW);
  const t1 = transfer("11111111-1111-4111-8111-111111111111", [{ orderId: A, amount: 700 }, { orderId: B, amount: 300 }]);
  const t2 = sanitizeTransfer({ company: "بوسطة", amount: 280, date: "2026-11-29", allocations: [{ orderId: C, amount: 700 }], deductions: [
    { kind: "due", orderId: A, amount: 20 },
    { kind: "due", orderId: B, amount: 300 },
    { kind: "charge", chargeId: FEE_ID, amount: 100 },
  ] }, "22222222-2222-4222-8222-222222222222", NOW);
  assert.ok(!("error" in t2), JSON.stringify(t2));
  const charged = box({ charges: [{ id: "c1", kind: "weight", amount: 20, note: "", at: "" }] });
  const live = [site(A, "delivered", { shipment: charged }), site(B, "returned", { shipment: box() }), site(C, "delivered", { shipment: box() })];
  const effects = ledgerEffects({ transfers: [t1, t2], charges: [fee] });
  const [a, b, c] = live.map((order) => shipmentMoney(withLedger(row(order), effects)));
  assert.deepEqual([a.remaining, a.extra], [0, 0], "A: the 20 is a cost, not a gain, and nothing is left");
  assert.deepEqual([b.remaining, b.collected ?? 0], [0, 0], "B: the 300 went back to the company");
  assert.equal(c.remaining, 0);
  const [company] = companyTotals(live.map((order) => withLedger(row(order), effects)), effects.companyCharges, effects.settled);
  assert.equal(company.remaining, 0, "nothing open with the company");
  assert.equal(company.collected, 1280, "what really came in: 1000 (t1) + 280 (t2)");
  assert.ok(effects.closed.has(FEE_ID), "the fee is closed (offered no more)");
  // Money: −20 (A's charge) −100 (fee), no gain.
  const report = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: effects.companyCharges, transferred: effects.transferred, ledgerCharges: effects.orderCharges });
  const base = buildFinanceReport({ live: [site(A, "delivered", { shipment: box() }), site(B, "returned", { shipment: box() }), site(C, "delivered", { shipment: box() })], old: [], costs, expenses: [] });
  assert.equal(report.totals.shippingGain, 0);
  assert.equal(report.totals.netProfit, base.totals.netProfit - 120);
  // Deleting t2 opens everything again exactly as before.
  const back = ledgerEffects({ transfers: [t1], charges: [fee] });
  assert.equal(back.closed.size, 0);
  assert.equal(shipmentMoney(withLedger(row(live[1]), back)).remaining, -300, "B is due to the company again");
  assert.equal(shipmentMoney(withLedger(row(live[2]), back)).remaining, 700, "C waits for its money again");
});

test("a new deduction: on an order it is that order's charge (cost) and closes at once; on no order it is a company charge on the transfer's day", () => {
  // t pays A 700 and keeps 50 return shipping for B (returned, nothing paid) and a 30 fine: 620 came in.
  const t = sanitizeTransfer({ company: "بوسطة", amount: 620, date: "2026-11-29", allocations: [{ orderId: A, amount: 700 }], deductions: [
    { kind: "return", orderId: B, amount: 50, note: "شحن رجوع" },
    { kind: "penalty", amount: 30 },
  ] }, "33333333-3333-4333-8333-333333333333", NOW);
  assert.ok(!("error" in t), JSON.stringify(t));
  const live = [site(A, "delivered", { shipment: box() }), site(B, "returned", { shipment: box() })];
  const effects = ledgerEffects({ transfers: [t], charges: [] });
  const b = shipmentMoney(withLedger(row(live[1]), effects));
  assert.deepEqual([b.charges, b.owed, b.remaining], [50, -50, 0], "B: charged 50 and already settled");
  const [company] = companyTotals(live.map((order) => withLedger(row(order), effects)), effects.companyCharges, effects.settled);
  assert.deepEqual([company.charges, company.companyCharges, company.collected, company.remaining], [50, 30, 620, 0]);
  const all = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: effects.companyCharges, transferred: effects.transferred, ledgerCharges: effects.orderCharges });
  const base = buildFinanceReport({ live, old: [], costs, expenses: [] });
  assert.equal(all.totals.netProfit, base.totals.netProfit - 80, "50 + 30 off the profit, once each");
  assert.equal(all.totals.shippingGain, 0);
  const beforeTransfer = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: effects.companyCharges, transferred: effects.transferred, ledgerCharges: effects.orderCharges, from: "2026-11-01", to: "2026-11-28" });
  assert.equal(beforeTransfer.totals.courierCharges, 50, "the fine counts on the transfer's day (29th), the order charge on the order's day");
});

test("transfer deductions: what is accepted and what is refused", () => {
  const body = { company: "بوسطة", date: "2026-11-29", allocations: [{ orderId: A, amount: 700 }] };
  const id = "44444444-4444-4444-8444-444444444444";
  assert.match(sanitizeTransfer({ ...body, amount: 700, deductions: [{ kind: "fee", amount: 50 }] }, id, NOW).error, /ناقص الخصومات \(50\).*\(700\)/);
  assert.match(sanitizeTransfer({ ...body, amount: 650, deductions: [{ kind: "due", amount: 50 }] }, id, NOW).error, /لازم يكون على أوردر/);
  assert.match(sanitizeTransfer({ ...body, amount: 650, deductions: [{ kind: "charge", amount: 50 }] }, id, NOW).error, /المصاريف المتسجلة/);
  assert.match(sanitizeTransfer({ ...body, amount: 600, deductions: [{ kind: "due", orderId: B, amount: 50 }, { kind: "due", orderId: B, amount: 50 }] }, id, NOW).error, /متكرر/);
  assert.match(sanitizeTransfer({ ...body, amount: 700, deductions: [{ kind: "fee", amount: 0 }] }, id, NOW).error, /أكبر من صفر/);
  assert.match(sanitizeTransfer({ ...body, amount: 650, deductions: [{ kind: "nope", amount: 50 }] }, id, NOW).error, /نوع الخصم/);
  // A transfer with no deductions is saved exactly as before (old transfers keep working).
  assert.equal("deductions" in sanitizeTransfer({ ...body, amount: 700 }, id, NOW), false);
  const ok = sanitizeTransfer({ ...body, amount: 650, deductions: [{ kind: "weight", orderId: A, amount: 50 }] }, id, NOW);
  assert.deepEqual(ok.deductions, [{ id: "d1", kind: "weight", amount: 50, orderId: A, chargeId: null, note: "" }]);
});

test("a recorded company charge closes once: the server refuses closing it again, and refuses deleting it while closed", () => {
  const route = readFileSync(new URL("../app/api/admin/couriers/transfers/route.ts", import.meta.url), "utf8");
  assert.match(route, /closedChargeIds\(ledger\.transfers\.filter\(\(item\) => item\.id !== transfer\.id\)\)/, "closed by ANOTHER transfer (a retry of the same one is fine)");
  assert.match(route, /CHARGE_CLOSED/);
  assert.match(route, /CHARGE_AMOUNT/);
  assert.match(route, /strange = deductions\.find/, "a deduction's order must be this company's");
  const remove = readFileSync(new URL("../app/api/admin/couriers/charges/[chargeId]/route.ts", import.meta.url), "utf8");
  assert.match(remove, /closedChargeIds\(\(await loadCourierLedger\(storeOf\(request\)\)\)\.transfers\)\.has\(chargeId\)\) return json\(409/);
});

test("deleting a transfer that paid more than owed takes its gain away (there is no edit: delete and record again)", async () => {
  hashes.clear();
  const over = transfer("66666666-6666-4666-8666-666666666666", [{ orderId: A, amount: 720 }]);
  await store.saveCourierTransfer(over);
  const live = [site(A, "delivered", { shipment: box() })];
  const withGain = buildFinanceReport({ live, old: [], costs, expenses: [], transferred: transferredByOrder((await store.loadCourierLedger()).transfers) });
  assert.equal(withGain.totals.shippingGain, 20);
  await store.deleteCourierTransfer(over.id);
  const after = buildFinanceReport({ live, old: [], costs, expenses: [], transferred: transferredByOrder((await store.loadCourierLedger()).transfers) });
  assert.equal(after.totals.shippingGain, 0);
  assert.equal(after.totals.netProfit, withGain.totals.netProfit - 20);
});

test("an order paid WITH a gain, then returned or cancelled: the gain disappears and the whole payment is due back", () => {
  const delivered = shipmentMoney({ ...row(site(A, "delivered", { shipment: box() })), transferred: 720 });
  assert.equal(delivered.extra, 20, "while received: 20 gain");
  const returned = shipmentMoney({ ...row(site(A, "returned", { shipment: box() })), transferred: 720 });
  assert.equal(returned.extra, 0);
  assert.equal(returned.remaining, -720);
  const [cancelled] = companyTotals([{ ...row(site(A, "cancelled", { shipment: box() })), transferred: 720 }]);
  assert.equal(cancelled.remaining, -720);
  assert.equal(cancelled.extra, 0);
  const live = (status) => [site(A, status, { shipment: box() })];
  assert.equal(buildFinanceReport({ live: live("delivered"), old: [], costs, expenses: [], transferred: { [A]: 720 } }).totals.shippingGain, 20);
  assert.equal(buildFinanceReport({ live: live("returned"), old: [], costs, expenses: [], transferred: { [A]: 720 } }).totals.shippingGain, 0);
  assert.equal(buildFinanceReport({ live: live("cancelled"), old: [], costs, expenses: [], transferred: { [A]: 720 } }).totals.shippingGain, 0);
});

test("the shipping gain counts in the period of the ORDER's day, not the transfer's date", () => {
  const live = [site(A, "delivered", { day: "2026-10-10", createdAt: "2026-10-10T10:00:00.000Z", shipment: box() })];
  const transferred = transferredByOrder([sanitizeTransfer({ company: "بوسطة", amount: 720, date: "2026-11-29", allocations: [{ orderId: A, amount: 720 }] }, "t", NOW)]);
  assert.equal(buildFinanceReport({ live, old: [], costs, expenses: [], transferred, from: "2026-10-01", to: "2026-10-31" }).totals.shippingGain, 20);
  assert.equal(buildFinanceReport({ live, old: [], costs, expenses: [], transferred, from: "2026-11-01", to: "2026-11-30" }).totals.shippingGain, 0);
});

test("without the money permission the APIs hide the order's money (gain included) and the money report", () => {
  const allOrders = readFileSync(new URL("../app/api/admin/all-orders/route.ts", import.meta.url), "utf8");
  assert.match(allOrders, /money: showMoney \? money\[order\.orderId\] \?\? null : null/);
  const finance = readFileSync(new URL("../app/api/admin/finance/route.ts", import.meta.url), "utf8");
  assert.match(finance, /if \(!showMoney\) return json\(200, \{ success: true, report: null/);
});

test("without the money permission the screens show tracking only: no balances, gain, transfers or company charges", () => {
  const dashboard = readFileSync(new URL("../components/admin/analytics-dashboard.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /<CouriersTab showMoney=\{has\("money"\)\} OrderWindow=\{OrderWindow\} \/>/);
  const ui = readFileSync(new URL("../components/admin/order-shipment.tsx", import.meta.url), "utf8");
  const tab = ui.slice(ui.indexOf("export function CouriersTab"));
  for (const gated of [
    'showMoney ? fetch("/api/admin/couriers/ledger"',
    '{showMoney && <div className="admin-cards couriers-cards">',
    '{showMoney && <LedgerLists',
    '{showMoney && selected !== "" && (',
    '{showMoney && transferOpen',
    "showMoney={showMoney}",
  ]) assert.ok(tab.includes(gated), gated);
  // Order card and shipping window: the money line and totals only with "money"; the typed field stays.
  assert.match(ui, /\{showMoney && <ShipmentMoneyLine/);
  assert.match(ui, /\{showMoney && <dl className="admin-totals">/);
  const allOrders = readFileSync(new URL("../components/admin/all-orders.tsx", import.meta.url), "utf8");
  assert.match(allOrders, /<ShipmentBox order=\{order\} showMoney=\{showMoney\} \/>/);
});
