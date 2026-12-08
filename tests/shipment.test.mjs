import test from "node:test";
import assert from "node:assert/strict";
import { setPriceClock } from "../lib/site-data.ts";

setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

import { mergeAllOrders } from "../lib/all-orders.ts";
import { buildFinanceReport, orderFinance } from "../lib/finance.ts";
import { chargesTotal, companyChargesIn, companyTotals, knownCompanies, sameCompany, sanitizeCompanyCharge, sanitizeCourierCompany, sanitizeShipment, sanitizeTransfer, shipStage, shipmentMoney, transferredByOrder } from "../lib/shipment.ts";

const ABAYA = "bm-abaya-002";
const products = [{ modelId: ABAYA, category: "abayas", quantity: 2, fit: "" }];
function site(orderId, status, extra = {}) {
  return { orderId, createdAt: "2026-11-10T10:00:00.000Z", day: "2026-11-10", subtotal: 700, shippingCost: 80, total: 780, governorate: "القاهرة", offerName: "بدون عرض — قطع منفردة", products, firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: "2026-11-10T12:00:00.000Z", confirmedValue: null, soldAt: "2026-11-10T12:00:00.000Z", ...extra };
}
const NOW = new Date("2026-11-20T10:00:00.000Z");
let next = 0;
const makeId = () => `ctest${++next}`;
const box = (extra = {}) => ({ company: "بوسطة", tracking: "", charges: [], collected: null, collectedAt: null, ...extra });
const charge = (kind, amount) => ({ id: `c-${kind}-${amount}`, kind, amount, note: "", at: "2026-11-12T10:00:00.000Z" });
const row = (order) => mergeAllOrders([{ order, details: null }], [])[0];

test("sanitize: company, charges and the collected amount; empty box removed", () => {
  const ok = sanitizeShipment({ company: "  بوسطة ", tracking: " 123 ", charges: [{ kind: "weight", amount: 25, note: "٣ كيلو" }], collected: 600 }, undefined, NOW, makeId);
  assert.deepEqual(ok.shipment, { company: "بوسطة", tracking: "123", charges: [{ id: "ctest1", kind: "weight", amount: 25, note: "٣ كيلو", at: NOW.toISOString() }], collected: 600, collectedAt: NOW.toISOString() });
  assert.ok("error" in sanitizeShipment({ charges: [{ kind: "tip", amount: 5 }] }, undefined, NOW, makeId), "unknown kind");
  assert.ok("error" in sanitizeShipment({ charges: [{ kind: "weight", amount: 0 }] }, undefined, NOW, makeId), "zero charge");
  assert.ok("error" in sanitizeShipment({ collected: -1 }, undefined, NOW, makeId));
  assert.deepEqual(sanitizeShipment({ company: "", charges: [], collected: null }, undefined, NOW, makeId), { shipment: undefined });
  assert.deepEqual(sanitizeShipment(null, undefined, NOW, makeId), { shipment: undefined });
  // An existing charge keeps its id and time; the collected time stays while the amount does.
  const before = ok.shipment;
  const later = new Date("2026-11-22T10:00:00.000Z");
  const same = sanitizeShipment({ company: "بوسطة", charges: [{ id: "ctest1", kind: "weight", amount: 30 }], collected: 600 }, before, later, makeId).shipment;
  assert.equal(same.charges[0].at, NOW.toISOString());
  assert.equal(same.charges[0].amount, 30);
  assert.equal(same.collectedAt, NOW.toISOString());
  assert.equal(sanitizeShipment({ company: "بوسطة", collected: 650 }, before, later, makeId).shipment.collectedAt, later.toISOString());
});

test("stage follows the order: not handed, with the company, received, returned", () => {
  assert.equal(shipStage({ status: "confirmed", courier: null }), "not-handed");
  assert.equal(shipStage({ status: "confirmed", courier: { handedAt: "x" } }), "with-courier");
  assert.equal(shipStage({ status: "delivered", courier: null }), "delivered");
  assert.equal(shipStage({ status: "returned", courier: { handedAt: "x" } }), "returned");
});

test("money: received order owes collection − shipping − charges; returned owes −charges", () => {
  const delivered = row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ charges: [charge("weight", 20)], collected: 600 }) }));
  const value = shipmentMoney(delivered);
  assert.equal(value.collection, 780);
  assert.equal(value.fee, 80);
  assert.equal(value.owed, 680);
  assert.equal(value.remaining, 80);
  // Deposit paid to the store: the company collects less.
  assert.equal(shipmentMoney({ ...delivered, deposit: { amount: 100, at: "" } }).owed, 580);
  // Still on the way: nothing owed yet, the expected amount shown.
  const onWay = shipmentMoney({ ...delivered, status: "confirmed", courier: { handedAt: "x" } });
  assert.equal(onWay.owed, null);
  assert.equal(onWay.expected, 680);
  const returned = shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA2", "returned", { shipment: box({ charges: [charge("return", 60)] }) })));
  assert.equal(returned.owed, -60);
  assert.equal(returned.remaining, -60);
});

test("totals per company; orders without a box stay out", () => {
  const rows = [
    row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ collected: 700 }) })),
    row(site("BM-AAAAAAAAAAAAAAAAAAA2", "delivered", { shipment: box() })),
    row(site("BM-AAAAAAAAAAAAAAAAAAA3", "returned", { shipment: box({ charges: [charge("return", 50)] }) })),
    row(site("BM-AAAAAAAAAAAAAAAAAAA4", "confirmed", { courier: { handedAt: "x" }, shipment: box({ company: "J&T" }) })),
    row(site("BM-AAAAAAAAAAAAAAAAAAA5", "delivered")),
  ];
  const [bosta, jt] = companyTotals(rows);
  assert.equal(bosta.company, "بوسطة");
  assert.equal(bosta.orders, 3);
  assert.equal(bosta.stages.delivered, 2);
  assert.equal(bosta.stages.returned, 1);
  assert.equal(bosta.owed, 700 + 700 - 50);
  assert.equal(bosta.collected, 700);
  assert.equal(bosta.remaining, 650);
  assert.equal(bosta.openOrders, 2);
  assert.equal(bosta.charges, 50);
  assert.equal(jt.company, "J&T");
  assert.equal(jt.onTheWay, 700);
  assert.equal(jt.owed, 0);
  assert.deepEqual(knownCompanies(rows), ["بوسطة", "J&T"]);
  assert.equal(chargesTotal(null), 0);
});

test("finance: the company's charges come off the order's and the period's net profit, returned orders too", () => {
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const base = buildFinanceReport({ live: [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered")], old: [], costs, expenses: [] });
  const live = [
    site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ charges: [charge("weight", 25)] }) }),
    site("BM-AAAAAAAAAAAAAAAAAAA2", "returned", { shipment: box({ charges: [charge("return", 60)] }) }),
  ];
  const after = buildFinanceReport({ live, old: [], costs, expenses: [] });
  assert.equal(base.totals.netProfit, 300);
  assert.equal(after.totals.courierCharges, 85);
  assert.equal(after.totals.netProfit, 300 - 85);
  assert.equal(after.totals.sales, base.totals.sales, "sales unchanged");
  const delivered = after.orders.find((item) => item.orderId === "BM-AAAAAAAAAAAAAAAAAAA1");
  assert.equal(delivered.courierCharges, 25);
  assert.equal(delivered.netProfit, 275);
  assert.equal(after.orders.find((item) => item.orderId === "BM-AAAAAAAAAAAAAAAAAAA2").netProfit, -60);
  const money = orderFinance({ live, old: [], costs, expenses: [] })["BM-AAAAAAAAAAAAAAAAAAA1"];
  assert.equal(money.courierCharges, 25);
  assert.equal(money.netProfit, 275);
});

test("delivered by us (scooter): the whole collection is ours; a pickup for the pieces she did not take is a loss", () => {
  // Shipping 80 paid upfront (as a deposit) and paid to the scooter; she took pieces for 550 and paid them; the
  // scooter went back for the pieces she did not keep: 174.
  const order = site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { subtotal: 550, total: 630, deposit: { amount: 80, at: "" }, shipment: box({ company: "اسكوتر", self: true, charges: [charge("return", 174)], collected: 550 }) });
  const value = shipmentMoney(row(order));
  assert.equal(value.collection, 550);
  assert.equal(value.owed, 550, "nobody keeps the shipping or the charges out of it");
  assert.equal(value.remaining, 0, "nothing left, nothing owed");
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const money = orderFinance({ live: [order], old: [], costs, expenses: [] })[order.orderId];
  assert.equal(money.sales, 550, "the shipping paid the scooter: not a sale");
  assert.equal(money.netProfit, 550 - 400 - 174, "more than the profit: a loss");
  assert.ok(sanitizeShipment({ company: "اسكوتر", self: true }, undefined, NOW, makeId).shipment.self);
  assert.equal(sanitizeShipment({ company: "بوسطة" }, undefined, NOW, makeId).shipment.self, undefined);
});

test("companies table: a name is needed, the phone is digits, same name ignores spaces and case", () => {
  const made = sanitizeCourierCompany({ name: "  اسكوتر   المحل ", phone: "010 1234 5678", note: " بالليل ", self: true }, "id1", NOW);
  assert.deepEqual(made, { id: "id1", name: "اسكوتر المحل", phone: "010 1234 5678", note: "بالليل", self: true, createdAt: NOW.toISOString() });
  assert.ok("error" in sanitizeCourierCompany({ name: " ب " }, "id2", NOW));
  assert.ok("error" in sanitizeCourierCompany({ name: "بوسطة", phone: "abc" }, "id2", NOW));
  assert.equal(sanitizeCourierCompany({ name: "بوسطة", self: "yes" }, "id2", NOW).self, false);
  assert.equal(sanitizeCourierCompany({ name: "بوسطة" }, "id2", NOW, "2026-01-01T00:00:00.000Z").createdAt, "2026-01-01T00:00:00.000Z");
  assert.ok(sameCompany(" J&T  Express", "j&t express"));
  assert.ok(!sameCompany("بوسطة", "J&T"));
});

test("transfer: one payment split over orders; the shares must add up to it", () => {
  const ok = sanitizeTransfer({ company: " بوسطة ", amount: "1360", date: "2026-11-29", note: " كشف 12 ", allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 680 }, { orderId: "OLD-1", amount: "680" }] }, "t1", NOW);
  assert.deepEqual(ok, { id: "t1", company: "بوسطة", amount: 1360, date: "2026-11-29", note: "كشف 12", allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 680 }, { orderId: "OLD-1", amount: 680 }], createdAt: NOW.toISOString() });
  const base = { company: "بوسطة", amount: 1000, date: "2026-11-29", allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 1000 }] };
  assert.match(sanitizeTransfer({ ...base, allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 900 }] }, "t", NOW).error, /لازم يساوي/, "shares must equal the amount");
  assert.ok("error" in sanitizeTransfer({ ...base, amount: 0 }, "t", NOW));
  assert.ok("error" in sanitizeTransfer({ ...base, date: "29/11/2026" }, "t", NOW));
  assert.ok("error" in sanitizeTransfer({ ...base, allocations: [] }, "t", NOW));
  assert.ok("error" in sanitizeTransfer({ ...base, company: "" }, "t", NOW));
  assert.ok("error" in sanitizeTransfer({ ...base, allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 500 }, { orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 500 }] }, "t", NOW), "same order twice");
  assert.ok("error" in sanitizeTransfer({ ...base, allocations: [{ orderId: "bad id!", amount: 1000 }] }, "t", NOW));
  assert.ok("error" in sanitizeTransfer({ ...base, allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 1000 }, { orderId: "BM-AAAAAAAAAAAAAAAAAAA2", amount: 0 }] }, "t", NOW), "a zero share");
});

test("transfers add to what she typed on the order; deleting a transfer takes exactly its share off", () => {
  const order = row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ collected: 100 }) }));
  const transfers = [
    { allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 300 }, { orderId: "BM-AAAAAAAAAAAAAAAAAAA2", amount: 50 }] },
    { allocations: [{ orderId: "BM-AAAAAAAAAAAAAAAAAAA1", amount: 280 }] },
  ];
  const paid = transferredByOrder(transfers);
  assert.deepEqual(paid, { "BM-AAAAAAAAAAAAAAAAAAA1": 580, "BM-AAAAAAAAAAAAAAAAAAA2": 50 });
  const value = shipmentMoney({ ...order, transferred: paid[order.orderId] });
  assert.equal(value.owed, 700);
  assert.equal(value.manualCollected, 100);
  assert.equal(value.transferred, 580);
  assert.equal(value.collected, 680);
  assert.equal(value.remaining, 20);
  const afterDelete = shipmentMoney({ ...order, transferred: transferredByOrder([transfers[0]])[order.orderId] });
  assert.equal(afterDelete.collected, 400, "only the deleted transfer's 280 came off");
  const onlyTransfers = shipmentMoney({ ...row(site("BM-AAAAAAAAAAAAAAAAAAA3", "delivered", { shipment: box() })), transferred: 700 });
  assert.equal(onlyTransfers.manualCollected, null);
  assert.equal(onlyTransfers.collected, 700);
  assert.equal(onlyTransfers.remaining, 0);
  assert.equal(shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA4", "delivered", { shipment: box() }))).collected, null, "nothing yet stays empty");
});

test("company charges: off what the company owes (its row and the total) and off the period's net profit", () => {
  const made = sanitizeCompanyCharge({ company: "بوسطة", kind: "fee", amount: "150", date: "2026-11-15", note: " اشتراك نوفمبر " }, "k1", NOW);
  assert.deepEqual(made, { id: "k1", company: "بوسطة", kind: "fee", amount: 150, date: "2026-11-15", note: "اشتراك نوفمبر", createdAt: NOW.toISOString() });
  assert.ok("error" in sanitizeCompanyCharge({ ...made, kind: "weight" }, "k", NOW), "order-only kinds are not company kinds");
  assert.ok("error" in sanitizeCompanyCharge({ ...made, amount: -1 }, "k", NOW));
  assert.ok("error" in sanitizeCompanyCharge({ ...made, date: "" }, "k", NOW));

  const rows = [row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ collected: 700 }) }))];
  const [withCharge, other] = companyTotals(rows, [made, { company: "J&T", amount: 40 }]);
  assert.equal(withCharge.companyCharges, 150);
  assert.equal(withCharge.owed, 550);
  assert.equal(withCharge.remaining, -150, "the company paid the full order but kept 150 on itself");
  assert.equal(other.company, "J&T");
  assert.equal(other.orders, 0);
  assert.equal(other.owed, -40);

  assert.equal(companyChargesIn([made, { date: "2026-12-01", amount: 20 }], "2026-11-01", "2026-11-30"), 150);
  assert.equal(companyChargesIn([made, { date: "2026-12-01", amount: 20 }], null, null), 170);
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const live = [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered")];
  const before = buildFinanceReport({ live, old: [], costs, expenses: [] });
  const inRange = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: [made], from: "2026-11-01", to: "2026-11-30" });
  const outOfRange = buildFinanceReport({ live, old: [], costs, expenses: [], companyCharges: [made], from: "2026-12-01", to: "2026-12-31" });
  assert.equal(inRange.totals.courierCharges, 150);
  assert.equal(inRange.totals.netProfit, before.totals.netProfit - 150);
  assert.equal(outOfRange.totals.courierCharges, 0);
  assert.equal(inRange.orders[0].netProfit, before.orders[0].netProfit, "a company charge belongs to no single order");
});

test("collected above what was owed = gain from the shipping difference: green, and added to the profit", () => {
  // Company kept 60 shipping instead of the customer's 80: it paid over 720 for an order that owed 700.
  const order = row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ collected: 500 }) }));
  const value = shipmentMoney({ ...order, transferred: 220 });
  assert.equal(value.owed, 700);
  assert.equal(value.collected, 720);
  assert.equal(value.extra, 20);
  assert.equal(value.remaining, -20);
  assert.equal(shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA2", "delivered", { shipment: box({ collected: 650 }) }))).extra, 0, "short payment is not a gain");
  assert.equal(shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA3", "confirmed", { courier: { handedAt: "x" }, shipment: box({ collected: 900 }) }))).extra, 0, "not finished: no gain yet");
  assert.equal(shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA4", "returned", { shipment: box({ charges: [charge("return", 60)] }) }))).extra, 0, "a returned order's charges are not a gain");

  // Company row: the gain is shown apart and is not "left to collect".
  const rows = [
    { ...order, transferred: 220 },
    row(site("BM-AAAAAAAAAAAAAAAAAAA2", "delivered", { shipment: box({ collected: 600 }) })),
  ];
  const [bosta] = companyTotals(rows);
  assert.equal(bosta.extra, 20);
  assert.equal(bosta.remaining, 100, "still waits for 100 on the second order; the 20 gain does not reduce it");
  assert.equal(bosta.openOrders, 1);

  // Profit: the order's and the period's net profit include the gain.
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const live = [site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ collected: 500 }) })];
  const without = buildFinanceReport({ live, old: [], costs, expenses: [] });
  const withGain = buildFinanceReport({ live, old: [], costs, expenses: [], transferred: { "BM-AAAAAAAAAAAAAAAAAAA1": 220 } });
  assert.equal(without.totals.shippingGain, 0);
  assert.equal(withGain.totals.shippingGain, 20);
  assert.equal(withGain.totals.netProfit, without.totals.netProfit + 20);
  assert.equal(withGain.orders[0].shippingGain, 20);
  assert.equal(withGain.orders[0].netProfit, without.orders[0].netProfit + 20);
  const money = orderFinance({ live, old: [], costs, expenses: [], transferred: { "BM-AAAAAAAAAAAAAAAAAAA1": 220 } })["BM-AAAAAAAAAAAAAAAAAAA1"];
  assert.equal(money.shippingGain, 20);
  assert.equal(money.netProfit, 300 + 20);
});

test("the customer paid me (cancelled order): outside the company's account, a gain against the order's charges", () => {
  // Company charged 90 shipping on a cancelled order (taken off a transfer as "due"); the customer paid the store 70.
  const id = "BM-AAAAAAAAAAAAAAAAAAC1";
  const saved = sanitizeShipment({ company: "بوسطة", tracking: "", charges: [{ kind: "return", amount: 90 }], collected: null, customerPaid: 70 }, undefined, NOW, makeId);
  assert.equal(saved.shipment.customerPaid, 70);
  assert.ok("error" in sanitizeShipment({ company: "بوسطة", customerPaid: -5 }, undefined, NOW, makeId));
  assert.equal(sanitizeShipment({ company: "بوسطة", customerPaid: 0 }, undefined, NOW, makeId).shipment.customerPaid, undefined, "zero = not paid");
  assert.equal(sanitizeShipment({ company: "بوسطة" }, saved.shipment, NOW, makeId).shipment.customerPaid, 70, "not sent (couriers page) = kept");
  assert.equal(sanitizeShipment({ company: "بوسطة", customerPaid: null }, saved.shipment, NOW, makeId).shipment.customerPaid, undefined, "cleared");

  const order = row(site(id, "cancelled", { shipment: saved.shipment }));
  const open = shipmentMoney(order);
  assert.equal(open.owed, -90);
  assert.equal(open.collected, null, "not counted as collected from the company");
  assert.equal(open.remaining, -90, "still owes the company 90 until it comes off a transfer");
  assert.equal(open.customerPaid, 70);
  const settled = shipmentMoney({ ...order, transferred: -90 });
  assert.equal(settled.remaining, 0, "the 90 taken off a transfer settles it");
  assert.equal(companyTotals([{ ...order, transferred: -90 }])[0].remaining, 0);

  // Profit: the order loses 90 − 70 = 20.
  const costs = { [ABAYA]: { productId: ABAYA, cost: 200, factory: "", updatedAt: "" } };
  const plain = site(id, "cancelled", { shipment: { ...saved.shipment, customerPaid: undefined } });
  const without = buildFinanceReport({ live: [plain], old: [], costs, expenses: [], transferred: { [id]: -90 } });
  const withPaid = buildFinanceReport({ live: [site(id, "cancelled", { shipment: saved.shipment })], old: [], costs, expenses: [], transferred: { [id]: -90 } });
  assert.equal(withPaid.totals.netProfit, without.totals.netProfit + 70);
  assert.equal(withPaid.totals.netProfit, -20);
});

test("the company already took a returned order's charges: ticked = nothing left, never taken twice, profit unchanged", () => {
  // Kept when not sent (the couriers page saves the box without it), cleared when sent false.
  const ticked = sanitizeShipment({ company: "بوسطة", charges: [{ kind: "return", amount: 35 }], collected: null, chargesTaken: true }, undefined, NOW, makeId).shipment;
  assert.equal(ticked.chargesTaken, true);
  assert.equal(sanitizeShipment({ company: "بوسطة", charges: ticked.charges, collected: null }, ticked, NOW, makeId).shipment.chargesTaken, true);
  assert.equal(sanitizeShipment({ company: "بوسطة", charges: ticked.charges, collected: null, chargesTaken: false }, ticked, NOW, makeId).shipment.chargesTaken, undefined);

  const order = (extra) => row(site("BM-AAAAAAAAAAAAAAAAAAA3", "returned", { shipment: box({ charges: [charge("return", 35)], customerPaid: 80, ...extra }) }));
  const open = shipmentMoney(order({}));
  assert.equal(open.remaining, -35);
  assert.equal(open.taken, 0);
  const taken = shipmentMoney(order({ chargesTaken: true }));
  assert.equal(taken.owed, -35);
  assert.equal(taken.taken, 35);
  assert.equal(taken.remaining, 0);
  // Already closed by a transfer's "due" deduction: the tick takes nothing more.
  const viaTransfer = shipmentMoney({ ...order({ chargesTaken: true }), transferred: -35 });
  assert.equal(viaTransfer.taken, 0);
  assert.equal(viaTransfer.remaining, 0);
  // A delivered order: the tick does nothing (its charges come off the collection anyway).
  const delivered = shipmentMoney(row(site("BM-AAAAAAAAAAAAAAAAAAA1", "delivered", { shipment: box({ charges: [charge("weight", 20)], chargesTaken: true }) })));
  assert.equal(delivered.taken, 0);
  assert.equal(delivered.remaining, 680);

  const [before] = companyTotals([order({})]);
  const [after] = companyTotals([order({ chargesTaken: true })]);
  assert.equal(before.remaining, -35);
  assert.equal(after.remaining, 0);
  assert.equal(after.openOrders, 0);
  assert.equal(after.collected, -35);
});
