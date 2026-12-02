// The store a request belongs to travels from the proxy to pages and APIs in one internal header, signed with
// HMAC and bound to the request's host. The proxy deletes any copy sent by the client first; on top of that,
// a value that is not signed for this exact host is ignored, so even a request the proxy never saw cannot
// claim another store.
import { createHmac, timingSafeEqual } from "node:crypto";

import { normalizeHost } from "./config.ts";
import { STORE_ID_PATTERN, type StoreId } from "../store-keys.ts";

export const STORE_HEADER = "x-platform-store";
/** Every header the proxy owns. Anything with these names coming from outside is dropped. */
export const INTERNAL_HEADERS = [STORE_HEADER];

function secret(): string | null {
  const value = (process.env.PLATFORM_HEADER_SECRET || process.env.ADMIN_SESSION_SECRET || "").trim();
  return value.length >= 32 ? `store-header:${value}` : null;
}

const mac = (key: string, storeId: string, host: string) => createHmac("sha256", key).update(`${storeId}|${host}`).digest("base64url");

/** `<storeId>.<mac>`, or null when the secret is not configured (then nothing can be resolved: fails closed). */
export function signStoreHeader(storeId: StoreId, host: string): string | null {
  const key = secret();
  return key ? `${storeId}.${mac(key, storeId, normalizeHost(host))}` : null;
}

export function verifyStoreHeader(value: string | null | undefined, host: string | null | undefined): StoreId | null {
  const key = secret();
  if (!key || !value || !host) return null;
  const dot = value.indexOf(".");
  if (dot <= 0) return null;
  const storeId = value.slice(0, dot);
  if (!STORE_ID_PATTERN.test(storeId)) return null;
  const expected = Buffer.from(mac(key, storeId, normalizeHost(host)));
  const actual = Buffer.from(value.slice(dot + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? (storeId as StoreId) : null;
}

/** The store of an API request (null = unknown host / not set by the proxy / forged). */
export function storeIdFromRequest(request: Request): StoreId | null {
  return verifyStoreHeader(request.headers.get(STORE_HEADER), request.headers.get("host"));
}

/** Same, for pages (from next/headers). */
export function storeIdFromHeaders(headers: Headers): StoreId | null {
  return verifyStoreHeader(headers.get(STORE_HEADER), headers.get("host"));
}

/**
 * The store of a request that already passed requireAccess / requireTeam / storeGate (which answer 404 for an
 * unknown or forged store). Throws if called without that check, so a missing gate fails loudly, never as bm.
 */
export function storeOf(request: Request): StoreId {
  const storeId = storeIdFromRequest(request);
  if (!storeId) throw new Error("STORE_UNKNOWN");
  return storeId;
}
