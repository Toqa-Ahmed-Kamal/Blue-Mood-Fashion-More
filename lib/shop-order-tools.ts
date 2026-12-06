// Order tools of a store other than Blue Mood (pure, tested): deposit, shipping steps, cancel reason, pieces
// given back, what the courier collects, ready texts (shipping company, WhatsApp), the orders' filters and the
// customers list. Storage applies the changes in lib/shop-orders-store.ts (changeOrder).
import { cleanEgyptPhone, MAX_PRICE } from "./shop.ts";
import { CANCEL_REASONS, isCancelReason, STATUS_LABELS, type CancelReason, type ShopCustomer, type ShopOrder, type ShopOrderStatus, type ShopReturn } from "./shop-orders.ts";

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
type StockLine = { productId: string; quantity: number };
const lineKey = (line: { productId: string; size: string; color: string }) => `${line.productId}|${line.size}|${line.color}`;
const egp = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

export type CourierStep = "packed" | "notified";
export type ReturnInput = { productId: string; size: string; color: string; quantity: number };
export type OrderChange =
  | { kind: "deposit"; amount: number | null }
  | { kind: "courier"; step: CourierStep; done: boolean }
  | { kind: "cancelReason"; reason: CancelReason | null }
  | { kind: "returns"; returns: ReturnInput[] };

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
  if (body.returns !== undefined) {
    if (!Array.isArray(body.returns)) return fail("بيانات المرتجع غير صحيحة.");
    const returns: ReturnInput[] = [];
    for (const item of body.returns.slice(0, 60)) {
      if (typeof item !== "object" || item === null) return fail("بيانات المرتجع غير صحيحة.");
      const value = item as Record<string, unknown>;
      const quantity = Math.floor(Number(value.quantity));
      if (typeof value.productId !== "string" || !Number.isFinite(quantity) || quantity < 0) return fail("بيانات المرتجع غير صحيحة.");
      if (quantity > 0) returns.push({ productId: value.productId, size: typeof value.size === "string" ? value.size : "", color: typeof value.color === "string" ? value.color : "", quantity });
    }
    return { kind: "returns", returns };
  }
  return null;
}

/**
 * Applies one change. Returns the new order and the pieces to give back to / take from stock (returns only),
 * or the reason it is refused.
 */
export function applyOrderChange(order: ShopOrder, change: OrderChange, now = new Date()): { order: ShopOrder; give: StockLine[]; take: StockLine[] } | Fail {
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
  const returns: ShopReturn[] = [...merged.values()].map((item) => {
    const kept = before.get(lineKey(item));
    return { ...item, at: kept && kept.quantity === item.quantity ? kept.at : at };
  });
  const give: StockLine[] = [];
  const take: StockLine[] = [];
  for (const id of new Set([...before.keys(), ...merged.keys()])) {
    const delta = (merged.get(id)?.quantity ?? 0) - (before.get(id)?.quantity ?? 0);
    const productId = id.split("|")[0];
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

/** What the given-back pieces were sold for. */
export function returnedAmount(order: Pick<ShopOrder, "returns" | "lines">): number {
  const back = returnedByLine(order);
  let amount = 0;
  for (const line of order.lines) {
    const quantity = Math.min(line.quantity, back.get(lineKey(line)) ?? 0);
    amount += quantity * line.price;
    back.set(lineKey(line), (back.get(lineKey(line)) ?? 0) - quantity);
  }
  return amount;
}

/** What the courier collects from the customer: the total, less the given-back pieces and any deposit. */
export function collectAmount(order: Pick<ShopOrder, "total" | "returns" | "lines" | "deposit">): number {
  return Math.max(0, order.total - returnedAmount(order) - (order.deposit?.amount ?? 0));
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
export function orderMessages(storeName: string, order: Pick<ShopOrder, "number" | "lines" | "subtotal" | "shippingFee" | "total" | "deposit" | "returns">, customer: ShopCustomer): { id: string; label: string; text: string }[] {
  const lines = order.lines.map((line) => `- ${line.name}${optionsOf(line) ? ` (${optionsOf(line)})` : ""} × ${line.quantity}`).join("\n");
  const fee = order.shippingFee === null ? "يُحدد معكم" : order.shippingFee === 0 ? "مجاني" : egp(order.shippingFee);
  const hello = `مرحبًا ${customer.name}،`;
  const sign = storeName ? `\n${storeName}` : "";
  return [
    {
      id: "confirm",
      label: "تأكيد الطلب",
      text: `${hello}\nنشكركم على طلبكم رقم ${order.number}:\n${lines}\nالمنتجات: ${egp(order.subtotal)}\nالتوصيل: ${fee}\nالإجمالي: ${egp(order.total)}${order.deposit ? `\nالعربون المدفوع: ${egp(order.deposit.amount)}\nالمطلوب عند الاستلام: ${egp(collectAmount(order))}` : ""}\nالعنوان: ${customer.governorate} – ${customer.area} – ${customer.address}\nبرجاء الرد بكلمة "تأكيد" لتجهيز الطلب.${sign}`,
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
      row.spent += order.total - returnedAmount(order);
    }
    row.lastOrderAt = order.createdAt;
    row.lastOrder = order.number;
    rows.set(phone, row);
  }
  return [...rows.values()].sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt));
}
