// The admin's cancel reasons in Redis (one JSON value per store). Before any change, the default list.
import { randomBytes } from "node:crypto";

import type { CancelReasonItem } from "./analytics-report.ts";
import { applyCancelReasonChange, readCancelReasons, type CancelReasonChange } from "./cancel-reasons.ts";
import { redisPipeline } from "./redis.ts";
import { key, type StoreId } from "./store-keys.ts";

export async function loadCancelReasons(storeId: StoreId): Promise<CancelReasonItem[]> {
  const [raw] = await redisPipeline([["GET", key(storeId, "cancel-reasons")]], "read");
  return readCancelReasons(typeof raw === "string" ? raw : null);
}

export async function changeCancelReasons(storeId: StoreId, change: CancelReasonChange): Promise<{ reasons: CancelReasonItem[] } | { error: string }> {
  const current = await loadCancelReasons(storeId);
  const result = applyCancelReasonChange(current, change, `r-${randomBytes(4).toString("hex")}`);
  if ("error" in result) return result;
  await redisPipeline([["SET", key(storeId, "cancel-reasons"), JSON.stringify(result.reasons)]], "write");
  return result;
}
