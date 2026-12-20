import { isSameOrigin } from "@/lib/admin-auth";
import { requireDashboardAccess } from "@/lib/admin-users";
import { loadCancelReasons } from "@/lib/cancel-reasons-store";
import { applyCourierStep, canAwaitReply, isSaleStatus, parseAwaitingReply, parseCancelReason, parseCourierChange, parseDepositAmount } from "@/lib/analytics-report";
import { isOrderStatus, withSwapCosts } from "@/lib/analytics-store";
import { OLD_ORDER_ID_PATTERN, sanitizeOldOrder } from "@/lib/old-orders";
import { VaultNotConfiguredError, deleteOldOrder, loadOldOrder, updateOldOrder } from "@/lib/old-orders-store";
import { ensureCustomProducts } from "@/lib/custom-products-store";
import { snapshotCosts } from "@/lib/finance";
import { applyEditToOldOrder, oldOrderSnapshot, sanitizeOrderEdit } from "@/lib/order-edit";
import { withEdit } from "@/lib/order-history";
import { canRefuse, keepRefusal, refusalStatus, sanitizeRefusal } from "@/lib/order-refusal";
import { sanitizeReturns } from "@/lib/order-returns";
import { findProduct } from "@/lib/site-data";
import { sanitizeShipment } from "@/lib/shipment";
import { productCostsFor } from "@/lib/finance-store";
import { isOrderVaultConfigured } from "@/lib/order-vault";
import { RedisUnavailableError } from "@/lib/redis";
import { syncStoreStock } from "@/lib/stock-sync";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

type Context = { params: Promise<{ orderId: string }> };

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const NOT_FOUND = { success: false, error: { code: "NOT_FOUND", message: "الأوردر مش موجود." } };
const NO_KEY = { success: false, error: { code: "ORDER_DATA_KEY_MISSING", message: "لازم ORDER_DATA_KEY يبقى متضاف على Vercel." } };

function storageError(error: unknown, action: string) {
  if (error instanceof VaultNotConfiguredError) return json(503, NO_KEY);
  console.error(`[admin] old order ${action} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
}

async function guard(request: Request, context: Context) {
  const access = await requireDashboardAccess(request, ["orders"]);
  if (access instanceof Response) return { response: access };
  if (!isSameOrigin(request)) return { response: json(403, { success: false, error: { code: "FORBIDDEN" } }) };
  if (!isOrderVaultConfigured()) return { response: json(503, NO_KEY) };
  const { orderId } = await context.params;
  if (!OLD_ORDER_ID_PATTERN.test(orderId)) return { response: json(400, { success: false, error: { code: "INVALID_ORDER_ID" } }) };
  return { orderId, by: access.name };
}

/**
 * Edits a saved old order. Body: { order } (full edited copy), or any of { status, archived }.
 * The order ID and import time never change.
 */
export async function PATCH(request: Request, context: Context) {
  const checked = await guard(request, context);
  if ("response" in checked) return checked.response;
  const { orderId, by } = checked;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }

  try {
    const current = await loadOldOrder(storeOf(request), orderId);
    if (!current) return json(404, NOT_FOUND);
    const now = new Date();
    let next = { ...current };
    if (body.order !== undefined) {
      const edited = sanitizeOldOrder({ ...(body.order as object), orderId, importedAt: current.importedAt }, now);
      if (!edited) return json(400, { success: false, error: { code: "INVALID_ORDER", message: "راجعي التاريخ والمنتجات." } });
      next = { ...edited, statusAt: edited.status === current.status ? current.statusAt : now.toISOString() };
    }
    // Edit from "كل الأوردرات": { edit } — pieces chosen from the catalog, totals recalculated.
    if (body.edit !== undefined) {
      await ensureCustomProducts(storeOf(request));
      const checked = sanitizeOrderEdit(body.edit);
      if ("error" in checked) return json(400, { success: false, error: { code: "INVALID_EDIT", message: checked.error } });
      next = applyEditToOldOrder(next, checked.edit, now);
    }
    if (body.status !== undefined) {
      if (!isOrderStatus(body.status)) return json(400, { success: false, error: { code: "INVALID_STATUS" } });
      if (body.status !== next.status) next = { ...next, status: body.status, statusAt: now.toISOString() };
    }
    // Deposit: kept through edits; changed only by { deposit: amount | null }.
    let deposit = current.deposit;
    if (body.deposit !== undefined) {
      const amount = parseDepositAmount(body.deposit);
      if (amount === undefined) return json(400, { success: false, error: { code: "INVALID_DEPOSIT", message: "مبلغ الديبوزيت لازم يبقى رقم أكبر من صفر." } });
      deposit = amount === null ? undefined : { amount, at: now.toISOString() };
    }
    // Shipping company steps: kept through edits; changed only by { courier: { step, done } }.
    let courier = current.courier;
    if (body.courier !== undefined) {
      const change = parseCourierChange(body.courier);
      if (!change) return json(400, { success: false, error: { code: "INVALID_COURIER" } });
      courier = applyCourierStep(current.courier, change.step, change.done, now);
    }
    // "Called, waiting for the reply": kept through edits, set only by { awaitingReply }, ends when the status changes.
    let awaitingReplyAt = next.status === current.status ? current.awaitingReplyAt : undefined;
    if (body.awaitingReply !== undefined) {
      const on = parseAwaitingReply(body.awaitingReply);
      if (on === null) return json(400, { success: false, error: { code: "INVALID_AWAITING" } });
      if (on && !canAwaitReply(next.status)) return json(409, { success: false, error: { code: "ORDER_CLOSED", message: "العلامة دي للأوردر اللي لسه مفتوح (مستني تأكيد أو مؤكد)." } });
      awaitingReplyAt = on ? awaitingReplyAt ?? now.toISOString() : undefined;
    }
    // Cancel reason: kept through edits while the order stays cancelled; set only by { cancelReason: id | null }.
    let cancelReason = current.cancelReason;
    if (body.cancelReason !== undefined) {
      const reason = parseCancelReason(body.cancelReason, await loadCancelReasons(storeOf(request)));
      if (reason === undefined) return json(400, { success: false, error: { code: "INVALID_REASON", message: "اختاري سبب من القايمة." } });
      if (next.status !== "cancelled") return json(409, { success: false, error: { code: "NOT_CANCELLED", message: "سبب الإلغاء بيتحدد للأوردر الملغي بس." } });
      cancelReason = reason ?? undefined;
    }
    if (next.status !== "cancelled") cancelReason = undefined;
    // "Went to the customer and she refused it": { refusal: { reason, pieces, whole } }; it sets the status itself.
    let refusal = current.refusal;
    if (body.refusal !== undefined) {
      if (!canRefuse(current.status)) return json(409, { success: false, error: { code: "CANNOT_REFUSE", message: "رفض الاستلام بيتسجل للأوردر اللي راح للعميلة (مؤكد أو اتسلم أو مرتجع)." } });
      const checkedRefusal = sanitizeRefusal(body.refusal, next.products, now);
      if ("error" in checkedRefusal) return json(400, { success: false, error: { code: "INVALID_REFUSAL", message: checkedRefusal.error } });
      refusal = checkedRefusal.refusal;
      const status = refusalStatus(refusal);
      if (status !== next.status) next = { ...next, status, statusAt: now.toISOString() };
    }
    refusal = keepRefusal(refusal, next.status);
    // Pieces she gave back: kept through edits; changed only by { returns: [...] } (the full list).
    let returns = current.returns;
    if (body.returns !== undefined) {
      if (!isSaleStatus(next.status)) return json(409, { success: false, error: { code: "NOT_SOLD", message: "المرتجع بيتسجل للأوردر المؤكد أو اللي اتسلم بس." } });
      await ensureCustomProducts(storeOf(request));
      const checkedReturns = sanitizeReturns(body.returns, next.products, current.returns, now, undefined, (id) => Boolean(findProduct(id)));
      if ("error" in checkedReturns) return json(400, { success: false, error: { code: "INVALID_RETURNS", message: checkedReturns.error } });
      returns = checkedReturns.returns.length ? await withSwapCosts(storeOf(request), checkedReturns.returns) : undefined;
    }
    // Shipping company box: kept through edits; changed only by { shipment: {...} | null }.
    let shipment = current.shipment;
    if (body.shipment !== undefined) {
      const checkedShipment = sanitizeShipment(body.shipment, current.shipment, now);
      if ("error" in checkedShipment) return json(400, { success: false, error: { code: "INVALID_SHIPMENT", message: checkedShipment.error } });
      shipment = checkedShipment.shipment;
    }
    if (body.archived !== undefined) {
      if (typeof body.archived !== "boolean") return json(400, { success: false, error: { code: "INVALID_ARCHIVED" } });
      next = { ...next, archived: body.archived };
    }
    // What it was before this edit (set by the server only; the browser's copy is ignored).
    const edits = body.order !== undefined || body.edit !== undefined ? withEdit(current.edits, oldOrderSnapshot(current), oldOrderSnapshot(next), by, now) : current.edits ?? [];
    // Cost snapshot: never sent by the browser. Kept from the first confirmation; taken again only when
    // the pieces themselves were edited (the old snapshot would no longer match the lines).
    const sameLines = JSON.stringify(next.products.map((product) => [product.modelId, product.quantity])) === JSON.stringify(current.products.map((product) => [product.modelId, product.quantity]));
    let costSnapshot = sameLines ? current.costSnapshot : undefined;
    if (!costSnapshot && isSaleStatus(next.status)) {
      const ids = next.products.map((product) => product.modelId);
      costSnapshot = snapshotCosts(ids, await productCostsFor(storeOf(request), ids), now);
    }
    // Time it became a sale (inventory): kept while it stays a sale, cleared otherwise. Never from the browser.
    const soldAt = isSaleStatus(next.status) ? (isSaleStatus(current.status) ? current.soldAt : now.toISOString()) : undefined;
    const { costSnapshot: _ignored, deposit: _ignoredDeposit, soldAt: _ignoredSoldAt, courier: _ignoredCourier, cancelReason: _ignoredReason, refusal: _ignoredRefusal, returns: _ignoredReturns, shipment: _ignoredShipment, awaitingReplyAt: _ignoredAwaiting, edits: _ignoredEdits, ...withoutSnapshot } = next;
    void _ignoredEdits;
    void _ignoredAwaiting;
    void _ignoredReason;
    void _ignoredRefusal;
    void _ignoredReturns;
    void _ignoredShipment;
    void _ignored;
    void _ignoredDeposit;
    void _ignoredSoldAt;
    void _ignoredCourier;
    const saved = await updateOldOrder(storeOf(request), { ...withoutSnapshot, ...(costSnapshot ? { costSnapshot } : {}), ...(soldAt ? { soldAt } : {}), ...(deposit ? { deposit } : {}), ...(courier ? { courier } : {}), ...(awaitingReplyAt ? { awaitingReplyAt } : {}), ...(cancelReason ? { cancelReason } : {}), ...(refusal ? { refusal } : {}), ...(returns ? { returns } : {}), ...(shipment ? { shipment } : {}), ...(edits.length ? { edits } : {}), updatedAt: now.toISOString() });
    if (saved && (body.order !== undefined || body.status !== undefined || body.refusal !== undefined || body.returns !== undefined)) await syncStoreStock(storeOf(request));
    return saved ? json(200, { success: true, order: saved }) : json(404, NOT_FOUND);
  } catch (error) {
    return storageError(error, "update");
  }
}

export async function DELETE(request: Request, context: Context) {
  const checked = await guard(request, context);
  if ("response" in checked) return checked.response;
  try {
    const removed = await deleteOldOrder(storeOf(request), checked.orderId);
    if (removed) await syncStoreStock(storeOf(request));
    return removed ? json(200, { success: true }) : json(404, NOT_FOUND);
  } catch (error) {
    return storageError(error, "delete");
  }
}
