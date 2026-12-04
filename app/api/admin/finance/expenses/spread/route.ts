import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { sanitizeExpense, type Expense } from "@/lib/finance";
import { loadExpense, saveExpense } from "@/lib/finance-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const ID_PATTERN = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_IDS = 500;

/**
 * Gives many expenses the same days to be spread over ("الفلوس" permission).
 * Body: { ids: [expenseId…], spreadFrom: YYYY-MM-DD, spreadTo: YYYY-MM-DD }. Everything else on each expense stays.
 * All are checked before any is saved: one bad day or unknown expense changes nothing.
 */
export async function POST(request: Request) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: Record<string, unknown>;
  try {
    const value = await request.json();
    body = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids)] : [];
  if (ids.length === 0 || ids.length > MAX_IDS || ids.some((id) => typeof id !== "string" || !ID_PATTERN.test(id))) {
    return json(400, { success: false, error: { code: "INVALID_IDS", message: "اختاري المصروفات الأول." } });
  }
  const store = storeOf(request);
  try {
    const current = await Promise.all((ids as string[]).map((id) => loadExpense(store, id)));
    if (current.some((expense) => !expense)) return json(404, { success: false, error: { code: "NOT_FOUND", message: "في مصروف من المختارين اتمسح. حدّثي الصفحة وجربي تاني." } });
    const now = new Date();
    const updated: Expense[] = [];
    for (const expense of current as Expense[]) {
      const next = sanitizeExpense({ ...expense, spreadFrom: body.spreadFrom, spreadTo: body.spreadTo }, expense.id, now, expense.createdAt);
      if (!next || !next.spreadFrom) return json(400, { success: false, error: { code: "INVALID_SPREAD", message: "حددي يوم البداية ويوم النهاية (البداية قبل النهاية، وسنة بالكتير)." } });
      updated.push(next);
    }
    const saved = await Promise.all(updated.map((expense) => saveExpense(store, expense)));
    const failed = saved.filter((expense) => !expense).length;
    if (failed > 0) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: `${failed} مصروف ما اتأكدش حفظهم. جربي تاني.` } });
    return json(200, { success: true, updated: saved.length });
  } catch (error) {
    console.error("[admin] expense spread failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
  }
}
