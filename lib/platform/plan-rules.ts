// Plans: what each plan allows (products, team seats, orders a month) and its monthly price (pure, tested).
import type { Plan } from "../repos/types.ts";

export const MAX_LIMIT = 1_000_000;
const PLAN_ID = /^[a-z0-9_-]{2,32}$/;

const whole = (value: unknown, min: number) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number >= min && number <= MAX_LIMIT ? number : null;
};

/** { id, name, price, products, staff, ordersPerMonth } from the plans screen → a plan, or the field that's wrong. */
export function sanitizePlan(raw: Record<string, unknown>): { plan: Plan } | { error: string } {
  const id = typeof raw.id === "string" ? raw.id.trim().toLowerCase() : "";
  if (!PLAN_ID.test(id)) return { error: "PLAN_ID_FORMAT" };
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 2 || name.length > 40) return { error: name.length < 2 ? "NAME_TOO_SHORT" : "NAME_TOO_LONG" };
  const products = whole(raw.products, 1);
  const staff = whole(raw.staff, 0);
  const orders = whole(raw.ordersPerMonth, 1);
  const price = whole(raw.price, 0);
  if (products === null || staff === null || orders === null || price === null) return { error: "LIMIT_FORMAT" };
  return { plan: { id, name, limits: { products, staff, orders_per_month: orders, price } } };
}

/** When this month started in Cairo (ms): orders since then count toward the plan's monthly orders. */
export function cairoMonthStart(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit" }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const utcMidnight = Date.UTC(Number(parts.year), Number(parts.month) - 1, 1);
  // Cairo's offset at that moment (UTC+2, or +3 in summer time).
  const shown = new Date(utcMidnight).toLocaleString("en-US", { timeZone: "Africa/Cairo", hour12: false });
  const offset = Date.parse(`${shown} UTC`) - utcMidnight;
  return utcMidnight - offset;
}

/** A line for the store's own dashboard once it nears its plan's orders a month (80 %) or reaches it. */
export function planNotice(monthOrders: number, limits: { orders_per_month: number } | null): string | null {
  if (!limits) return null;
  if (monthOrders >= limits.orders_per_month) return `المتجر وصل لحد الباقة: ${limits.orders_per_month} أوردر الشهر ده، والموقع وقف استقبال أوردرات جديدة لحد أول الشهر الجاي. كلمي إدارة المنصة لو محتاجة باقة أكبر.`;
  if (monthOrders >= Math.ceil(limits.orders_per_month * 0.8)) return `المتجر قرب من حد الباقة: ${monthOrders} من ${limits.orders_per_month} أوردر الشهر ده. لما يوصل للحد، الموقع هيوقف استقبال أوردرات لحد أول الشهر الجاي.`;
  return null;
}

export const productsFull = (count: number, limits: { products: number } | null) => limits !== null && count >= limits.products;
export const ordersFull = (count: number, limits: { orders_per_month: number } | null) => limits !== null && count >= limits.orders_per_month;
