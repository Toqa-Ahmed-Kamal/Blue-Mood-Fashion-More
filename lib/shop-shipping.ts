// Shipping companies of a store other than Blue Mood (pure, tested): what each company owes the store per order and
// in total. Same rules as Blue Mood's (lib/shipment.ts), without its transfers ledger and exchange trips:
// - The company collects the order from the customer (shipping included, less any deposit and pieces settled by the
//   store) and keeps the shipping fee and its extra charges. A delivered order owes: collection − fee − charges.
// - A cancelled order the company charged (or already paid for) owes the store −charges (the store owes it).
// - Delivered by the store itself (`self`): no company in between, nothing is kept out of the collection.
// - Collected = what the company paid over for the order; remaining = owed − collected.
// - Extra charges are a cost on the profit (lib/shop-money.ts takes them off the net).
import { chargesTotal, type Shipment } from "./shipment.ts";
import { collectAmount } from "./shop-order-tools.ts";
import type { ShopOrder } from "./shop-orders.ts";

export type ShopShipStage = "not-handed" | "with-courier" | "delivered" | "cancelled";
export const SHOP_SHIP_STAGES: { id: ShopShipStage; label: string }[] = [
  { id: "not-handed", label: "لسه مراحش للشركة" },
  { id: "with-courier", label: "مع شركة الشحن" },
  { id: "delivered", label: "اتسلم" },
  { id: "cancelled", label: "اتلغى / رجع" },
];

const round = (value: number) => Math.round(value * 100) / 100;

type MoneyOrder = Pick<ShopOrder, "status" | "total" | "returns" | "lines" | "deposit" | "shippingFee"> & { shipment?: Shipment };

export function shopShipStage(order: Pick<ShopOrder, "status">): ShopShipStage {
  if (order.status === "cancelled") return "cancelled";
  if (order.status === "delivered") return "delivered";
  if (order.status === "shipped") return "with-courier";
  return "not-handed";
}

/**
 * Money with the shipping company for one order (null fields while the order is not finished):
 * collection, fee (shipping it keeps), charges, expected (what it pays once delivered), owed, collected, remaining,
 * extra (paid above what was owed on a delivered order: the store's gain on the shipping difference).
 */
export function shopShipmentMoney(order: MoneyOrder) {
  const stage = shopShipStage(order);
  const self = order.shipment?.self === true;
  const collection = round(collectAmount(order));
  const charges = chargesTotal(order.shipment);
  const fee = self ? 0 : order.shippingFee ?? 0;
  const expected = round(collection - fee - (self ? 0 : charges));
  const collected = order.shipment?.collected ?? null;
  const backToCompany = stage === "cancelled" && (charges > 0 || (collected ?? 0) > 0);
  const owed = stage === "delivered" ? expected : backToCompany ? (self || charges === 0 ? 0 : round(-charges)) : null;
  const extra = stage === "delivered" && owed !== null ? Math.max(0, round((collected ?? 0) - Math.max(owed, 0))) : 0;
  const remaining = owed === null ? null : round(owed - (collected ?? 0));
  return { stage, self, collection, fee, charges, expected, owed, collected, remaining, extra };
}

export type ShopCompanyTotals = {
  company: string;
  orders: number;
  stages: Record<ShopShipStage, number>;
  /** Still with the company: what it will pay over once delivered. */
  onTheWay: number;
  charges: number;
  /** Finished orders: what it owes, what came in, what is left (above zero = the company owes the store). */
  owed: number;
  collected: number;
  remaining: number;
  /** Finished orders not fully settled. */
  openOrders: number;
  extra: number;
};

export const NO_COMPANY = "";

/** Totals per company over the orders that have a shipping box ("" = box without a company yet), busiest first. */
export function shopCompanyTotals(orders: readonly MoneyOrder[]): ShopCompanyTotals[] {
  const map = new Map<string, ShopCompanyTotals>();
  for (const order of orders) {
    if (!order.shipment) continue;
    const company = order.shipment.company;
    const row = map.get(company) ?? { company, orders: 0, stages: { "not-handed": 0, "with-courier": 0, delivered: 0, cancelled: 0 }, onTheWay: 0, charges: 0, owed: 0, collected: 0, remaining: 0, openOrders: 0, extra: 0 };
    map.set(company, row);
    const value = shopShipmentMoney(order);
    row.orders += 1;
    row.stages[value.stage] += 1;
    row.charges += value.charges;
    row.extra += value.extra;
    if (value.stage === "with-courier") row.onTheWay += value.expected;
    if (value.owed !== null) {
      row.owed += value.owed;
      row.collected += value.collected ?? 0;
      // The shipping-difference gain is profit, not money left to collect.
      const left = round((value.remaining ?? 0) + value.extra);
      row.remaining += left;
      if (Math.abs(left) >= 0.01) row.openOrders += 1;
    } else if (value.collected !== null) row.collected += value.collected;
  }
  return [...map.values()]
    .map((row) => ({ ...row, onTheWay: round(row.onTheWay), charges: round(row.charges), extra: round(row.extra), owed: round(row.owed), collected: round(row.collected), remaining: round(row.remaining) }))
    .toSorted((a, b) => (a.company === NO_COMPANY ? 1 : b.company === NO_COMPANY ? -1 : b.orders - a.orders || a.company.localeCompare(b.company, "ar")));
}
