import { randomUUID } from "node:crypto";

import { isSameOrigin } from "@/lib/admin-auth";
import { requireDashboardAccess } from "@/lib/admin-users";
import { ensureCustomProducts } from "@/lib/custom-products-store";
import { sanitizeStockMove } from "@/lib/inventory";
import { loadStockMoves, saveStockMove } from "@/lib/inventory-store";
import { RedisUnavailableError } from "@/lib/redis";
import { countNote, lastCounts, parseCount } from "@/lib/stock-count";
import { syncStoreStock } from "@/lib/stock-sync";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * "الجرد": the last count of each product (its number and time), for the counting page. No stock numbers, no
 * orders and no money: a person with only "الجرد" sees nothing else. Opened with "الجرد" or "البضاعة".
 */
export async function GET(request: Request) {
  const access = await requireDashboardAccess(request, ["count", "stock"]);
  if (access instanceof Response) return access;
  try {
    return json(200, { success: true, counts: lastCounts(await loadStockMoves(storeOf(request))) });
  } catch (error) {
    console.error("[admin] stock counts load failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مش قادرين نحمل الجرد دلوقتي. جرب تاني." } });
  }
}

/** Saves one product's count. Body: { productId, quantity }. Only a count: never an arrival or an adjustment. */
export async function POST(request: Request) {
  const access = await requireDashboardAccess(request, ["count", "stock"]);
  if (access instanceof Response) return access;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const parsed = parseCount(body);
  if ("error" in parsed) return json(400, { success: false, error: { code: "INVALID_COUNT", message: parsed.error } });
  try {
    await ensureCustomProducts(storeOf(request));
    const checked = sanitizeStockMove({ productId: parsed.productId, kind: "count", quantity: parsed.quantity, note: countNote(access.name) }, randomUUID());
    if ("error" in checked) return json(400, { success: false, error: { code: "INVALID_COUNT", message: checked.error } });
    const saved = await saveStockMove(storeOf(request), checked.move);
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جرب تاني." } });
    // The store's "نفدت الكمية" and sold / left numbers follow the new count.
    await syncStoreStock(storeOf(request));
    console.info("[admin] stock counted", { productId: saved.productId, quantity: saved.quantity });
    return json(200, { success: true, count: { productId: saved.productId, quantity: saved.quantity, at: saved.at } });
  } catch (error) {
    console.error("[admin] stock count save failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جرب تاني." } });
  }
}
