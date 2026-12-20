// What each store other than Blue Mood may use, switched on or off by the super admin (pure parts tested).
// Everything is on until the super admin turns it off. Only /platform writes these; a store's own team can't.
//
//   platform:features:<storeId>   STR   JSON { feature: false } for the features turned off
import { redisPipeline } from "../redis.ts";
import { isBm, platformKey, type StoreId } from "../store-keys.ts";

import { ALL_ON, FEATURE_IDS, parseFeatures, type StoreFeatures } from "./store-feature-list.ts";

export { ALL_ON, FEATURE_IDS, STORE_FEATURES, parseFeatures, sanitizeFeatures } from "./store-feature-list.ts";
export type { StoreFeature, StoreFeatures } from "./store-feature-list.ts";

const offOnly = (features: StoreFeatures) => Object.fromEntries(FEATURE_IDS.filter((id) => !features[id]).map((id) => [id, false]));
const featuresKey = (storeId: string) => platformKey(`features:${storeId}`);

/** Blue Mood has its own screens and always has everything. A read failure leaves everything on. */
export async function loadStoreFeatures(storeId: StoreId): Promise<StoreFeatures> {
  if (isBm(storeId)) return { ...ALL_ON };
  try {
    const [raw] = await redisPipeline([["GET", featuresKey(storeId)]], "read", 3000);
    return parseFeatures(raw);
  } catch {
    return { ...ALL_ON };
  }
}

export async function saveStoreFeatures(storeId: StoreId, features: StoreFeatures) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  const off = offOnly(features);
  await redisPipeline([Object.keys(off).length ? ["SET", featuresKey(storeId), JSON.stringify(off)] : ["DEL", featuresKey(storeId)]], "write");
  return parseFeatures(off);
}

/** Every store's features at once (the super admin's list). */
export async function loadManyFeatures(storeIds: readonly StoreId[]): Promise<Map<string, StoreFeatures>> {
  const result = new Map<string, StoreFeatures>();
  if (storeIds.length === 0) return result;
  try {
    const [raw] = await redisPipeline([["MGET", ...storeIds.map(featuresKey)]], "read", 5000);
    const list = Array.isArray(raw) ? raw : [];
    storeIds.forEach((id, index) => result.set(id, parseFeatures(list[index])));
  } catch {
    for (const id of storeIds) result.set(id, { ...ALL_ON });
  }
  return result;
}
