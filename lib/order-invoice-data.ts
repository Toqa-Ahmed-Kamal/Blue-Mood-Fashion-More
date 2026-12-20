// What an invoice shows, built from an order (pure, tested): Blue Mood's orders (site / Telegram) and every other
// store's orders. Neutral texts (the customer reads them). components/order-invoice.tsx draws it.
import type { UnifiedOrder } from "./all-orders.ts";
import type { OrderStatus } from "./analytics-report.ts";
import { returnedAmount as bmReturned, swapLines, swapValue } from "./order-returns.ts";
import { findProduct } from "./site-data.ts";
import { returnedAmount as shopReturned, swapAmount, valueAfterReturns } from "./shop-order-tools.ts";
import type { ShopCustomer, ShopOrder, ShopOrderStatus } from "./shop-orders.ts";

export type InvoiceLine = { name: string; detail: string; quantity: number; /** null = included in the offer price. */ total: number | null };
export type InvoiceRow = { label: string; amount: number | null; /** Shown instead of the amount. */ text?: string; minus?: boolean; grand?: boolean };
export type InvoiceData = {
  storeName: string;
  number: string;
  createdAt: string;
  customer: { name: string; phone: string; governorate: string; area: string; address: string };
  /** A line above the pieces (the offer and its price), "" when none. */
  offer: string;
  lines: InvoiceLine[];
  rows: InvoiceRow[];
  status: string;
};

const round = (value: number) => Math.round(value * 100) / 100;
const egp = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;
const LATER = "يُحدد لاحقًا";

const BM_STATUS: Record<OrderStatus, string> = { submitted: "قيد المراجعة", confirmed: "مؤكد", delivered: "تم التسليم", cancelled: "ملغي", returned: "مرتجع" };

/** A Blue Mood order (site or Telegram). */
export function bmInvoice(order: UnifiedOrder, storeName = "Blue Mood"): InvoiceData {
  const back = bmReturned(order.returns);
  const swapped = swapValue(order.returns);
  const rows: InvoiceRow[] = [];
  const itemsTotal = order.products.reduce((sum, product) => sum + (product.unitPrice ?? 0) * product.quantity, 0);
  if (order.offerPrice > 0 || itemsTotal > 0) rows.push({ label: "المنتجات", amount: round(order.offerPrice + itemsTotal) });
  rows.push(order.shippingCost === null ? { label: "الشحن", amount: null, text: LATER } : { label: "الشحن", amount: order.shippingCost });
  rows.push(order.total === null ? { label: "الإجمالي", amount: null, text: `${egp(order.value)} + الشحن`, grand: true } : { label: "الإجمالي", amount: order.total, grand: true });
  if (back > 0) rows.push({ label: "قطع مرتجعة", amount: back, minus: true });
  if (swapped > 0) rows.push({ label: "قطع بديلة", amount: swapped });
  if (order.deposit) rows.push({ label: "عربون مدفوع", amount: order.deposit.amount, minus: true });
  if ((back > 0 || swapped > 0 || order.deposit) && order.total !== null) rows.push({ label: "المتبقي", amount: round(Math.max(0, order.total - back + swapped - (order.deposit?.amount ?? 0))), grand: true });
  return {
    storeName,
    number: order.orderId,
    createdAt: order.createdAt,
    customer: { name: order.customerName, phone: order.phone, governorate: order.governorate, area: order.area, address: order.address },
    offer: order.offerPrice > 0 ? `${order.offerName} — ${egp(order.offerPrice)}` : "",
    lines: [
      ...order.products.map((product) => ({ name: product.name, detail: product.size, quantity: product.quantity, total: product.unitPrice === null ? null : round(product.unitPrice * product.quantity) })),
      // Pieces taken instead of returned ones.
      ...swapLines(order.returns).map((line) => ({ name: findProduct(line.modelId)?.name ?? line.modelId, detail: "قطعة بديلة", quantity: line.quantity, total: line.price })),
    ],
    rows,
    status: BM_STATUS[order.status],
  };
}

const SHOP_STATUS: Record<ShopOrderStatus, string> = { new: "قيد المراجعة", confirmed: "مؤكد", shipped: "تم الشحن", delivered: "تم التسليم", cancelled: "ملغي" };

/** An order of a store other than Blue Mood. */
export function shopInvoice(order: Pick<ShopOrder, "number" | "createdAt" | "status" | "lines" | "subtotal" | "shippingFee" | "total" | "governorate" | "deposit" | "returns" | "discount" | "offers">, customer: ShopCustomer | null, storeName: string): InvoiceData {
  const back = shopReturned(order);
  const swapped = swapAmount(order);
  const rows: InvoiceRow[] = [{ label: "المنتجات", amount: order.subtotal }];
  if (order.discount) rows.push({ label: order.offers?.length ? `خصم ${order.offers.map((item) => item.name).join(" + ")}` : "خصم العرض", amount: order.discount, minus: true });
  rows.push(order.shippingFee === null ? { label: "التوصيل", amount: null, text: LATER } : { label: "التوصيل", amount: order.shippingFee });
  rows.push({ label: "الإجمالي", amount: order.total, grand: true });
  if (back > 0) rows.push({ label: "قطع مرتجعة", amount: back, minus: true });
  if (swapped > 0) rows.push({ label: "قطع بديلة", amount: swapped });
  if (order.deposit) rows.push({ label: "عربون مدفوع", amount: order.deposit.amount, minus: true });
  if (back > 0 || swapped > 0 || order.deposit) rows.push({ label: "المتبقي", amount: round(Math.max(0, valueAfterReturns(order) - (order.deposit?.amount ?? 0))), grand: true });
  return {
    storeName,
    number: String(order.number),
    createdAt: order.createdAt,
    customer: { name: customer?.name ?? "", phone: customer?.phone ?? "", governorate: customer?.governorate || order.governorate, area: customer?.area ?? "", address: customer?.address ?? "" },
    offer: "",
    lines: [
      ...order.lines.map((line) => ({ name: line.name, detail: [line.size, line.color].filter(Boolean).join(" · "), quantity: line.quantity, total: round(line.price * line.quantity) })),
      // Pieces taken instead of returned ones.
      ...(order.returns ?? []).flatMap((item) => (item.outcome === "exchange" && item.swap ? [{ name: item.swap.name, detail: ["قطعة بديلة", item.swap.size, item.swap.color].filter(Boolean).join(" · "), quantity: item.swap.quantity, total: item.swap.price }] : [])),
    ],
    rows,
    status: SHOP_STATUS[order.status],
  };
}
