// Gate of the /api/admin/shop routes: the catalog and settings of a store other than Blue Mood.
// Same checks as every dashboard API (store open, signed in, still a member), then the role's permission.
// Blue Mood has its own catalog screens: here it gets 404, so nothing of this can touch its data.
import { isSameOrigin } from "../admin-auth.ts";
import { ADMIN_PERMISSIONS, requireAccess, type AdminAccess } from "../admin-users.ts";
import { platformErrorText } from "../../messages/ar.ts";
import { isBm, type StoreId } from "../store-keys.ts";
import { PlatformError } from "./errors.ts";
import { roleCan, type StorePermission } from "./permissions.ts";
import { loadStoreFeatures, type StoreFeature } from "./store-features.ts";

const noStore = { "Cache-Control": "no-store" };
export const shopJson = (status: number, body: object) => Response.json(body, { status, headers: noStore });
export const shopFail = (status: number, code: string, message?: string) => shopJson(status, { success: false, error: { code, ...(message ? { message } : {}) } });

/** Owner, or a member whose role allows this. */
export function shopCan(access: AdminAccess, permission: StorePermission) {
  return access.owner || (access.role !== null && roleCan(access.role, permission));
}

/**
 * Who may use the shop screens of this store: null permission list = any one of them is enough (for reading).
 * Writes must also come from the store's own page (same origin).
 */
export async function requireShopAccess(request: Request, permissions: StorePermission[], { write = false, feature }: { write?: boolean; feature?: StoreFeature } = {}): Promise<{ access: AdminAccess; storeId: StoreId } | Response> {
  const access = await requireAccess(request, ADMIN_PERMISSIONS.map((item) => item.id));
  if (access instanceof Response) return access;
  if (isBm(access.storeId) || access.via !== "session") return shopFail(404, "NOT_AVAILABLE_FOR_STORE");
  if (!permissions.some((permission) => shopCan(access, permission))) return shopFail(403, "NO_PERMISSION", "لا توجد صلاحية لهذا القسم.");
  if (write && !isSameOrigin(request)) return shopFail(403, "FORBIDDEN");
  // A feature the super admin turned off for this store.
  if (feature && !(await loadStoreFeatures(access.storeId))[feature]) return featureOff();
  return { access, storeId: access.storeId };
}

/** Reads a JSON body of at most `limit` characters. */
export async function readShopBody(request: Request, limit = 100_000): Promise<Record<string, unknown> | Response> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return shopFail(400, "INVALID_JSON");
  }
  if (text.length > limit) return shopFail(413, "TOO_LARGE", "حجم البيانات أكبر من المسموح.");
  try {
    const body = JSON.parse(text) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : shopFail(400, "INVALID_JSON");
  } catch {
    return shopFail(400, "INVALID_JSON");
  }
}

export const featureOff = () => shopFail(403, "FEATURE_OFF", "الخاصية دي مقفولة للمتجر ده. كلمي إدارة المنصة لو محتاجاها.");

export const storageFailed = (what: string) => shopFail(502, "STORAGE_UNAVAILABLE", `تعذر ${what} الآن. يرجى المحاولة مرة أخرى.`);

/** A platform error (plan's staff limit, last owner…) or an unreachable database, as the team screen shows it. */
export function teamFailure(error: unknown) {
  if (error instanceof PlatformError) return shopFail(error.code === "STAFF_LIMIT" || error.code === "LAST_OWNER" ? 409 : 400, error.code, platformErrorText(error.code, error.detail));
  return shopFail(502, "DATABASE_UNAVAILABLE", platformErrorText("DATABASE_UNAVAILABLE"));
}
