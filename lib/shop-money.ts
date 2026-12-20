// Money of a store other than Blue Mood (pure, tested): expenses, and the report for a period.
//
//   sold        orders confirmed, shipped or delivered (a "new" order is not counted yet; cancelled never)
//   revenue     what the sold orders' products sold for (delivery fees are shown apart: they go to the courier)
//   cost        each line's cost as it was when ordered; lines without a cost are counted and shown
//   gross       revenue − cost;  net = gross − the period's expenses − extra charges the shipping companies kept
//               (overweight, return shipping…) on the period's orders, cancelled ones included
//   returns     pieces given back from a delivered order come off its revenue and cost
import { chargesTotal } from "./shipment.ts";
import { paidShare } from "./shop-marketing.ts";
import { returnedAmount, returnedByLine, swapAmount } from "./shop-order-tools.ts";
import type { ShopOrder, ShopOrderStatus } from "./shop-orders.ts";
import { MAX_PRICE } from "./shop.ts";

export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_RANGE_DAYS = 366;
export const MAX_EXPENSES = 2000;
const SOLD: readonly ShopOrderStatus[] = ["confirmed", "shipped", "delivered"];

export type ShopExpense = { id: string; date: string; name: string; amount: number; createdAt: string };

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** The calendar day in Cairo of an ISO time (YYYY-MM-DD). */
export const cairoDay = (iso: string | number | Date) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

export function newExpenseId(now = Date.now(), random = Math.random()) {
  return `e-${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;
}

export function sanitizeExpense(raw: unknown): { input: Omit<ShopExpense, "id" | "createdAt"> } | Fail {
  if (typeof raw !== "object" || raw === null) return fail("بيانات المصروف ناقصة.");
  const value = raw as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  if (name.length < 2) return fail("يرجى كتابة اسم المصروف.");
  const amount = Number(value.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_PRICE) return fail("المبلغ: يلزم رقم أكبر من صفر.");
  if (!isDay(value.date)) return fail("يرجى اختيار تاريخ المصروف.");
  return { input: { name, amount: Math.round(amount), date: value.date } };
}

export function parseExpense(raw: unknown): ShopExpense | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || !/^e-[a-z\d]{6,30}$/.test(value.id)) return null;
  const checked = sanitizeExpense(value);
  if ("error" in checked) return null;
  return { id: value.id, ...checked.input, createdAt: typeof value.createdAt === "string" ? value.createdAt : "" };
}

/** A period from the query: both days valid, from ≤ to, at most MAX_RANGE_DAYS. */
export function checkRange(from: unknown, to: unknown): { from: string; to: string } | Fail {
  if (!isDay(from) || !isDay(to)) return fail("يرجى اختيار الفترة.");
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days < 0) return fail("تاريخ النهاية قبل تاريخ البداية.");
  if (days >= MAX_RANGE_DAYS) return fail(`الفترة لا تزيد عن ${MAX_RANGE_DAYS} يومًا.`);
  return { from, to };
}

export type MoneyReport = {
  from: string;
  to: string;
  orders: Record<ShopOrderStatus, number>;
  sold: { orders: number; pieces: number; revenue: number; delivery: number };
  waiting: { orders: number; revenue: number };
  cost: number;
  linesWithoutCost: number;
  gross: number;
  expenses: number;
  /** Extra money the shipping companies kept on the period's orders (a cost, cancelled orders included). */
  shippingCharges: number;
  net: number;
  topProducts: { productId: string; name: string; pieces: number; revenue: number }[];
};

type ReportOrder = Pick<ShopOrder, "createdAt" | "status" | "lines" | "subtotal" | "shippingFee"> & Partial<Pick<ShopOrder, "returns" | "shipment" | "discount">>;

export function moneyReport(orders: readonly ReportOrder[], expenses: readonly Pick<ShopExpense, "date" | "amount">[], from: string, to: string): MoneyReport {
  const inRange = (day: string) => day >= from && day <= to;
  const counts: Record<ShopOrderStatus, number> = { new: 0, confirmed: 0, shipped: 0, delivered: 0, cancelled: 0 };
  const sold = { orders: 0, pieces: 0, revenue: 0, delivery: 0 };
  const waiting = { orders: 0, revenue: 0 };
  let cost = 0;
  let linesWithoutCost = 0;
  let shippingCharges = 0;
  const products = new Map<string, { productId: string; name: string; pieces: number; revenue: number }>();
  for (const order of orders) {
    if (!inRange(cairoDay(order.createdAt))) continue;
    counts[order.status] += 1;
    shippingCharges += chargesTotal(order.shipment);
    if (order.status === "new") {
      waiting.orders += 1;
      waiting.revenue += order.subtotal - (order.discount ?? 0);
    }
    if (!SOLD.includes(order.status)) continue;
    sold.orders += 1;
    // Pieces the customer gave back are out of the sale (their price and cost); pieces taken instead are in.
    // An offer's discount comes off (the returned pieces' share of it too, inside returnedAmount).
    sold.revenue += order.subtotal - (order.discount ?? 0) - returnedAmount(order) + swapAmount(order);
    sold.delivery += order.shippingFee ?? 0;
    const back = returnedByLine(order);
    for (const line of order.lines) {
      const id = `${line.productId}|${line.size}|${line.color}`;
      const given = Math.min(line.quantity, back.get(id) ?? 0);
      back.set(id, (back.get(id) ?? 0) - given);
      const quantity = line.quantity - given;
      sold.pieces += quantity;
      if (line.cost === null || line.cost === undefined) linesWithoutCost += 1;
      else cost += line.cost * quantity;
      const entry = products.get(line.productId) ?? { productId: line.productId, name: line.name, pieces: 0, revenue: 0 };
      entry.pieces += quantity;
      entry.revenue += Math.round(line.price * quantity * paidShare(order) * 100) / 100;
      products.set(line.productId, entry);
    }
    for (const item of order.returns ?? []) {
      const swap = item.outcome === "exchange" ? item.swap : undefined;
      if (!swap) continue;
      sold.pieces += swap.quantity;
      if (swap.cost === null || swap.cost === undefined) linesWithoutCost += 1;
      else cost += swap.cost * swap.quantity;
      const entry = products.get(swap.productId) ?? { productId: swap.productId, name: swap.name, pieces: 0, revenue: 0 };
      entry.pieces += swap.quantity;
      entry.revenue += swap.price;
      products.set(swap.productId, entry);
    }
  }
  const spent = expenses.filter((expense) => inRange(expense.date)).reduce((sum, expense) => sum + expense.amount, 0);
  const gross = sold.revenue - cost;
  return {
    from,
    to,
    orders: counts,
    sold,
    waiting,
    cost,
    linesWithoutCost,
    gross,
    expenses: spent,
    shippingCharges: Math.round(shippingCharges * 100) / 100,
    net: Math.round((gross - spent - shippingCharges) * 100) / 100,
    topProducts: [...products.values()].sort((a, b) => b.revenue - a.revenue || b.pieces - a.pieces).slice(0, 10),
  };
}
