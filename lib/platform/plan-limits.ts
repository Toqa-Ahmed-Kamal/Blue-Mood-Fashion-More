// The checks a store meets when it adds a product or takes an order, against its plan (lib/platform/plan-rules.ts).
// A limit that can't be read never blocks: the store keeps working and the check is skipped.
import { isBm, type StoreId } from "../store-keys.ts";
import { getPlanLimits, getStoreState } from "./store-directory.ts";

export { cairoMonthStart, ordersFull, planNotice, productsFull } from "./plan-rules.ts";

/** The limits of the store's plan; null for Blue Mood, a store without a plan, or when they can't be read. */
export async function storeLimits(storeId: StoreId) {
  if (isBm(storeId)) return null;
  try {
    const state = await getStoreState(storeId);
    return state?.planId ? await getPlanLimits(state.planId) : null;
  } catch {
    return null;
  }
}
