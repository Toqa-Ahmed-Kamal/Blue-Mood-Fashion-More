// Server-only: encrypts an order's customer details before they are stored in Redis.
//
// AES-256-GCM with ORDER_DATA_KEY (32 random bytes, base64url — `npm run admin:order-key`).
// The order ID is bound as additional authenticated data, so a sealed blob cannot be
// moved onto another order. Without the key nothing personal is stored (fails closed).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

import type { OrderEditEntry } from "./order-history.ts";
import type { OrderRecord } from "./order-record.ts";
import { isBm, STORE_ID_PATTERN, type StoreId } from "./store-keys.ts";

const VERSION = "v1";

/** Everything the store needs to fulfil and review an order (attribution is stored separately). */
export type OrderDetails = Omit<OrderRecord, "attribution"> & {
  /** Set when the details were filled in later from the store's Telegram message (Old Orders import). */
  importedFrom?: "telegram";
  /** What the order looked like before each edit from the dashboard (lib/order-history.ts). */
  edits?: OrderEditEntry[];
};

function masterKey() {
  const raw = process.env.ORDER_DATA_KEY?.trim();
  if (!raw) return null;
  try {
    const key = Buffer.from(raw, "base64url");
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

const STORE_KEY_SALT = Buffer.from("platform:order-vault:v1");

/**
 * The key one store's customer data is sealed with. Blue Mood keeps ORDER_DATA_KEY itself (everything it
 * already stored stays readable); every other store gets its own key, derived with HKDF-SHA256 from
 * ORDER_DATA_KEY and the store ID, so one store's blobs can never be opened with another store's key.
 */
export function storeVaultKey(storeId: StoreId): Buffer | null {
  const master = masterKey();
  if (!master || !STORE_ID_PATTERN.test(storeId)) return null;
  if (isBm(storeId)) return master;
  return Buffer.from(hkdfSync("sha256", master, STORE_KEY_SALT, Buffer.from(`store:${storeId}`), 32));
}

export function isOrderVaultConfigured() {
  return masterKey() !== null;
}

export function orderDetailsOf(order: OrderRecord): OrderDetails {
  const details: OrderDetails & { attribution?: unknown } = { ...order };
  delete details.attribution;
  return details;
}

/** Encrypts any JSON value bound to `aad` → `v1.<iv>.<tag>.<ciphertext>`, or null without a valid key. */
export function sealRecord(storeId: StoreId, aad: string, value: unknown): string | null {
  const key = storeVaultKey(storeId);
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

/** Decrypts a blob sealed for `aad`. Returns null for a wrong key, tampering or a blob sealed for another record. */
export function openRecord<T>(storeId: StoreId, aad: string, sealed: string): T | null {
  const key = storeVaultKey(storeId);
  if (!key) return null;
  const [version, iv, tag, ciphertext] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !ciphertext) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}

/** Encrypted `v1.<iv>.<tag>.<ciphertext>`, or null when ORDER_DATA_KEY is missing or invalid. The order ID is the AAD. */
export function sealOrderDetails(storeId: StoreId, details: OrderDetails): string | null {
  return sealRecord(storeId, details.orderId, details);
}

/** Decrypts a sealed blob for `orderId`. Returns null for a wrong key, tampering or another order's blob. */
export function openOrderDetails(storeId: StoreId, orderId: string, sealed: string): OrderDetails | null {
  const details = openRecord<OrderDetails>(storeId, orderId, sealed);
  return details && details.orderId === orderId ? details : null;
}
