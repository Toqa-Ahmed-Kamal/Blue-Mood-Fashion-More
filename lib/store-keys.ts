// One place that turns (store, name) into a Redis key. Every store's operational data goes through key().
//
//   bm (Blue Mood, the first store)  → `${keyPrefix()}${name}`              exactly the keys it always had
//   any other store                  → `${keyPrefix()}s:${storeId}:${name}`
//   the platform itself              → `${keyPrefix()}platform:${name}`      (sessions, caches, rate limits)
//
// The store ID is always passed explicitly: there is no default and no fallback to bm.
// StoreId is a branded string, so a plain string (an order ID, a product ID…) can never be passed by mistake.
import { keyPrefix } from "./redis.ts";

declare const storeIdBrand: unique symbol;
export type StoreId = string & { readonly [storeIdBrand]: true };

/** Lower-case letters and digits. bm is the only 2-letter ID; new stores get a generated 14-character one. */
export const STORE_ID_PATTERN = /^[a-z0-9]{2,32}$/;
export const BM_STORE_ID = "bm" as StoreId;

export function toStoreId(value: unknown): StoreId | null {
  return typeof value === "string" && STORE_ID_PATTERN.test(value) ? (value as StoreId) : null;
}

export const isBm = (storeId: StoreId) => storeId === BM_STORE_ID;

/** bm's own key names never start with these, so a bm key can never look like another store's or the platform's. */
const RESERVED_NAME_PREFIXES = ["s:", "platform:"];

export function key(storeId: StoreId, name: string): string {
  if (!STORE_ID_PATTERN.test(storeId)) throw new Error("INVALID_STORE_ID");
  if (!name || RESERVED_NAME_PREFIXES.some((prefix) => name.startsWith(prefix))) throw new Error("INVALID_KEY_NAME");
  return isBm(storeId) ? `${keyPrefix()}${name}` : `${keyPrefix()}s:${storeId}:${name}`;
}

/** Platform-wide keys (not store data): sessions, host cache, rate limits. */
export function platformKey(name: string): string {
  if (!name) throw new Error("INVALID_KEY_NAME");
  return `${keyPrefix()}platform:${name}`;
}

/** Next.js cache tag of one store: bm keeps its old tag, so its pages are refreshed exactly as before. */
export function storeCacheTag(storeId: StoreId, tag: string): string {
  if (!STORE_ID_PATTERN.test(storeId)) throw new Error("INVALID_STORE_ID");
  return isBm(storeId) ? tag : `${tag}:s:${storeId}`;
}

/**
 * Settings that exist for Blue Mood only (Telegram bot, Meta Pixel, team password, the old shared login).
 * Any other store gets null — never the bm value and never a fallback to the environment.
 */
export function bmOnly<T>(storeId: StoreId, read: () => T): T | null {
  return isBm(storeId) ? read() : null;
}
