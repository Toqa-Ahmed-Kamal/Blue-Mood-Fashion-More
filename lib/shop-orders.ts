// Orders of a store other than Blue Mood (pure, tested). The customer's details are sealed with the store's own
// key (lib/order-vault.ts) before storage; prices always come from the store's catalog, never from the browser.
import { cleanEgyptPhone, SHOP_GOVERNORATES, shippingFeeFor, type ShopProduct, type ShopSettings } from "./shop.ts";

export const MAX_LINES = 30;
export const MAX_QUANTITY = 20;

export const ORDER_STATUSES = ["new", "confirmed", "shipped", "delivered", "cancelled"] as const;
export type ShopOrderStatus = (typeof ORDER_STATUSES)[number];
export const STATUS_LABELS: Record<ShopOrderStatus, string> = { new: "جديد", confirmed: "مؤكد", shipped: "تم الشحن", delivered: "تم التسليم", cancelled: "ملغي" };
export const isOrderStatus = (value: unknown): value is ShopOrderStatus => typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);

export type CartLine = { productId: string; size: string; color: string; quantity: number };
export type OrderLine = CartLine & { name: string; price: number; image: string | null };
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
};

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
const oneLine = (value: unknown, limit: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");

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

export const isOnSale = (product: ShopProduct) => !product.hidden && !product.soldOut;

/**
 * Checks a checkout against the store's catalog and settings. Every line must be a product on sale, with one of
 * its sizes / colours when it has them. Returns the order's lines and money, and the customer's details.
 */
export function checkCheckout(raw: unknown, products: readonly ShopProduct[], settings: ShopSettings): { lines: OrderLine[]; customer: ShopCustomer; subtotal: number; shippingFee: number | null; total: number } | Fail {
  if (typeof raw !== "object" || raw === null) return fail("بيانات الطلب ناقصة.");
  const value = raw as Record<string, unknown>;
  const cart = cleanCart(value.lines);
  if (cart.length === 0) return fail("السلة فارغة.");
  const byId = new Map(products.map((product) => [product.id, product]));
  const lines: OrderLine[] = [];
  for (const line of cart) {
    const product = byId.get(line.productId);
    if (!product || product.hidden) return fail("أحد المنتجات في السلة لم يعد متاحًا. يرجى مراجعة السلة.");
    if (product.soldOut) return fail(`"${product.name}" نفدت الكمية. يرجى حذفه من السلة.`);
    if (product.sizes.length ? !product.sizes.includes(line.size) : line.size) return fail(`يرجى اختيار المقاس لـ "${product.name}".`);
    if (product.colors.length ? !product.colors.includes(line.color) : line.color) return fail(`يرجى اختيار اللون لـ "${product.name}".`);
    lines.push({ ...line, name: product.name, price: product.price, image: product.images[0] ?? null });
  }
  const customerRaw = typeof value.customer === "object" && value.customer !== null ? (value.customer as Record<string, unknown>) : {};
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
  const notes = oneLine(customerRaw.notes, 500);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const shippingFee = shippingFeeFor(settings, governorate, subtotal);
  return { lines, customer: { name, phone, governorate, area, address, notes }, subtotal, shippingFee, total: subtotal + (shippingFee ?? 0) };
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
