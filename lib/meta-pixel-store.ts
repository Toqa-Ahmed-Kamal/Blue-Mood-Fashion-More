// Where Blue Mood's dashboard pixel is kept (server only).
//
//   settings:meta-pixel   STR   the pixel ID set from the dashboard; missing = BM_DEFAULT_PIXEL_ID (lib/meta-pixel-setting)
//
// Blue Mood only: other stores keep their pixel in their own settings (lib/shop.ts, metaPixelId).
import { parseStoredPixelId } from "./meta-pixel-setting.ts";
import { redisPipeline } from "./redis.ts";
import { isBm, key, storeCacheTag, type StoreId } from "./store-keys.ts";

export const META_PIXEL_TAG = "meta-pixel";
const PIXEL = (storeId: StoreId) => key(storeId, "settings:meta-pixel");

function bmStore(storeId: StoreId) {
  if (!isBm(storeId)) throw new Error("PIXEL_SETTING_IS_BM_ONLY");
}

/** The ID saved from the dashboard ("" = none, the original pixel is used). */
export async function loadSavedPixelId(storeId: StoreId): Promise<string> {
  bmStore(storeId);
  const [raw] = await redisPipeline([["GET", PIXEL(storeId)]], "read", 5000);
  return parseStoredPixelId(raw);
}

/** Saves the ID ("" removes it, back to the original pixel) and returns what is stored, read back. */
export async function savePixelId(storeId: StoreId, pixelId: string): Promise<string> {
  bmStore(storeId);
  const results = await redisPipeline([
    pixelId ? ["SET", PIXEL(storeId), pixelId] : ["DEL", PIXEL(storeId)],
    ["GET", PIXEL(storeId)],
  ], "write");
  return parseStoredPixelId(results.at(-1));
}

/** For the store's pages: cached, refreshed every minute and right after a change. Never throws ("" on any failure). */
export async function loadSavedPixelIdForPage(storeId: StoreId): Promise<string> {
  if (!isBm(storeId)) return "";
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = (process.env.KV_REST_API_READ_ONLY_TOKEN ?? process.env.KV_REST_API_TOKEN)?.trim();
  if (!url || !token) return "";
  try {
    const response = await fetch(`${url}/get/${encodeURIComponent(PIXEL(storeId))}`, {
      headers: { Authorization: `Bearer ${token}` },
      next: { revalidate: 60, tags: [storeCacheTag(storeId, META_PIXEL_TAG)] },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return "";
    return parseStoredPixelId(((await response.json()) as { result?: unknown }).result);
  } catch {
    return "";
  }
}
