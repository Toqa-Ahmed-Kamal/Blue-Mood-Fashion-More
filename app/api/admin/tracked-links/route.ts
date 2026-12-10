import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";
import { sanitizeLinkCode } from "@/lib/tracked-links";
import { addTrackedLink, loadTrackedLinks, removeTrackedLink } from "@/lib/tracked-links-store";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failed = (what: string, error: unknown) => {
  console.error(`[admin] tracked links ${what} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نوصل للبيانات دلوقتي. جربي تاني." } });
};

/** The tracking links ("لينكات المتابعة") and the journeys of the people who came by them. */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["marketing"]);
  if (denied) return denied;
  try {
    return json(200, { success: true, links: await loadTrackedLinks(storeOf(request)) });
  } catch (error) {
    return failed("load", error);
  }
}

async function codeFrom(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    return sanitizeLinkCode(body.code);
  } catch {
    return null;
  }
}

/** Adds a link. Body: { code } (English letters, digits and dashes). */
export async function POST(request: Request) {
  const denied = await dashboardDenied(request, ["marketing"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const code = await codeFrom(request);
  if (!code) return json(400, { success: false, error: { code: "INVALID_CODE", message: "اكتبي اسم للينك بحروف إنجليزي أو أرقام (مثلاً mona أو link-1)." } });
  try {
    if (!(await addTrackedLink(storeOf(request), code))) return json(400, { success: false, error: { code: "TOO_MANY", message: "فيه لينكات كتير. امسحي لينك مش محتاجاه الأول." } });
    return json(200, { success: true, code });
  } catch (error) {
    return failed("add", error);
  }
}

/** Removes a link and its list of visitors. Body: { code }. */
export async function DELETE(request: Request) {
  const denied = await dashboardDenied(request, ["marketing"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const code = await codeFrom(request);
  if (!code) return json(400, { success: false, error: { code: "INVALID_CODE" } });
  try {
    await removeTrackedLink(storeOf(request), code);
    return json(200, { success: true });
  } catch (error) {
    return failed("remove", error);
  }
}
