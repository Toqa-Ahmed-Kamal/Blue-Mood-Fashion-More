import { featureOff, readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { loadStoreFeatures } from "@/lib/platform/store-features";
import { checkOrderEdit, isOrderStatus } from "@/lib/shop-orders";
import { parseOrderChange, withoutCosts } from "@/lib/shop-order-tools";
import { changeOrder, getOrder, setAwaitingReply, setOrderStatus, updateOrder, type OrderUpdate } from "@/lib/shop-orders-store";
import { loadShop } from "@/lib/shop-store";
import type { ShopProduct } from "@/lib/shop";

export const runtime = "nodejs";

type Context = { params: Promise<{ orderNumber: string }> };
const notFound = () => shopFail(404, "NOT_FOUND", "الطلب غير موجود.");
const numberOf = (raw: string) => (/^\d{4,9}$/.test(raw) ? Number(raw) : null);

function answer(result: OrderUpdate | { ok: false; reason: "VAULT" } | { ok: false; reason: "CLOSED" }, products: readonly ShopProduct[]) {
  // Costs stay out of this answer (staff may edit orders); the money screen reads them itself.
  if (result.ok) return shopJson(200, { success: true, order: withoutCosts(result.order) });
  if (result.reason === "NOT_FOUND") return notFound();
  if (result.reason === "VAULT") return shopFail(503, "NOT_READY", "تعذر حفظ بيانات العميل الآن.");
  if (result.reason === "CLOSED") return shopFail(409, "ORDER_CLOSED", "هذه العلامة للطلبات الجديدة أو المؤكدة فقط.");
  if (result.reason === "HAS_RETURNS") return shopFail(409, "HAS_RETURNS", "على الطلب مرتجع مسجّل. يلزم حذف المرتجع أولًا.");
  if (result.reason === "INVALID") return shopFail(400, "INVALID_CHANGE", result.message);
  const name = products.find((product) => product.id === result.productId)?.name ?? "";
  return shopFail(409, "OUT_OF_STOCK", `"${name}": الكمية المتاحة في المخزون غير كافية.`);
}

/**
 * Changes an order's status: { status }. Cancelling gives its pieces back to stock; undoing it takes them again.
 * Or marks "called the customer, waiting for the reply": { awaitingReply: boolean }.
 * Or one of: { deposit }, { courier: { step, done } }, { cancelReason }, { returns: [...] } (lib/shop-order-tools.ts).
 */
export async function PATCH(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["orders"], { write: true });
  if (gate instanceof Response) return gate;
  const number = numberOf((await context.params).orderNumber);
  if (number === null) return notFound();
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  if (body.awaitingReply !== undefined) {
    if (typeof body.awaitingReply !== "boolean") return shopFail(400, "INVALID_AWAITING", "قيمة غير صحيحة.");
    try {
      return answer(await setAwaitingReply(gate.storeId, number, body.awaitingReply), []);
    } catch {
      return storageFailed("تحديث الطلب");
    }
  }
  const change = parseOrderChange(body);
  if (change && "error" in change) return shopFail(400, "INVALID_CHANGE", change.error);
  if (change) {
    if (change.kind === "shipment" && !(await loadStoreFeatures(gate.storeId)).shipping) return featureOff();
    try {
      const { products } = await loadShop(gate.storeId);
      return answer(await changeOrder(gate.storeId, number, change, products, gate.access.name), products);
    } catch {
      return storageFailed("تحديث الطلب");
    }
  }
  if (!isOrderStatus(body.status)) return shopFail(400, "INVALID_STATUS", "حالة الطلب غير صحيحة.");
  try {
    const { products } = await loadShop(gate.storeId);
    return answer(await setOrderStatus(gate.storeId, number, body.status, gate.access.name), products);
  } catch {
    return storageFailed("تحديث الطلب");
  }
}

/** Saves an edited order: { lines, customer, shippingFee, note }. */
export async function PUT(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["orders"], { write: true });
  if (gate instanceof Response) return gate;
  const number = numberOf((await context.params).orderNumber);
  if (number === null) return notFound();
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  try {
    const [{ products }, order] = await Promise.all([loadShop(gate.storeId), getOrder(gate.storeId, number)]);
    if (!order) return notFound();
    const checked = checkOrderEdit(body, order, products);
    if ("error" in checked) return shopFail(400, "INVALID_ORDER", checked.error);
    return answer(await updateOrder(gate.storeId, number, checked, gate.access.name), products);
  } catch {
    return storageFailed("حفظ الطلب");
  }
}
