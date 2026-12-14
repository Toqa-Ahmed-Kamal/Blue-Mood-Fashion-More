// Order tools of a store other than Blue Mood (pure, tested): deposit, shipping steps, cancel reason, pieces
// given back, what the courier collects, ready texts (shipping company, WhatsApp), the orders' filters and the
// customers list. Storage applies the changes in lib/shop-orders-store.ts (changeOrder).
import { cleanEgyptPhone, MAX_PRICE, type ShopProduct } from "./shop.ts";
import { sanitizeShipment } from "./shipment.ts";
import { paidShare } from "./shop-marketing.ts";
import { CANCEL_REASONS, isCancelReason, MAX_QUANTITY, STATUS_LABELS, type CancelReason, type ShopCustomer, type ShopOrder, type ShopOrderStatus, type ShopReturn, type ShopSwap } from "./shop-orders.ts";

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
type StockLine = { productId: string; quantity: number };
const lineKey = (line: { productId: string; size: string; color: string }) => `${line.productId}|${line.size}|${line.color}`;
const egp = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

export type CourierStep = "packed" | "notified";
export type SwapInput = { productId: string; size: string; color: string; quantity: number; /** All the pieces; null = the catalog price. */ price: number | null };
export type ReturnInput = { productId: string; size: string; color: string; quantity: number; outcome: "refund" | "exchange"; via: "courier" | "me"; swap?: SwapInput };
export type OrderChange =
  | { kind: "deposit"; amount: number | null }
  | { kind: "courier"; step: CourierStep; done: boolean }
  | { kind: "cancelReason"; reason: CancelReason | null }
  | { kind: "returns"; returns: ReturnInput[] }
  | { kind: "shipment"; raw: unknown };

/** One change from the dashboard: { deposit }, { courier: { step, done } }, { cancelReason } or { returns: [...] }. */
export function parseOrderChange(body: Record<string, unknown>): OrderChange | null | Fail {
  if (body.deposit !== undefined) {
    if (body.deposit === null || body.deposit === "") return { kind: "deposit", amount: null };
    const amount = Number(body.deposit);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_PRICE) return fail("مبلغ العربون: يلزم رقم أكبر من صفر.");
    return { kind: "deposit", amount: Math.round(amount) };
  }
  if (body.courier !== undefined) {
    const value = typeof body.courier === "object" && body.courier !== null ? (body.courier as Record<string, unknown>) : {};
    if ((value.step !== "packed" && value.step !== "notified") || typeof value.done !== "boolean") return fail("خطوة الشحن غير صحيحة.");
    return { kind: "courier", step: value.step, done: value.done };
  }
  if (body.cancelReason !== undefined) {
    if (body.cancelReason === null || body.cancelReason === "") return { kind: "cancelReason", reason: null };
    if (!isCancelReason(body.cancelReason)) return fail("يرجى اختيار سبب من القائمة.");
    return { kind: "cancelReason", reason: body.cancelReason };
  }
  if (body.shipment !== undefined) return { kind: "shipment", raw: body.shipment };
  if (body.returns !== undefined) {
    if (!Array.isArray(body.returns)) return fail("بيانات المرتجع غير صحيحة.");
    const returns: ReturnInput[] = [];
    for (const item of body.returns.slice(0, 60)) {
      if (typeof item !== "object" || item === null) return fail("بيانات المرتجع غير صحيحة.");
      const value = item as Record<string, unknown>;
      const quantity = Math.floor(Number(value.quantity));
      if (typeof value.productId !== "string" || !Number.isFinite(quantity) || quantity < 0) return fail("بيانات المرتجع غير صحيحة.");
      const outcome = value.outcome === undefined || value.outcome === null || value.outcome === "" ? "refund" : value.outcome;
      const via = value.via === undefined || value.via === null || value.via === "" ? "courier" : value.via;
      if ((outcome !== "refund" && outcome !== "exchange") || (via !== "courier" && via !== "me")) return fail("بيانات المرتجع غير صحيحة.");
      let swap: SwapInput | undefined;
      if (outcome === "exchange") {
        const raw = typeof value.swap === "object" && value.swap !== null ? (value.swap as Record<string, unknown>) : {};
        const swapQuantity = Number(raw.quantity);
        if (typeof raw.productId !== "string" || !raw.productId) return fail("يرجى اختيار المنتج البديل.");
        if (!Number.isInteger(swapQuantity) || swapQuantity < 1 || swapQuantity > MAX_QUANTITY) return fail("كمية المنتج البديل غير صحيحة.");
        const price = raw.price === undefined || raw.price === null || raw.price === "" ? null : Number(raw.price);
        if (price !== null && (!Number.isFinite(price) || price < 0 || price > MAX_PRICE * MAX_QUANTITY)) return fail("سعر المنتج البديل غير صحيح.");
        swap = { productId: raw.productId, size: typeof raw.size === "string" ? raw.size : "", color: typeof raw.color === "string" ? raw.color : "", quantity: swapQuantity, price: price === null ? null : Math.round(price * 100) / 100 };
      }
      if (quantity > 0) returns.push({ productId: value.productId, size: typeof value.size === "string" ? value.size : "", color: typeof value.color === "string" ? value.color : "", quantity, outcome, via, ...(swap ? { swap } : {}) });
    }
    return { kind: "returns", returns };
  }
  return null;
}

/**
 * Applies one change. Returns the new order and the pieces to give back to / take from stock (returns only),
 * or the reason it is refused.
 */
export function applyOrderChange(order: ShopOrder, change: OrderChange, now = new Date(), products: readonly ShopProduct[] = []): { order: ShopOrder; give: StockLine[]; take: StockLine[] } | Fail {
  const at = now.toISOString();
  const same = { give: [] as StockLine[], take: [] as StockLine[] };
  if (change.kind === "deposit") {
    const { deposit: _previous, ...rest } = order;
    void _previous;
    if (change.amount === null) return { order: rest, ...same };
    if (order.status === "cancelled") return fail("لا يُسجل عربون لطلب ملغي.");
    if (change.amount > order.total) return fail("العربون أكبر من إجمالي الطلب.");
    return { order: { ...rest, deposit: { amount: change.amount, at } }, ...same };
  }
  if (change.kind === "courier") {
    if (change.done && order.status !== "new" && order.status !== "confirmed") return fail("خطوات الشحن للطلبات الجديدة أو المؤكدة فقط.");
    const courier = { ...order.courier };
    const field = change.step === "packed" ? "packedAt" : "notifiedAt";
    if (change.done) courier[field] ??= at;
    else delete courier[field];
    const { courier: _previous, ...rest } = order;
    void _previous;
    return { order: courier.packedAt || courier.notifiedAt ? { ...rest, courier } : rest, ...same };
  }
  if (change.kind === "shipment") {
    // The whole box each time (company, tracking, charges, collected); exchange trips are Blue Mood's only.
    const raw = change.raw && typeof change.raw === "object" && !Array.isArray(change.raw) ? { ...(change.raw as Record<string, unknown>), trips: undefined } : change.raw;
    const checked = sanitizeShipment(raw, order.shipment, now);
    if ("error" in checked) return fail(checked.error);
    const { shipment: _previous, ...rest } = order;
    void _previous;
    if (!checked.shipment) return { order: rest, ...same };
    const { trips: _trips, ...shipment } = checked.shipment;
    void _trips;
    return { order: { ...rest, shipment }, ...same };
  }
  if (change.kind === "cancelReason") {
    if (order.status !== "cancelled") return fail("سبب الإلغاء للطلبات الملغاة فقط.");
    const { cancelReason: _previous, ...rest } = order;
    void _previous;
    return { order: change.reason ? { ...rest, cancelReason: change.reason } : rest, ...same };
  }
  // Pieces given back: the full list, each one a line of the order, never more than ordered.
  if (order.status !== "delivered") return fail("المرتجع يُسجل للطلبات المسلّمة فقط.");
  const ordered = new Map<string, number>();
  for (const line of order.lines) ordered.set(lineKey(line), (ordered.get(lineKey(line)) ?? 0) + line.quantity);
  const merged = new Map<string, ReturnInput>();
  for (const item of change.returns) {
    const id = lineKey(item);
    if (!ordered.has(id)) return fail("أحد المنتجات المرتجعة ليس في الطلب.");
    const quantity = (merged.get(id)?.quantity ?? 0) + item.quantity;
    if (quantity > (ordered.get(id) ?? 0)) return fail("الكمية المرتجعة أكبر من الكمية المطلوبة.");
    merged.set(id, { ...item, quantity });
  }
  const before = new Map((order.returns ?? []).map((item) => [lineKey(item), item]));
  const returns: ShopReturn[] = [];
  for (const item of merged.values()) {
    const kept = before.get(lineKey(item));
    let swap: ShopSwap | undefined;
    if (item.outcome === "exchange" && item.swap) {
      const input = item.swap;
      const product = products.find((entry) => entry.id === input.productId);
      if (!product) return fail("المنتج البديل غير موجود في المتجر.");
      if (product.sizes.length ? !product.sizes.includes(input.size) : input.size) return fail(`يرجى اختيار المقاس لـ "${product.name}".`);
      if (product.colors.length ? !product.colors.includes(input.color) : input.color) return fail(`يرجى اختيار اللون لـ "${product.name}".`);
      // Cost and time stay the ones taken when this product was first saved as the swap.
      const previous = kept?.swap && kept.swap.productId === input.productId ? kept.swap : undefined;
      swap = {
        productId: product.id, size: input.size, color: input.color, quantity: input.quantity, name: product.name,
        price: input.price ?? product.price * input.quantity, cost: previous ? previous.cost : product.cost, at: previous?.at ?? at,
      };
    } else if (item.outcome === "exchange") return fail("يرجى اختيار المنتج البديل.");
    const { swap: _input, ...plain } = item;
    void _input;
    returns.push({ ...plain, at: kept && kept.quantity === item.quantity ? kept.at : at, ...(swap ? { swap } : {}) });
  }
  // Stock per product: pieces given back come in, pieces taken instead go out (netted, so one can cover the other).
  const net = new Map<string, number>();
  const add = (productId: string, quantity: number) => net.set(productId, (net.get(productId) ?? 0) + quantity);
  for (const item of order.returns ?? []) {
    add(item.productId, -item.quantity);
    if (item.outcome === "exchange" && item.swap) add(item.swap.productId, item.swap.quantity);
  }
  for (const item of returns) {
    add(item.productId, item.quantity);
    if (item.swap) add(item.swap.productId, -item.swap.quantity);
  }
  const give: StockLine[] = [];
  const take: StockLine[] = [];
  for (const [productId, delta] of net) {
    if (delta > 0) give.push({ productId, quantity: delta });
    if (delta < 0) take.push({ productId, quantity: -delta });
  }
  const { returns: _previous, ...rest } = order;
  void _previous;
  return { order: returns.length ? { ...rest, returns } : rest, give, take };
}

/** Pieces given back per order line ("product|size|colour" → quantity). */
export function returnedByLine(order: Pick<ShopOrder, "returns">): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of order.returns ?? []) map.set(lineKey(item), (map.get(lineKey(item)) ?? 0) + item.quantity);
  return map;
}

type Discounted = { subtotal?: number; discount?: number };
/** Share of the list price the customer paid (an offer discount is spread over the order's products). */
const share = (order: Discounted) => (order.subtotal !== undefined && order.discount ? paidShare({ subtotal: order.subtotal, discount: order.discount }) : 1);

/** What the given-back pieces were sold for (after the order's offer discount, spread over its products). */
export function returnedAmount(order: Pick<ShopOrder, "returns" | "lines"> & Discounted): number {
  const back = returnedByLine(order);
  let amount = 0;
  for (const line of order.lines) {
    const quantity = Math.min(line.quantity, back.get(lineKey(line)) ?? 0);
    amount += quantity * line.price;
    back.set(lineKey(line), (back.get(lineKey(line)) ?? 0) - quantity);
  }
  return Math.round(amount * share(order) * 100) / 100;
}

/** What the pieces taken instead were sold for. */
export function swapAmount(order: Pick<ShopOrder, "returns">): number {
  return Math.round((order.returns ?? []).reduce((sum, item) => sum + (item.outcome === "exchange" && item.swap ? item.swap.price : 0), 0) * 100) / 100;
}

/** The order's value after the returns: total, less the given-back pieces, plus the pieces taken instead. */
export function valueAfterReturns(order: Pick<ShopOrder, "total" | "returns" | "lines"> & Discounted): number {
  return Math.round((order.total - returnedAmount(order) + swapAmount(order)) * 100) / 100;
}

/** One return's money with the customer: + the customer pays the difference, − the customer gets money back. */
export function shopReturnDifference(order: Pick<ShopOrder, "lines"> & Discounted, item: ShopReturn): number {
  const lines = order.lines.filter((line) => lineKey(line) === lineKey(item));
  const unit = (lines[0]?.price ?? 0) * share(order);
  const back = unit * item.quantity;
  return Math.round(((item.outcome === "exchange" && item.swap ? item.swap.price : 0) - back) * 100) / 100;
}

/** Settled with the customer by the store itself (+ paid to the store, − given back): not through the courier. */
export function settledByStore(order: Pick<ShopOrder, "returns" | "lines"> & Discounted): number {
  return Math.round((order.returns ?? []).filter((item) => item.via === "me").reduce((sum, item) => sum + shopReturnDifference(order, item), 0) * 100) / 100;
}

/**
 * What the courier collects from the customer: the value after the returns, less any deposit and less what the
 * store settled with the customer itself.
 */
export function collectAmount(order: Pick<ShopOrder, "total" | "returns" | "lines" | "deposit"> & Discounted): number {
  return Math.max(0, valueAfterReturns(order) - (order.deposit?.amount ?? 0) - settledByStore(order));
}

const pieces = (order: Pick<ShopOrder, "lines">) => order.lines.reduce((sum, line) => sum + line.quantity, 0);

/** The text a shipping company asks for, ready to paste: no product names or prices, only the pieces and the amount. */
export function courierText(order: Pick<ShopOrder, "number" | "total" | "returns" | "lines" | "deposit">, customer: ShopCustomer): string {
  return [
    `الاسم: ${customer.name}`,
    `الموبايل: ${customer.phone}`,
    `المحافظة: ${customer.governorate}`,
    `المنطقة: ${customer.area}`,
    `العنوان: ${customer.address}`,
    `المحتوى: ${pieces(order)} قطعة`,
    `المبلغ المطلوب تحصيله: ${egp(collectAmount(order))}`,
    `رقم الطلب: ${order.number}`,
    ...(customer.notes ? [`ملاحظات: ${customer.notes}`] : []),
  ].join("\n");
}

const optionsOf = (line: { size: string; color: string }) => [line.size, line.color].filter(Boolean).join(" · ");

/** Ready WhatsApp messages for an order (neutral texts; the store's name signs them). */
export function orderMessages(storeName: string, order: Pick<ShopOrder, "number" | "lines" | "subtotal" | "shippingFee" | "total" | "deposit" | "returns"> & Discounted, customer: ShopCustomer): { id: string; label: string; text: string }[] {
  const lines = order.lines.map((line) => `- ${line.name}${optionsOf(line) ? ` (${optionsOf(line)})` : ""} × ${line.quantity}`).join("\n");
  const fee = order.shippingFee === null ? "يُحدد معكم" : order.shippingFee === 0 ? "مجاني" : egp(order.shippingFee);
  const hello = `مرحبًا ${customer.name}،`;
  const sign = storeName ? `\n${storeName}` : "";
  return [
    {
      id: "confirm",
      label: "تأكيد الطلب",
      text: `${hello}\nنشكركم على طلبكم رقم ${order.number}:\n${lines}\nالمنتجات: ${egp(order.subtotal)}${order.discount ? `\nخصم العروض: ${egp(order.discount)}` : ""}\nالتوصيل: ${fee}\nالإجمالي: ${egp(order.total)}${order.deposit ? `\nالعربون المدفوع: ${egp(order.deposit.amount)}\nالمطلوب عند الاستلام: ${egp(collectAmount(order))}` : ""}\nالعنوان: ${customer.governorate} – ${customer.area} – ${customer.address}\nبرجاء الرد بكلمة "تأكيد" لتجهيز الطلب.${sign}`,
    },
    { id: "address", label: "مراجعة العنوان", text: `${hello}\nبخصوص الطلب رقم ${order.number}، برجاء إرسال العنوان بالتفصيل وأقرب علامة مميزة.${sign}` },
    { id: "shipped", label: "الطلب في الطريق", text: `${hello}\nتم تسليم طلبكم رقم ${order.number} لشركة الشحن، وسيتواصل معكم المندوب قريبًا.\nالمطلوب عند الاستلام: ${egp(collectAmount(order))}.${sign}` },
    { id: "no-answer", label: "لم نتمكن من الوصول إليكم", text: `${hello}\nحاولنا الاتصال بكم بخصوص الطلب رقم ${order.number} ولم نتمكن من الوصول إليكم. برجاء الرد لتأكيد الطلب.${sign}` },
    { id: "general", label: "رسالة عامة", text: `${hello}\nبخصوص الطلب رقم ${order.number}:${sign}` },
  ];
}

// ── Filters ────────────────────────────────────────────────────────────────
export const ORDER_FACTS = [
  { id: "awaiting", yes: "بانتظار رد العميل", no: "ليس بانتظار رد" },
  { id: "deposit", yes: "دفع عربون", no: "بدون عربون" },
  { id: "packed", yes: "تم التجهيز للشحن", no: "لم يُجهز بعد" },
  { id: "notified", yes: "تم إبلاغ شركة الشحن", no: "لم تُبلغ شركة الشحن" },
  { id: "returns", yes: "فيه مرتجع", no: "بدون مرتجع" },
] as const;
export type OrderFact = (typeof ORDER_FACTS)[number]["id"];
export type OrderFilters = { statuses: ShopOrderStatus[]; facts: Partial<Record<OrderFact, boolean>>; governorate: string; from: string; to: string; query: string; reason: CancelReason | "" };
export const NO_FILTERS: OrderFilters = { statuses: [], facts: {}, governorate: "", from: "", to: "", query: "", reason: "" };

type FilterOrder = Pick<ShopOrder, "number" | "createdAt" | "status" | "governorate" | "deposit" | "courier" | "returns" | "awaitingReplyAt" | "cancelReason"> & { customer: ShopCustomer | null };

export function hasFact(order: FilterOrder, fact: OrderFact): boolean {
  if (fact === "awaiting") return Boolean(order.awaitingReplyAt) && (order.status === "new" || order.status === "confirmed");
  if (fact === "deposit") return Boolean(order.deposit);
  if (fact === "packed") return Boolean(order.courier?.packedAt);
  if (fact === "notified") return Boolean(order.courier?.notifiedAt);
  return Boolean(order.returns?.length);
}

const cairoDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const digits = (value: string) => value.replace(/\D/g, "");

export function matchesOrder(order: FilterOrder, filters: OrderFilters, ignore?: "statuses"): boolean {
  if (ignore !== "statuses" && filters.statuses.length && !filters.statuses.includes(order.status)) return false;
  for (const [fact, wanted] of Object.entries(filters.facts) as [OrderFact, boolean | undefined][]) if (wanted !== undefined && hasFact(order, fact) !== wanted) return false;
  if (filters.governorate && (order.customer?.governorate || order.governorate) !== filters.governorate) return false;
  if (filters.reason && order.cancelReason !== filters.reason) return false;
  if (filters.from || filters.to) {
    const day = cairoDay(order.createdAt);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
  }
  const needle = filters.query.trim().toLowerCase();
  if (needle) {
    const phone = digits(needle);
    const hit = String(order.number).includes(needle) || Boolean(order.customer?.name.toLowerCase().includes(needle)) || Boolean(phone.length >= 3 && order.customer && (digits(order.customer.phone).includes(phone)));
    if (!hit) return false;
  }
  return true;
}

export const cancelReasonLabel = (reason: CancelReason) => CANCEL_REASONS.find((item) => item.id === reason)?.label ?? "";
export const statusLabel = (status: ShopOrderStatus) => STATUS_LABELS[status];

// ── Customers ──────────────────────────────────────────────────────────────
export type CustomerRow = { name: string; phone: string; governorate: string; area: string; orders: number; sold: number; spent: number; cancelled: number; lastOrderAt: string; lastOrder: number };
const SOLD: readonly ShopOrderStatus[] = ["confirmed", "shipped", "delivered"];

/** One row per phone number (newest name and place), with their orders, what they bought and their last order. */
export function customerList(orders: readonly (Pick<ShopOrder, "number" | "createdAt" | "status" | "total" | "lines" | "returns" | "deposit"> & { customer: ShopCustomer | null })[]): CustomerRow[] {
  const rows = new Map<string, CustomerRow>();
  for (const order of [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!order.customer) continue;
    const phone = cleanEgyptPhone(order.customer.phone) ?? order.customer.phone;
    const row = rows.get(phone) ?? { name: "", phone, governorate: "", area: "", orders: 0, sold: 0, spent: 0, cancelled: 0, lastOrderAt: "", lastOrder: 0 };
    row.name = order.customer.name;
    row.governorate = order.customer.governorate;
    row.area = order.customer.area;
    row.orders += 1;
    if (order.status === "cancelled") row.cancelled += 1;
    if (SOLD.includes(order.status)) {
      row.sold += 1;
      row.spent += valueAfterReturns(order);
    }
    row.lastOrderAt = order.createdAt;
    row.lastOrder = order.number;
    rows.set(phone, row);
  }
  return [...rows.values()].sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt));
}

/** An order without what pieces cost the store (for staff without the money screen): lines and pieces taken instead. */
export function withoutCosts<T extends Pick<ShopOrder, "lines" | "returns">>(order: T): T {
  return {
    ...order,
    lines: order.lines.map((line) => ({ ...line, cost: null })),
    ...(order.returns ? { returns: order.returns.map((item) => (item.swap ? { ...item, swap: { ...item.swap, cost: null } } : item)) } : {}),
  };
}
