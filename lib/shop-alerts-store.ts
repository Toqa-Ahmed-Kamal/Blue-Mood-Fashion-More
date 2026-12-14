// Server-only storage of a store's new-order alerts (stores other than Blue Mood). Same Upstash Redis, no TTL.
//
//   alerts:telegram   STR   the store's bot token and chat ID, sealed with the store's own key (lib/order-vault.ts)
import { openRecord, sealRecord } from "./order-vault.ts";
import { redisPipeline } from "./redis.ts";
import type { TelegramAlert } from "./shop-alerts.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";

const TELEGRAM = (storeId: StoreId) => key(storeId, "alerts:telegram");
const AAD = "shop-alerts:telegram";

function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("shop alerts are for stores other than Blue Mood");
}

export async function loadTelegramAlert(storeId: StoreId): Promise<TelegramAlert | null> {
  own(storeId);
  const [sealed] = await redisPipeline([["GET", TELEGRAM(storeId)]], "read");
  return typeof sealed === "string" ? openRecord<TelegramAlert>(storeId, AAD, sealed) : null;
}

/** Saves the alert sealed; false when the store's key is missing (nothing is saved in the clear). */
export async function saveTelegramAlert(storeId: StoreId, alert: TelegramAlert) {
  own(storeId);
  const sealed = sealRecord(storeId, AAD, alert);
  if (!sealed) return false;
  const [, stored] = await redisPipeline([["SET", TELEGRAM(storeId), sealed], ["GET", TELEGRAM(storeId)]], "write");
  return stored === sealed;
}

export async function deleteTelegramAlert(storeId: StoreId) {
  own(storeId);
  await redisPipeline([["DEL", TELEGRAM(storeId)]], "write");
}
