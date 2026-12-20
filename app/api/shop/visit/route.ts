import { isSameOrigin } from "@/lib/admin-auth";
import { storeGate } from "@/lib/admin-users";
import { clientIp, hashIp } from "@/lib/analytics-store";
import { readShopBody, shopFail, shopJson } from "@/lib/platform/shop-access";
import { loadStoreFeatures } from "@/lib/platform/store-features";
import { parseVisit } from "@/lib/shop-visits";
import { recordShopVisit } from "@/lib/shop-visits-store";
import { isBm } from "@/lib/store-keys";

export const runtime = "nodejs";

/**
 * One page view on a store other than Blue Mood (Blue Mood counts its own visits). Anonymous: random browser IDs,
 * no IP stored. A failure never shows to the customer.
 */
export async function POST(request: Request) {
  const gate = await storeGate(request);
  if (gate instanceof Response) return gate;
  if (isBm(gate.storeId)) return shopFail(404, "NOT_AVAILABLE_FOR_STORE");
  if (!isSameOrigin(request)) return shopFail(403, "FORBIDDEN");
  const body = await readShopBody(request, 6000);
  if (body instanceof Response) return body;
  // Visits are not counted when the super admin turned the store's stats off.
  if (!(await loadStoreFeatures(gate.storeId)).stats) return shopJson(200, { success: true, counted: false });
  const visit = parseVisit(body);
  if (!visit) return shopFail(400, "INVALID_VISIT");
  try {
    const counted = await recordShopVisit(gate.storeId, visit, hashIp(clientIp(request)));
    return counted ? shopJson(200, { success: true }) : shopFail(429, "TOO_MANY");
  } catch {
    return shopFail(502, "STORAGE_UNAVAILABLE");
  }
}
