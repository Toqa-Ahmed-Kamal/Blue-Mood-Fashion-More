import test from "node:test";
import assert from "node:assert/strict";
import { setPriceClock } from "../lib/site-data.ts";

setPriceClock(() => Date.parse("2026-11-20T12:00:00+02:00"));

import { buildFinanceReport, orderFinance, sanitizeExpense } from "../lib/finance.ts";
import { formatPercent, profitMarginPercent } from "../lib/profit-margin.ts";

const NOW = new Date("2026-11-11T10:00:00Z");
const cost = (productId, value) => ({ productId, factory: "مصنع", cost: value, updatedAt: NOW.toISOString() });
function site(orderId, day, status, products, extra = {}) {
  return { orderId, createdAt: `${day}T10:00:00.000Z`, day, subtotal: 0, shippingCost: null, total: null, governorate: "", offerName: "", products, firstTouch: null, lastTouch: null, source: "Direct", sourceType: "Direct", campaign: "", adContent: "", landingPage: "/", status, statusAt: null, confirmedValue: null, ...extra };
}
const ret = (modelId, quantity, amount) => ({ id: `r-${modelId}`, modelId, quantity, amount, state: "in_stock", at: "2026-11-14T10:00:00.000Z", stateAt: "2026-11-15T10:00:00.000Z", note: "" });
const costs = { "bm-robe-003": cost("bm-robe-003", 100), "bm-abaya-001": cost("bm-abaya-001", 400) };

test("percent: profit ÷ sales, one decimal; no sale gives null, never NaN or ∞", () => {
  assert.equal(profitMarginPercent(250, 1000), 25);
  assert.equal(profitMarginPercent(1, 3), 33.3);
  assert.equal(profitMarginPercent(2, 3), 66.7);
  assert.equal(profitMarginPercent(-150, 1000), -15, "a loss is a negative margin");
  assert.equal(profitMarginPercent(0, 500), 0);
  assert.ok(Object.is(profitMarginPercent(-0.01, 1000), 0), "a tiny loss that rounds to 0 is 0, not −0");
  assert.equal(profitMarginPercent(100, 0), null, "no sales");
  assert.equal(profitMarginPercent(0, 0), null);
  assert.equal(profitMarginPercent(100, -50), null);
  assert.equal(profitMarginPercent(Number.NaN, 100), null);
  assert.equal(profitMarginPercent(100, Number.POSITIVE_INFINITY), null);
});

test("shown text: %, a loss with −, and — when there is nothing to divide by", () => {
  assert.equal(formatPercent(25), "25%");
  assert.equal(formatPercent(33.3), "33.3%");
  assert.equal(formatPercent(-15), "− 15%");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(profitMarginPercent(5, 0)), "—");
});

test("money page: net profit ÷ the same sales, after expenses (ads included), returns and a losing order", () => {
  const live = [
    // 2 robes sold at 290 = 580 (customer's shipping not counted), cost 200.
    site("BM-PPPPPPPPPPPPPPPPPPP1", "2026-11-09", "delivered", [{ modelId: "bm-robe-003", category: "robes", quantity: 2 }], { subtotal: 580, shippingCost: 80, total: 660 }),
    // A losing order: an abaya sold at 350 that cost 400.
    site("BM-PPPPPPPPPPPPPPPPPPP2", "2026-11-10", "confirmed", [{ modelId: "bm-abaya-001", category: "abayas", quantity: 1 }], { subtotal: 350, shippingCost: 80, total: 430 }),
    // Fully returned: neither sale nor cost.
    site("BM-PPPPPPPPPPPPPPPPPPP3", "2026-11-10", "returned", [{ modelId: "bm-robe-003", category: "robes", quantity: 1 }], { subtotal: 290, shippingCost: 80, total: 370 }),
    // Delivered, one of two robes given back: 290 comes off the sale and the piece off the cost.
    site("BM-PPPPPPPPPPPPPPPPPPP4", "2026-11-10", "delivered", [{ modelId: "bm-robe-003", category: "robes", quantity: 2 }], { subtotal: 580, shippingCost: 80, total: 660, returns: [ret("bm-robe-003", 1, 290)] }),
  ];
  const expenses = [
    sanitizeExpense({ name: "إعلان", category: "ads", amount: 100, date: "2026-11-09", notes: "" }, "e1", NOW),
    sanitizeExpense({ name: "شحن مرتجع", category: "returns-shipping", amount: 60, date: "2026-11-10", notes: "" }, "e2", NOW),
    sanitizeExpense({ name: "بضاعة", category: "stock-purchase", amount: 5000, date: "2026-11-10", notes: "" }, "e3", NOW),
  ];
  const report = buildFinanceReport({ live, old: [], costs, expenses });
  // Sales: 580 + 350 + (580 − 290) = 1220. Cost: 200 + 400 + 100 = 700. Expenses: 100 + 60 (stock purchase not deducted).
  assert.equal(report.totals.sales, 1220);
  assert.equal(report.totals.productsCost, 700);
  assert.equal(report.totals.expenses, 160);
  assert.equal(report.totals.netProfit, 360);
  assert.equal(profitMarginPercent(report.totals.netProfit, report.totals.sales), 29.5, "360 ÷ 1220");

  // Per order, the two lines of "مكسب الأوردر".
  const money = orderFinance({ live, old: [], costs, expenses });
  const loss = money["BM-PPPPPPPPPPPPPPPPPPP2"];
  assert.equal(loss.margin, -50);
  assert.equal(profitMarginPercent(loss.margin, loss.sales), -14.3, "−50 ÷ 350");
  assert.ok(loss.netProfit < loss.margin);
  assert.equal(formatPercent(profitMarginPercent(loss.netProfit, loss.sales)).startsWith("− "), true);
  const partial = money["BM-PPPPPPPPPPPPPPPPPPP4"];
  assert.deepEqual([partial.sales, partial.productsCost, partial.margin], [290, 100, 190], "the returned piece is off the sale and the cost");
  assert.equal(profitMarginPercent(partial.margin, partial.sales), 65.5);
  assert.equal(money["BM-PPPPPPPPPPPPPPPPPPP3"], undefined, "a returned order has no margin line");
});

test("money page: nothing sold in the period → —", () => {
  const report = buildFinanceReport({ live: [], old: [], costs, expenses: [sanitizeExpense({ name: "إعلان", category: "ads", amount: 100, date: "2026-11-09", notes: "" }, "e1", NOW)] });
  assert.equal(report.totals.sales, 0);
  assert.equal(report.totals.netProfit, -100);
  assert.equal(formatPercent(profitMarginPercent(report.totals.netProfit, report.totals.sales)), "—");
});
