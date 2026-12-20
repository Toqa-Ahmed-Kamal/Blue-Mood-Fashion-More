// Stores the super admin put away. Archiving suspends the store (lib/platform/admin-api.ts) and keeps it out of
// the main list; nothing of the store is deleted.
//
//   platform:archived   SET   store ids
import { redisPipeline } from "../redis.ts";
import { isBm, platformKey, type StoreId } from "../store-keys.ts";

const ARCHIVED = () => platformKey("archived");

/** Every archived store (empty when it can't be read: the stores then show in the main list). */
export async function archivedStoreIds(): Promise<Set<string>> {
  try {
    const [ids] = await redisPipeline([["SMEMBERS", ARCHIVED()]], "read", 3000);
    return new Set(Array.isArray(ids) ? ids.map(String) : []);
  } catch {
    return new Set();
  }
}

export async function isArchived(storeId: string) {
  try {
    const [found] = await redisPipeline([["SISMEMBER", ARCHIVED(), storeId]], "read", 3000);
    return Number(found) === 1;
  } catch {
    return false;
  }
}

export async function setArchived(storeId: StoreId, archived: boolean) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  await redisPipeline([[archived ? "SADD" : "SREM", ARCHIVED(), storeId]], "write");
}
