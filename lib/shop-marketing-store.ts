// Server-only storage of a store's offers and reviews (stores other than Blue Mood), through key(storeId, …):
//
//   shop:marketing   STR   JSON ShopMarketing { offers, reviews }
import { redisPipeline } from "./redis.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";
import { parseMarketing, type ShopMarketing } from "./shop-marketing.ts";

const MARKETING = (storeId: StoreId) => key(storeId, "shop:marketing");

function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  return storeId;
}

export function parseMarketingJson(raw: unknown): ShopMarketing {
  if (typeof raw !== "string") return parseMarketing(null);
  try {
    return parseMarketing(JSON.parse(raw));
  } catch {
    return parseMarketing(null);
  }
}

export async function loadMarketing(storeId: StoreId): Promise<ShopMarketing> {
  own(storeId);
  const [raw] = await redisPipeline([["GET", MARKETING(storeId)]], "read", 5000);
  return parseMarketingJson(raw);
}

/** Saves the whole list and reads it back. */
export async function saveMarketing(storeId: StoreId, marketing: ShopMarketing): Promise<ShopMarketing | null> {
  own(storeId);
  const [, stored] = await redisPipeline([["SET", MARKETING(storeId), JSON.stringify(marketing)], ["GET", MARKETING(storeId)]], "write");
  return typeof stored === "string" ? parseMarketingJson(stored) : null;
}

/** The key, so removeUnusedImages can read review photos in the same round trip. */
export const marketingKey = MARKETING;
