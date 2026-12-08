// Financial Management (الإدارة المالية): product factory costs, expenses and the profit report.
// Pure (no I/O) and tested; storage is lib/finance-store.ts.
//
// Rules (agreed with the store owner)
// - Sales = what confirmed orders brought in for the pieces: the collected amount when it was entered, else the
//   order total, less the shipping the customer paid (it goes to the shipping company, so it is not the store's).
// - Products cost = pieces in confirmed orders × the factory cost saved when the order was confirmed.
//   An order confirmed before its cost was known uses today's factory cost and is marked estimated.
// - Cancelled and returned orders are neither sales nor products cost. Return shipping is entered as
//   its own expense, so nothing is deducted twice.
// - Each order counts once: an imported Telegram order that is also a site order is the site order.
// - Net profit = sales − products cost − expenses − the shipping companies' extra charges (overweight, return
//   shipping… lib/shipment.ts) + the gain from the shipping difference (a company that paid over more than it owed:
//   it kept less shipping than the customer paid), all in EGP, for the chosen dates. A returned or cancelled
//   order's charges count too.
// - Direct sales to friends and family (lib/direct-sales.ts) are sales too: their sale and factory cost join
//   the totals and their own extra cost comes off the net profit. The month's expenses stay on online orders.
// - Pieces the owner took for herself (direct kind "personal") are not sales and not a loss: their factory cost
//   (personal.cost) comes off what was paid for stock (totals.stockForSale = stockPurchases − personal.cost),
//   not off the net profit.
import { confirmedValueOf, isSaleStatus, type AnalyticsOrder, type CostSnapshot, type OrderStatus } from "./analytics-report.ts";
import { directSaleMoney, isPersonalTake, type DirectSale } from "./direct-sales.ts";
import { type OldOrder } from "./old-orders.ts";
import { keptLines, netReturned, swapLines, type PieceReturn } from "./order-returns.ts";
import { chargesTotal, companyChargesIn, shipmentMoney, tripsTotals, type CompanyCharge } from "./shipment.ts";
import { catalog, landingPromotion, offerPrice } from "./site-data.ts";

/** Factory of every product that has none saved yet (all products at launch come from it). */
export const DEFAULT_FACTORY = "مصنع القاهرة";

export const EXPENSE_CATEGORIES = [
  { id: "stock-purchase", label: "شراء بضاعة من المصنع (منتجات)" },
  { id: "factory-shipping", label: "شحن من المصنع" },
  { id: "order-shipping", label: "شحن الأوردرات على حسابك (شحن مجاني أو فرق)" },
  { id: "returns-shipping", label: "شحن المرتجعات" },
  { id: "ads", label: "إعلانات" },
  { id: "packaging", label: "تغليف" },
  { id: "photography", label: "تصوير" },
  { id: "other", label: "مصروفات أخرى" },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["id"];

/**
 * Paying the factory for stock is recorded and shown on its own but NOT deducted from net profit:
 * the factory cost of every piece sold is already deducted (products cost), so deducting the stock
 * purchase too would count the same goods twice.
 */
export const NOT_DEDUCTED_CATEGORIES: readonly ExpenseCategory[] = ["stock-purchase"];

export type ProductCost = {
  productId: string;
  factory: string;
  /** Factory price of one piece in EGP; null when not entered yet. */
  cost: number | null;
  updatedAt: string;
};

export type Expense = {
  id: string;
  name: string;
  category: ExpenseCategory;
  amount: number;
  /** YYYY-MM-DD (Cairo). */
  date: string;
  /**
   * The orders this expense is spread over: those whose day falls from `spreadFrom` to `spreadTo` (inclusive), chosen
   * by the owner. Absent on expenses saved before this existed: they keep their own month (see expenseSpreadOf).
   */
  spreadFrom?: string;
  spreadTo?: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

/** Longest spread allowed for one expense (days). */
export const MAX_SPREAD_DAYS = 366;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** First and last day of a day's month. */
export function monthBounds(day: string): { from: string; to: string } {
  const [year, month] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${day.slice(0, 7)}-01`, to: `${day.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

/** The days of orders an expense is spread over: its own range, or (older expenses) its month. */
export const expenseSpreadOf = (expense: Pick<Expense, "date" | "spreadFrom" | "spreadTo">) =>
  expense.spreadFrom && expense.spreadTo ? { from: expense.spreadFrom, to: expense.spreadTo } : monthBounds(expense.date);

const MAX_AMOUNT = 10_000_000;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const text = (value: unknown, limit: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");
const money = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= MAX_AMOUNT ? Math.round(number * 100) / 100 : undefined;
};

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return EXPENSE_CATEGORIES.some((category) => category.id === value);
}

export function isCatalogProductId(value: unknown): value is string {
  return typeof value === "string" && catalog.some((product) => product.id === value);
}

/** Checks a factory name + cost from the admin. null when invalid. */
export function sanitizeProductCost(productId: string, raw: unknown, now = new Date()): ProductCost | null {
  if (!isCatalogProductId(productId) || typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const cost = money(value.cost);
  if (cost === undefined) return null;
  return { productId, factory: text(value.factory, 120), cost, updatedAt: now.toISOString() };
}

/** Checks an expense from the admin. null when invalid (name, category, amount > 0 and date are required). */
export function sanitizeExpense(raw: unknown, id: string, now = new Date(), createdAt?: string): Expense | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const name = text(value.name, 120);
  const amount = money(value.amount);
  if (!name || !isExpenseCategory(value.category) || !amount || !isDay(value.date)) return null;
  // The spread: both days or none (none = the expense's month, as before).
  const from = value.spreadFrom === "" || value.spreadFrom === undefined || value.spreadFrom === null ? null : value.spreadFrom;
  const to = value.spreadTo === "" || value.spreadTo === undefined || value.spreadTo === null ? null : value.spreadTo;
  if ((from === null) !== (to === null)) return null;
  if (from !== null && (!isDay(from) || !isDay(to) || to! < from || dayNumber(to as string) - dayNumber(from) + 1 > MAX_SPREAD_DAYS)) return null;
  return {
    id,
    name,
    category: value.category,
    amount,
    date: value.date,
    ...(from !== null ? { spreadFrom: from, spreadTo: to as string } : {}),
    notes: typeof value.notes === "string" ? value.notes.replace(/\r\n?/g, "\n").trim().slice(0, 500) : "",
    createdAt: createdAt ?? now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

/** Unit costs of an order's lines right now (null where no cost is entered). */
export function snapshotCosts(productIds: string[], costs: Record<string, ProductCost | undefined>, now = new Date()): CostSnapshot {
  return { unitCosts: productIds.map((id) => costs[id]?.cost ?? null), at: now.toISOString() };
}

const cairoDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(iso));

export type CostState = "exact" | "estimated" | "missing";

export type FinanceOrderRow = {
  orderId: string;
  source: "site" | "telegram";
  day: string;
  status: OrderStatus;
  pieces: number;
  /** Sale value (0 for returned orders, which are not sales). */
  sales: number;
  productsCost: number;
  /** Sale − products cost (same as margin; kept for older screens). */
  profit: number;
  /** Sale − products cost. */
  margin: number;
  /** Share of the month's expenses carried by this order (by its pieces). */
  expenseShare: number;
  /** Extra money the shipping company kept on this order. */
  courierCharges: number;
  /** Collected above what the company owed: gain from the shipping difference. */
  shippingGain: number;
  /** Margin − expense share − courier charges + shipping gain. */
  netProfit: number;
  /** exact = every line has its confirmation cost; estimated = at least one line uses today's cost; missing = at least one line has no cost at all. */
  costState: CostState;
  /** Lines without any cost (not added to products cost). */
  missingLines: number;
};

export type FinanceReport = {
  range: { from: string | null; to: string | null };
  /**
   * expenses = deducted expenses only; stockPurchases = factory stock payments (recorded, not deducted);
   * stockForSale = stockPurchases less what the owner took for herself (the goods actually bought to sell).
   */
  totals: { sales: number; productsCost: number; expenses: number; courierCharges: number; shippingGain: number; stockPurchases: number; stockForSale: number; netProfit: number };
  counts: { confirmedOrders: number; returnedOrders: number; estimatedOrders: number; missingCostOrders: number; expenses: number };
  /** Value of returned orders (information only, not deducted anywhere). */
  returnedValue: number;
  expensesByCategory: { category: ExpenseCategory; label: string; amount: number }[];
  /**
   * Profit by where the order stands: confirmed but not delivered yet (expected — may still come back),
   * delivered (collected), and still waiting for confirmation (if they were all confirmed).
   */
  stages: Record<"confirmed" | "delivered" | "pending", FinanceStage>;
  /** Direct sales to friends and family in the period (already inside totals.sales / productsCost / netProfit). */
  direct: { count: number; pieces: number; sales: number; productsCost: number; extraCost: number; profit: number; missingCostLines: number };
  /** Pieces the owner took for herself in the period; cost (factory price) comes off the stock purchases, not the net profit. */
  personal: { count: number; pieces: number; cost: number; missingCostLines: number };
  orders: FinanceOrderRow[];
};

export type FinanceStage = { orders: number; pieces: number; sales: number; productsCost: number; netProfit: number };

/** `cost`: a piece taken instead of a returned one carries its own factory cost (saved when it was recorded). */
type OrderLine = { productId: string; quantity: number; cost?: number | null };
type Normalized = { orderId: string; source: "site" | "telegram"; day: string; status: OrderStatus; value: number; lines: OrderLine[]; snapshot?: CostSnapshot; charges: number; gain: number };

const round = (value: number) => Math.round(value * 100) / 100;
const monthOf = (day: string) => day.slice(0, 7);
const piecesOf = (order: Normalized) => order.lines.reduce((sum, line) => sum + line.quantity, 0);

/** A site order's sale without the customer's shipping: the pieces' subtotal, or the collected amount less shipping. */
export function siteGoodsValue(order: AnalyticsOrder) {
  if (order.confirmedValue === null && order.total === null) return Math.max(0, order.subtotal - netReturned(order.returns));
  return Math.max(0, confirmedValueOf(order) - (order.shippingCost ?? 0));
}

/** An imported Telegram order's sale without shipping. */
export function oldGoodsValue(order: OldOrder) {
  const back = netReturned(order.returns);
  if (order.total === null) return Math.max(0, order.offerPrice + order.itemsTotal - back);
  return Math.max(0, order.total - (order.shippingCost ?? 0) - back);
}

/**
 * Collected above what the shipping company owed for a finished order (same rule as the couriers page), plus what
 * the customer paid the store herself for an order that did not go through ("العميلة دفعتلي").
 */
function shippingGainOf(order: AnalyticsOrder | OldOrder, value: number, transferred: number, ledgerCharges: number) {
  if (!order.shipment) return 0;
  const money = shipmentMoney({ status: order.status, courier: order.courier ?? null, total: order.total, value, shippingCost: order.shippingCost, governorate: order.governorate, deposit: order.deposit ?? null, returns: order.returns, shipment: order.shipment, transferred, ledgerCharges });
  return round(money.extra + money.customerPaid);
}

/**
 * Pieces sold by an order: its lines less the pieces she gave back (same lines, so the saved costs line up), then
 * the pieces she took instead, each with its own saved cost.
 */
function soldLines(products: { modelId: string; quantity: number }[], returns: PieceReturn[] | undefined): OrderLine[] {
  return [
    ...keptLines(products, returns).map((product) => ({ productId: product.modelId, quantity: product.quantity })),
    ...swapLines(returns).map((line) => ({ productId: line.modelId, quantity: line.quantity, cost: line.cost })),
  ];
}

/** Site orders and imported Telegram orders, each once (a Telegram copy of a site order is the site order). */
function normalizeOrders(live: AnalyticsOrder[], old: OldOrder[], transferred: Record<string, number> = {}, ledgerCharges: Record<string, number> = {}): Normalized[] {
  const siteIds = new Set(live.map((order) => order.orderId));
  const seenOld = new Set<string>();
  return [
    ...live.map((order) => ({
      orderId: order.orderId,
      source: "site" as const,
      day: order.day,
      status: order.status,
      value: siteGoodsValue(order),
      // Pieces she gave back are not sold: same lines (the saved costs line up), fewer pieces.
      lines: soldLines(order.products, order.returns),
      snapshot: order.costSnapshot,
      charges: round(chargesTotal(order.shipment) + (ledgerCharges[order.orderId] ?? 0) + tripsTotals(order, transferred, ledgerCharges).cost),
      gain: round(shippingGainOf(order, Math.max(0, (order.confirmedValue ?? order.total ?? order.subtotal) - netReturned(order.returns)), transferred[order.orderId] ?? 0, ledgerCharges[order.orderId] ?? 0) + tripsTotals(order, transferred, ledgerCharges).gain),
    })),
    ...old.flatMap((order) => {
      if (siteIds.has(order.orderId) || seenOld.has(order.orderId)) return [];
      seenOld.add(order.orderId);
      return [{
        orderId: order.orderId,
        source: "telegram" as const,
        day: cairoDay(order.createdAt),
        status: order.status,
        value: oldGoodsValue(order),
        lines: soldLines(order.products, order.returns),
        snapshot: order.costSnapshot,
        charges: round(chargesTotal(order.shipment) + (ledgerCharges[order.orderId] ?? 0) + tripsTotals(order, transferred, ledgerCharges).cost),
        gain: round(shippingGainOf(order, Math.max(0, (order.total ?? order.offerPrice + order.itemsTotal + (order.shippingCost ?? 0)) - netReturned(order.returns)), transferred[order.orderId] ?? 0, ledgerCharges[order.orderId] ?? 0) + tripsTotals(order, transferred, ledgerCharges).gain),
      }];
    }),
  ];
}

/** Factory cost of an order's pieces: the cost saved at confirmation, else today's cost (estimated). */
function productsCostOf(order: Normalized, costs: Record<string, ProductCost | undefined>) {
  let cost = 0;
  let estimated = false;
  let missingLines = 0;
  const missingProducts: string[] = [];
  order.lines.forEach((line, index) => {
    // A piece taken instead of a returned one has its own saved cost (never the order's snapshot by position).
    const saved = "cost" in line ? line.cost : order.snapshot?.unitCosts[index];
    if (typeof saved === "number") {
      cost += saved * line.quantity;
      return;
    }
    const today = costs[line.productId]?.cost;
    if (typeof today === "number") {
      cost += today * line.quantity;
      estimated = true;
    } else {
      missingLines += 1;
      if (!missingProducts.includes(line.productId)) missingProducts.push(line.productId);
    }
  });
  const costState: CostState = missingLines > 0 ? "missing" : estimated ? "estimated" : "exact";
  return { cost: round(cost), costState, missingLines, missingProducts };
}

/** Deducted expenses grouped by the days of orders they are spread over, with the pieces of those days. */
type Spread = { from: string; to: string; expenses: number; pieces: number; pendingPieces: number };

/** Per spread: deducted expenses, pieces sold (confirmed + delivered) and pieces still waiting, on its days. */
function expenseSpreads(orders: Normalized[], expenses: Expense[]): Spread[] {
  const spreads = new Map<string, Spread>();
  for (const expense of expenses) {
    if (NOT_DEDUCTED_CATEGORIES.includes(expense.category)) continue;
    const { from, to } = expenseSpreadOf(expense);
    const key = `${from}|${to}`;
    if (!spreads.has(key)) spreads.set(key, { from, to, expenses: 0, pieces: 0, pendingPieces: 0 });
    spreads.get(key)!.expenses += expense.amount;
  }
  const list = [...spreads.values()];
  for (const order of orders) {
    const sold = isSaleStatus(order.status);
    if (!sold && order.status !== "submitted") continue;
    for (const spread of list) {
      if (order.day < spread.from || order.day > spread.to) continue;
      if (sold) spread.pieces += piecesOf(order);
      else spread.pendingPieces += piecesOf(order);
    }
  }
  return list;
}

/** What one order brings: sale, factory cost, margin, its share of the month's expenses and the net profit. */
export type OrderMoney = {
  sales: number;
  productsCost: number;
  /** Sale − factory cost of the pieces. */
  margin: number;
  /** Share of the expenses spread over this order's day: per expense (its amount ÷ pieces sold on its days) × this order's pieces. */
  expenseShare: number;
  /** Extra money the shipping company kept (overweight, return shipping…). */
  courierCharges: number;
  /** Collected above what the company owed: gain from the shipping difference. */
  shippingGain: number;
  /** Margin − expense share − courier charges + shipping gain: what the order really earned. */
  netProfit: number;
  /** Expense share of one piece of this order. */
  perPiece: number;
  month: string;
  /** How many expense spreads cover this order's day (0 = no expense is spread over it). */
  spreads: number;
  costState: CostState;
  missingLines: number;
  /** Products of the order with no factory price yet (catalog IDs, each once). */
  missingProducts: string[];
  /** Order still waiting for confirmation: what it would bring once confirmed. */
  expected: boolean;
};

function moneyOf(order: Normalized, costs: Record<string, ProductCost | undefined>, spreads: Spread[]): OrderMoney {
  const pieces = piecesOf(order);
  const month = monthOf(order.day);
  const expected = !isSaleStatus(order.status);
  // Every expense spread over this order's day: its amount ÷ the pieces sold on its days. A pending order is counted
  // as if all the pending orders of those days were confirmed together, not as if it were alone.
  let perPiece = 0;
  let covering = 0;
  for (const spread of spreads) {
    if (order.day < spread.from || order.day > spread.to) continue;
    covering += 1;
    const base = spread.pieces + (expected ? spread.pendingPieces : 0);
    if (base > 0) perPiece += spread.expenses / base;
  }
  const { cost, costState, missingLines, missingProducts } = productsCostOf(order, costs);
  const margin = round(order.value - cost);
  const expenseShare = round(perPiece * pieces);
  return { missingProducts, sales: order.value, productsCost: cost, margin, expenseShare, courierCharges: order.charges, shippingGain: order.gain, netProfit: round(margin - expenseShare - order.charges + order.gain), perPiece: round(perPiece), month, spreads: covering, costState, missingLines, expected };
}

/** Money of every order that is sold or still waiting (cancelled and returned orders bring nothing). Keyed by order ID. */
export function orderFinance(input: { live: AnalyticsOrder[]; old: OldOrder[]; costs: Record<string, ProductCost | undefined>; expenses: Expense[]; transferred?: Record<string, number>; ledgerCharges?: Record<string, number> }): Record<string, OrderMoney> {
  const orders = normalizeOrders(input.live, input.old, input.transferred, input.ledgerCharges);
  const spreads = expenseSpreads(orders, input.expenses);
  return Object.fromEntries(orders.filter((order) => isSaleStatus(order.status) || order.status === "submitted").map((order) => [order.orderId, moneyOf(order, input.costs, spreads)]));
}

export function buildFinanceReport(input: {
  live: AnalyticsOrder[];
  old: OldOrder[];
  costs: Record<string, ProductCost | undefined>;
  expenses: Expense[];
  direct?: DirectSale[];
  /** Charges on a shipping company as a whole (not on one order): off the net profit on their own date. */
  companyCharges?: Pick<CompanyCharge, "date" | "amount">[];
  /** orderId → paid through company transfers (lib/shipment.ts transferredByOrder), for the shipping gain. */
  transferred?: Record<string, number>;
  /** orderId → charges entered as deductions in a transfer (lib/shipment.ts ledgerChargesByOrder): a cost like the order's own. */
  ledgerCharges?: Record<string, number>;
  from?: string | null;
  to?: string | null;
}): FinanceReport {
  const from = isDay(input.from) ? input.from : null;
  const to = isDay(input.to) ? input.to : null;
  const inRange = (day: string) => (!from || day >= from) && (!to || day <= to);

  const orders = normalizeOrders(input.live, input.old, input.transferred, input.ledgerCharges);
  const spreads = expenseSpreads(orders, input.expenses);
  const rows: FinanceOrderRow[] = [];
  let sales = 0;
  let productsCost = 0;
  let returnedValue = 0;
  let courierCharges = 0;
  let shippingGain = 0;
  const stage = (): FinanceStage => ({ orders: 0, pieces: 0, sales: 0, productsCost: 0, netProfit: 0 });
  const stages = { confirmed: stage(), delivered: stage(), pending: stage() };
  const addTo = (target: FinanceStage, pieces: number, money: OrderMoney) => {
    target.orders += 1;
    target.pieces += pieces;
    target.sales += money.sales;
    target.productsCost += money.productsCost;
    target.netProfit += money.netProfit;
  };
  for (const order of orders) {
    if (!inRange(order.day)) continue;
    // The company's extra charges are a cost whatever became of the order (a waiting order's are counted once it is sold).
    if (order.status !== "submitted") {
      courierCharges += order.charges;
      shippingGain += order.gain;
    }
    if (order.status === "submitted") addTo(stages.pending, piecesOf(order), moneyOf(order, input.costs, spreads));
    if (!isSaleStatus(order.status) && order.status !== "returned") continue;
    const pieces = piecesOf(order);
    if (order.status === "returned") {
      returnedValue += order.value;
      rows.push({ orderId: order.orderId, source: order.source, day: order.day, status: order.status, pieces, sales: 0, productsCost: 0, profit: 0, margin: 0, expenseShare: 0, courierCharges: order.charges, shippingGain: order.gain, netProfit: round(order.gain - order.charges), costState: "exact", missingLines: 0 });
      continue;
    }
    const money = moneyOf(order, input.costs, spreads);
    addTo(order.status === "delivered" ? stages.delivered : stages.confirmed, pieces, money);
    sales += order.value;
    productsCost += money.productsCost;
    rows.push({
      orderId: order.orderId,
      source: order.source,
      day: order.day,
      status: order.status,
      pieces,
      sales: order.value,
      productsCost: money.productsCost,
      profit: money.margin,
      margin: money.margin,
      expenseShare: money.expenseShare,
      courierCharges: money.courierCharges,
      shippingGain: money.shippingGain,
      netProfit: money.netProfit,
      costState: money.costState,
      missingLines: money.missingLines,
    });
  }

  const expenses = input.expenses.filter((expense) => inRange(expense.date));
  const deducted = expenses.filter((expense) => !NOT_DEDUCTED_CATEGORIES.includes(expense.category));
  const expensesTotal = round(deducted.reduce((sum, expense) => sum + expense.amount, 0));
  const stockPurchases = round(expenses.filter((expense) => NOT_DEDUCTED_CATEGORIES.includes(expense.category)).reduce((sum, expense) => sum + expense.amount, 0));
  const confirmed = rows.filter((row) => isSaleStatus(row.status));
  const direct = { count: 0, pieces: 0, sales: 0, productsCost: 0, extraCost: 0, profit: 0, missingCostLines: 0 };
  const personal = { count: 0, pieces: 0, cost: 0, missingCostLines: 0 };
  for (const sale of input.direct ?? []) {
    if (!inRange(sale.date)) continue;
    const value = directSaleMoney(sale);
    if (isPersonalTake(sale)) {
      personal.count += 1;
      personal.pieces += value.pieces;
      personal.cost += value.productsCost;
      personal.missingCostLines += value.missingCostLines;
      continue;
    }
    direct.count += 1;
    direct.pieces += value.pieces;
    direct.sales += value.sales;
    direct.productsCost += value.productsCost;
    direct.extraCost += value.extraCost;
    direct.profit += value.profit;
    direct.missingCostLines += value.missingCostLines;
  }
  courierCharges += companyChargesIn(input.companyCharges ?? [], from, to);
  const allSales = sales + direct.sales;
  const allProductsCost = productsCost + direct.productsCost;
  return {
    range: { from, to },
    // Direct sales are sales too; their extra cost (delivery, packaging) comes off the net profit. Pieces the
    // owner took for herself come off the stock purchases instead.
    totals: { sales: round(allSales), productsCost: round(allProductsCost), expenses: expensesTotal, courierCharges: round(courierCharges), shippingGain: round(shippingGain), stockPurchases, stockForSale: round(stockPurchases - personal.cost), netProfit: round(allSales - allProductsCost - expensesTotal - direct.extraCost - courierCharges + shippingGain) },
    personal: { ...personal, cost: round(personal.cost) },
    direct: { ...direct, sales: round(direct.sales), productsCost: round(direct.productsCost), extraCost: round(direct.extraCost), profit: round(direct.profit) },
    counts: {
      confirmedOrders: confirmed.length,
      returnedOrders: rows.length - confirmed.length,
      estimatedOrders: confirmed.filter((row) => row.costState === "estimated").length,
      missingCostOrders: confirmed.filter((row) => row.costState === "missing").length,
      expenses: expenses.length,
    },
    returnedValue: round(returnedValue),
    expensesByCategory: EXPENSE_CATEGORIES.map((category) => ({
      category: category.id,
      label: category.label,
      amount: round(expenses.filter((expense) => expense.category === category.id).reduce((sum, expense) => sum + expense.amount, 0)),
    })),
    stages: Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, { ...value, sales: round(value.sales), productsCost: round(value.productsCost), netProfit: round(value.netProfit) }])) as FinanceReport["stages"],
    orders: rows.toSorted((a, b) => b.day.localeCompare(a.day) || a.orderId.localeCompare(b.orderId)),
  };
}

// ── Pricing calculator ──────────────────────────────────────────────────────

/** Price of one piece inside the winter offer (offer price ÷ pieces in the offer). */
export function offerPiecePrice() {
  return Math.round(offerPrice() / (landingPromotion.options[0].pajamaCount + landingPromotion.options[0].wearableBlanketCount));
}

export type PricingInput = {
  /** Expenses to spread over the pieces (EGP). */
  expenses: number;
  /** Pieces the expenses are spread over (sold, or expected to sell, in the same period). */
  pieces: number;
  /** Wanted profit, % added on top of the full cost of a piece. */
  profitPercent: number;
};

export type PricingRow = {
  productId: string;
  name: string;
  cost: number;
  /** Share of the expenses carried by one piece. */
  expenseShare: number;
  fullCost: number;
  /** Current price of one piece (the offer's per-piece price for offer-only products). */
  currentPrice: number;
  inOfferOnly: boolean;
  currentProfit: number;
  /** Current profit as % of the full cost. */
  currentProfitPercent: number;
  /** Price that gives the wanted profit, rounded up to 5 EGP. */
  suggestedPrice: number;
};

const roundUpTo5 = (value: number) => Math.ceil(value / 5) * 5;

/** For every product with a factory cost: what one piece really costs with its share of the expenses, and the price for the wanted profit. */
export function pricingRows(products: { productId: string; name: string; cost: number | null; salePrice: number | null }[], input: PricingInput): PricingRow[] {
  const share = input.pieces > 0 && input.expenses > 0 ? input.expenses / input.pieces : 0;
  const percent = Number.isFinite(input.profitPercent) ? Math.max(0, input.profitPercent) : 0;
  return products.flatMap((product) => {
    if (product.cost === null) return [];
    const fullCost = round(product.cost + share);
    const currentPrice = product.salePrice ?? offerPiecePrice();
    const currentProfit = round(currentPrice - fullCost);
    return [{
      productId: product.productId,
      name: product.name,
      cost: product.cost,
      expenseShare: round(share),
      fullCost,
      currentPrice,
      inOfferOnly: product.salePrice === null,
      currentProfit,
      currentProfitPercent: fullCost > 0 ? Math.round((currentProfit / fullCost) * 1000) / 10 : 0,
      suggestedPrice: roundUpTo5(fullCost * (1 + percent / 100)),
    }];
  });
}
