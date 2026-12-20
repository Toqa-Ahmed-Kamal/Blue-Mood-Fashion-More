import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { parseCancelReasonChange } from "@/lib/cancel-reasons";
import { changeCancelReasons, loadCancelReasons } from "@/lib/cancel-reasons-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failed = (what: string, error: unknown) => {
  console.error(`[admin] cancel reasons ${what} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نوصل للبيانات دلوقتي. جربي تاني." } });
};

/** The cancel reasons (removed ones too, so old orders still show their reason). Read by orders, charts and quantities. */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["orders", "money", "stock"]);
  if (denied) return denied;
  try {
    return json(200, { success: true, reasons: await loadCancelReasons(storeOf(request)) });
  } catch (error) {
    return failed("load", error);
  }
}

/** One change. Body: { action: "add", label } | { action: "rename", id, label } | { action: "remove" | "restore", id }. */
export async function POST(request: Request) {
  const denied = await dashboardDenied(request, ["orders"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const change = parseCancelReasonChange(body);
  if ("error" in change) return json(400, { success: false, error: { code: "INVALID", message: change.error } });
  try {
    const result = await changeCancelReasons(storeOf(request), change);
    if ("error" in result) return json(400, { success: false, error: { code: "INVALID", message: result.error } });
    return json(200, { success: true, reasons: result.reasons });
  } catch (error) {
    return failed("save", error);
  }
}
