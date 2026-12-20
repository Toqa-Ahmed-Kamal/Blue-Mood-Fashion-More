// Orders of a store other than Blue Mood (pure, tested). The customer's details are sealed with the store's own
// key (lib/order-vault.ts) before storage; prices always come from the store's catalog, never from the browser.
import { cleanEgyptPhone, isSoldOut, MAX_PRICE, SHOP_GOVERNORATES, shippingFeeFor, type ShopProduct, type ShopSettings } from "./shop.ts";
import type { Shipment } from "./shipment.ts";
import { applyOffers, type AppliedOffer, type ShopOffer } from "./shop-marketing.ts";

export const MAX_LINES = 30;
export const MAX_QUANTITY = 20;

export const ORDER_STATUSES = ["new", "confirmed", "shipped", "delivered", "cancelled"] as const;
export type ShopOrderStatus = (typeof ORDER_STATUSES)[number];
export const STATUS_LABELS: Record<ShopOrderStatus, string> = { new: "جديد", confirmed: "مؤكد", shipped: "تم الشحن", delivered: "تم التسليم", cancelled: "ملغي" };
export const isOrderStatus = (value: unknown): value is ShopOrderStatus => typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);

export type CartLine = { productId: string; size: string; color: string; quantity: number };
/** A line as ordered: name, price and cost are kept as they were at that time. */
export type OrderLine = CartLine & { name: string; price: number; cost: number | null; image: string | null };
export type ShopCustomer = { name: string; phone: string; governorate: string; area: string; address: string; notes: string };

/** What is stored in the clear: no name, phone or address (those are in `sealed`). */
export type ShopOrder = {
  number: number;
  createdAt: string;
  updatedAt: string;
  status: ShopOrderStatus;
  lines: OrderLine[];
  subtotal: number;
  /** null = delivery fee to be agreed with the customer. */
  shippingFee: number | null;
  total: number;
  governorate: string;
  sealed: string;
  /** Internal note of the store (not seen by the customer). */
  note?: string;
  /** The lines' pieces were taken from stock (false after a cancellation gave them back). */
  stockTaken?: boolean;
  /** "Called the customer, waiting for the reply": when it was marked. Cleared when the status changes. */
  awaitingReplyAt?: string;
  /** Paid in advance by the customer; taken off what the courier collects. */
  deposit?: ShopDeposit;
  /** Shipping steps before the parcel leaves (handing it over = status "shipped"). */
  courier?: ShopCourier;
  /** Why a cancelled order was cancelled (kept only while it stays cancelled). */
  cancelReason?: CancelReason;
  /** Pieces the customer gave back from a delivered order (back in stock; out of the sale). */
  returns?: ShopReturn[];
  /** The store's offers that applied (lib/shop-marketing.ts) and what they saved: total = subtotal − discount + fee. */
  discount?: number;
  offers?: AppliedOffer[];
  /** Shipping company box (lib/shop-shipping.ts): company, tracking, extra charges it kept, what it paid over. */
  shipment?: Shipment;
  /** The order's edit history (lib/order-history.ts), sealed like the customer details (it holds them). */
  history?: string;
};

export type ShopDeposit = { amount: number; at: string };
export type ShopCourier = { packedAt?: string; notifiedAt?: string };
/**
 * Pieces given back from one line. What the customer got for them (outcome, absent = refund): the money back, or
 * other pieces from the store (`swap`, a sale: stock, price, cost). Who handled the money (via, absent = the
 * shipping company): it collected less / the difference, or the store directly.
 */
export type ShopReturn = { productId: string; size: string; color: string; quantity: number; at: string; outcome?: "refund" | "exchange"; via?: "courier" | "me"; swap?: ShopSwap };
/** Pieces taken instead: product and options, how many, their price (all of them), cost per piece when saved. */
export type ShopSwap = { productId: string; size: string; color: string; quantity: number; name: string; price: number; cost: number | null; at: string };

export const CANCEL_REASONS = [
  { id: "no-answer", label: "العميل لا يرد" },
  { id: "changed-mind", label: "العميل تراجع عن الطلب" },
  { id: "delivery-fee", label: "سعر التوصيل" },
  { id: "out-of-stock", label: "منتج غير متوفر" },
  { id: "duplicate", label: "طلب مكرر" },
  { id: "wrong-details", label: "بيانات غير صحيحة" },
  { id: "other", label: "سبب آخر" },
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number]["id"];
export const isCancelReason = (value: unknown): value is CancelReason => CANCEL_REASONS.some((reason) => reason.id === value);

/** The "waiting for the customer's reply" mark is for orders still open (new or confirmed). */
export const canAwaitReply = (status: ShopOrderStatus) => status === "new" || status === "confirmed";

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
const oneLine = (value: unknown, limit: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");

function checkOptions(product: ShopProduct, line: CartLine): string | null {
  if (product.sizes.length ? !product.sizes.includes(line.size) : line.size) return `يرجى اختيار المقاس لـ "${product.name}".`;
  if (product.colors.length ? !product.colors.includes(line.color) : line.color) return `يرجى اختيار اللون لـ "${product.name}".`;
  return null;
}

const lineFrom = (product: ShopProduct, line: CartLine): OrderLine => ({ ...line, name: product.name, price: product.price, cost: product.cost, image: product.images[0] ?? null });

/** "Only N left" when the lines ask for more pieces of a counted product than it has (all its lines together). */
function shortOfStock(lines: readonly CartLine[], products: readonly ShopProduct[], already: ReadonlyMap<string, number> = new Map()): string | null {
  const wanted = new Map<string, number>();
  for (const line of lines) wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + line.quantity);
  for (const [id, quantity] of wanted) {
    const product = products.find((item) => item.id === id);
    if (!product || product.stock === null) continue;
    const available = product.stock + (already.get(id) ?? 0);
    if (quantity > available) return `"${product.name}": المتاح ${available} قطعة فقط.`;
  }
  return null;
}

/** Pieces per product in these lines. */
export function piecesOf(lines: readonly CartLine[]): Map<string, number> {
  const pieces = new Map<string, number>();
  for (const line of lines) pieces.set(line.productId, (pieces.get(line.productId) ?? 0) + line.quantity);
  return pieces;
}

/** What to take from stock (positive) and give back (negative) when an order's lines change from `before` to `after`. */
export function stockChange(before: readonly CartLine[], after: readonly CartLine[]): { take: { productId: string; quantity: number }[]; give: { productId: string; quantity: number }[] } {
  const old = piecesOf(before);
  const now = piecesOf(after);
  const take: { productId: string; quantity: number }[] = [];
  const give: { productId: string; quantity: number }[] = [];
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const delta = (now.get(id) ?? 0) - (old.get(id) ?? 0);
    if (delta > 0) take.push({ productId: id, quantity: delta });
    if (delta < 0) give.push({ productId: id, quantity: -delta });
  }
  return { take, give };
}

/**
 * An order edited from the dashboard. Lines already in the order keep their name, price and cost; a new line
 * takes the product's current ones (any product of the store, hidden ones too, but not a sold-out one).
 * Stock: the order's own pieces count as available to it.
 */
export function checkOrderEdit(
  raw: unknown,
  order: Pick<ShopOrder, "lines" | "stockTaken" | "status"> & { discount?: number },
  products: readonly ShopProduct[],
): { lines: OrderLine[]; customer: ShopCustomer; shippingFee: number | null; note: string; subtotal: number; discount: number; total: number } | Fail {
  if (typeof raw !== "object" || raw === null) return fail("بيانات الطلب ناقصة.");
  const value = raw as Record<string, unknown>;
  const cart = cleanCart(value.lines);
  if (cart.length === 0) return fail("الطلب يلزم أن يحتوي على منتج واحد على الأقل.");
  const lines: OrderLine[] = [];
  for (const line of cart) {
    const kept = order.lines.find((item) => item.productId === line.productId && item.size === line.size && item.color === line.color);
    if (kept) {
      lines.push({ ...kept, quantity: line.quantity });
      continue;
    }
    const product = products.find((item) => item.id === line.productId);
    if (!product) return fail("أحد المنتجات غير موجود.");
    if (isSoldOut(product) && !order.lines.some((item) => item.productId === product.id)) return fail(`"${product.name}" نفدت الكمية.`);
    const optionError = checkOptions(product, line);
    if (optionError) return fail(optionError);
    lines.push(lineFrom(product, line));
  }
  if (order.status !== "cancelled") {
    const own = order.stockTaken === false ? new Map<string, number>() : piecesOf(order.lines);
    const short = shortOfStock(lines, products, own);
    if (short) return fail(short);
  }
  const customer = checkCustomer(value.customer);
  if ("error" in customer) return customer;
  let shippingFee: number | null = null;
  if (value.shippingFee !== null && value.shippingFee !== undefined && value.shippingFee !== "") {
    const fee = Number(value.shippingFee);
    if (!Number.isFinite(fee) || fee < 0 || fee > MAX_PRICE) return fail("سعر التوصيل: يلزم رقم صحيح من 0 فأكثر.");
    shippingFee = Math.round(fee);
  }
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  // The offer discount the order was placed with stays (never more than the products now cost).
  const discount = Math.min(order.discount ?? 0, subtotal);
  return { lines, customer: customer.customer, shippingFee, note: oneLine(value.note, 500), subtotal, discount, total: subtotal - discount + (shippingFee ?? 0) };
}

function checkCustomer(raw: unknown): { customer: ShopCustomer } | Fail {
  const customerRaw = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const name = oneLine(customerRaw.name, 80);
  if (name.length < 3) return fail("يرجى كتابة الاسم.");
  const phone = cleanEgyptPhone(customerRaw.phone);
  if (!phone) return fail("رقم الموبايل غير صحيح. يلزم رقم مصري من 11 رقمًا يبدأ بـ 01.");
  const governorate = oneLine(customerRaw.governorate, 40);
  if (!SHOP_GOVERNORATES.includes(governorate)) return fail("يرجى اختيار المحافظة.");
  const area = oneLine(customerRaw.area, 80);
  if (area.length < 2) return fail("يرجى كتابة المدينة أو المنطقة.");
  const address = oneLine(customerRaw.address, 300);
  if (address.length < 8) return fail("يرجى كتابة العنوان بالتفصيل.");
  return { customer: { name, phone, governorate, area, address, notes: oneLine(customerRaw.notes, 500) } };
}

/** Cart lines from the browser: well-formed, same product + size + colour merged, quantities capped. */
export function cleanCart(raw: unknown): CartLine[] {
  const list = Array.isArray(raw) ? raw : [];
  const merged = new Map<string, CartLine>();
  for (const item of list.slice(0, 100)) {
    if (typeof item !== "object" || item === null) continue;
    const value = item as Record<string, unknown>;
    const productId = typeof value.productId === "string" ? value.productId : "";
    const quantity = Math.floor(Number(value.quantity));
    if (!productId || !Number.isFinite(quantity) || quantity < 1) continue;
    const line = { productId, size: oneLine(value.size, 20), color: oneLine(value.color, 20), quantity };
    const id = `${line.productId}|${line.size}|${line.color}`;
    const existing = merged.get(id);
    merged.set(id, { ...line, quantity: Math.min(MAX_QUANTITY, (existing?.quantity ?? 0) + quantity) });
  }
  return [...merged.values()].slice(0, MAX_LINES);
}

export const isOnSale = (product: ShopProduct) => !product.hidden && !isSoldOut(product);

/**
 * Checks a checkout against the store's catalog and settings. Every line must be a product on sale, with one of
 * its sizes / colours when it has them. Returns the order's lines and money, and the customer's details.
 */
export function checkCheckout(raw: unknown, products: readonly ShopProduct[], settings: ShopSettings, offers: readonly ShopOffer[] = []): { lines: OrderLine[]; customer: ShopCustomer; subtotal: number; discount: number; offers: AppliedOffer[]; shippingFee: number | null; total: number } | Fail {
  if (typeof raw !== "object" || raw === null) return fail("بيانات الطلب ناقصة.");
  const value = raw as Record<string, unknown>;
  const cart = cleanCart(value.lines);
  if (cart.length === 0) return fail("السلة فارغة.");
  const byId = new Map(products.map((product) => [product.id, product]));
  const lines: OrderLine[] = [];
  for (const line of cart) {
    const product = byId.get(line.productId);
    if (!product || product.hidden) return fail("أحد المنتجات في السلة لم يعد متاحًا. يرجى مراجعة السلة.");
    if (isSoldOut(product)) return fail(`"${product.name}" نفدت الكمية. يرجى حذفه من السلة.`);
    const optionError = checkOptions(product, line);
    if (optionError) return fail(optionError);
    lines.push(lineFrom(product, line));
  }
  const short = shortOfStock(lines, products);
  if (short) return fail(short);
  const checked = checkCustomer(value.customer);
  if ("error" in checked) return checked;
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  // The store's offers apply by themselves; free delivery counts what the customer pays after them.
  const deal = applyOffers(lines, offers);
  const shippingFee = shippingFeeFor(settings, checked.customer.governorate, subtotal - deal.discount);
  return { lines, customer: checked.customer, subtotal, discount: deal.discount, offers: deal.applied, shippingFee, total: subtotal - deal.discount + (shippingFee ?? 0) };
}

export function parseShopOrder(raw: unknown): ShopOrder | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Partial<ShopOrder>;
  if (!Number.isInteger(value.number) || !isOrderStatus(value.status) || !Array.isArray(value.lines) || typeof value.sealed !== "string") return null;
  return value as ShopOrder;
}

/** wa.me link with a message (Egyptian number 01… → 201…). */
export function whatsappLink(phone: string, text: string) {
  const local = cleanEgyptPhone(phone);
  if (!local) return null;
  return `https://wa.me/2${local}?text=${encodeURIComponent(text)}`;
}
