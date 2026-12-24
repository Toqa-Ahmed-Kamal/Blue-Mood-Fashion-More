import { revalidateTag } from "next/cache";

import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { activePixelId, isPixelId, pixelIdFromInput } from "@/lib/meta-pixel-setting";
import { META_PIXEL_TAG, loadSavedPixelId, savePixelId } from "@/lib/meta-pixel-store";
import { storeOf } from "@/lib/platform/store-header";
import { RedisUnavailableError } from "@/lib/redis";
import { isBm } from "@/lib/store-keys";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failed = (scope: string, error: unknown) => {
  console.error(`[admin] meta pixel ${scope} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نوصل للبيانات دلوقتي. جربي تاني." } });
};
/** The pixel the site had before the dashboard setting (Vercel's NEXT_PUBLIC_META_PIXEL_ID). */
const originalPixelId = () => {
  const value = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
  return isPixelId(value) ? value : "";
};
const state = (saved: string) => ({ success: true, saved, original: originalPixelId(), active: activePixelId(saved, originalPixelId()) ?? "" });

// Blue Mood's own pixel: owner only (it decides where the ads' data goes). Other stores set theirs in their shop settings.
async function gate(request: Request) {
  const denied = await dashboardDenied(request, "owner");
  if (denied) return denied;
  if (!isBm(storeOf(request))) return json(404, { success: false, error: { code: "NOT_FOUND" } });
  return null;
}

/** { saved: ID set from the dashboard or "", original: the site's original ID or "", active: the one the store loads }. */
export async function GET(request: Request) {
  const denied = await gate(request);
  if (denied) return denied;
  try {
    return json(200, state(await loadSavedPixelId(storeOf(request))));
  } catch (error) {
    return failed("read", error);
  }
}

/** Body: { pixel: the ID or Meta's whole pixel code; "" = back to the original pixel }. Only the ID is kept. */
export async function PUT(request: Request) {
  const denied = await gate(request);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const input = pixelIdFromInput(typeof body === "object" && body !== null ? (body as Record<string, unknown>).pixel : null);
  if ("error" in input) return json(400, { success: false, error: { code: "INVALID_VALUE", message: input.error } });
  try {
    const storeId = storeOf(request);
    const saved = await savePixelId(storeId, input.pixelId);
    if (saved !== input.pixelId) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    revalidateTag(META_PIXEL_TAG, { expire: 0 });
    return json(200, state(saved));
  } catch (error) {
    return failed("save", error);
  }
}
