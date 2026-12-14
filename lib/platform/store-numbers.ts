// Each store's numbers for the super admin's list: orders and sales of the last 30 days, all orders, products.
// "Sales" is what the store's own accounts tab calls sold (confirmed, shipped or delivered, less returns).
// Read-only: nothing here changes a store. Blue Mood is not in the list (it has its own dashboard).
import { cairoDay, moneyReport } from "../shop-money.ts";
import { countProducts } from "../shop-store.ts";
import { countOrders, ordersBetween } from "../shop-orders-store.ts";
import { isBm, type StoreId } from "../store-keys.ts";
import { cairoMonthStart } from "./plan-rules.ts";

export const NUMBERS_DAYS = 30;
const DAY_MS = 86_400_000;

/** monthOrders: since the 1st of this month in Cairo (what the plan's orders a month counts). */
export type StoreNumbers = { orders: number; sales: number; cancelled: number; allOrders: number; monthOrders: number; products: number };

/** The same sums as the store's own accounts tab (lib/shop-money.ts), over the last 30 days in Cairo. */
export function sumOrders(orders: Parameters<typeof moneyReport>[0], now = Date.now()): { orders: number; sales: number; cancelled: number } {
  const to = cairoDay(now);
  const from = cairoDay(now - (NUMBERS_DAYS - 1) * DAY_MS);
  const report = moneyReport(orders, [], from, to);
  const all = Object.values(report.orders).reduce((sum, count) => sum + count, 0);
  return { orders: all, sales: Math.round(report.sold.revenue), cancelled: report.orders.cancelled };
}

export async function loadStoreNumbers(storeId: StoreId, now = Date.now()): Promise<StoreNumbers | null> {
  if (isBm(storeId)) return null;
  // A day early, so the first Cairo day is whole; sumOrders keeps only the 30 Cairo days.
  const from = now - (NUMBERS_DAYS + 1) * DAY_MS;
  const [recent, counts, products] = await Promise.all([ordersBetween(storeId, from, now), countOrders(storeId, cairoMonthStart(now)), countProducts(storeId)]);
  return { ...sumOrders(recent, now), allOrders: counts.total, monthOrders: counts.since, products };
}

/** A few stores at a time, so a long list doesn't flood the database; a store that fails reads as null. */
export async function loadManyNumbers(storeIds: readonly StoreId[], now = Date.now()): Promise<Record<string, StoreNumbers | null>> {
  const result: Record<string, StoreNumbers | null> = {};
  for (let start = 0; start < storeIds.length; start += 5) {
    await Promise.all(
      storeIds.slice(start, start + 5).map(async (id) => {
        result[id] = await loadStoreNumbers(id, now).catch(() => null);
      }),
    );
  }
  return result;
}
