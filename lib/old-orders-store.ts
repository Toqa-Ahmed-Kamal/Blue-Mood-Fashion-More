// Server-only storage for Old Orders (orders imported from the Telegram chat export).
//
// Key (prefix bm:{prod|preview|dev}:v1:)
//   oldorders   HASH  orderId → OldOrder, AES-256-GCM encrypted with ORDER_DATA_KEY (AAD "old:<orderId>"). No TTL:
//                     the admin keeps, archives or deletes them.
// Personal data is never stored in plain text: without ORDER_DATA_KEY nothing is imported.
import { backfillOrderDetails } from "./analytics-store.ts";
import { oldOrderToDetails, type OldOrder } from "./old-orders.ts";
import { openRecord, sealOrderDetails, sealRecord } from "./order-vault.ts";
import { redisPipeline } from "./redis.ts";
import { key, type StoreId } from "./store-keys.ts";

const HASH = (storeId: StoreId) => key(storeId, "oldorders");
const aad = (orderId: string) => `old:${orderId}`;

/** Redis accepted the write but the orders are not there when read back. */
export class OldOrdersNotPersistedError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super("NOT_PERSISTED");
    this.name = "OldOrdersNotPersistedError";
    this.missing = missing;
  }
}

export class VaultNotConfiguredError extends Error {
  constructor() {
    super("ORDER_DATA_KEY_MISSING");
    this.name = "VaultNotConfiguredError";
  }
}

function seal(storeId: StoreId, order: OldOrder) {
  const sealed = sealRecord(storeId, aad(order.orderId), order);
  if (!sealed) throw new VaultNotConfiguredError();
  return sealed;
}

function open(storeId: StoreId, orderId: string, sealed: unknown) {
  if (typeof sealed !== "string") return null;
  const order = openRecord<OldOrder>(storeId, aad(orderId), sealed);
  return order && order.orderId === orderId ? order : null;
}

/** Every saved old order (decrypted). `unreadable` counts entries the current key cannot open. */
export async function loadOldOrders(storeId: StoreId): Promise<{ orders: OldOrder[]; unreadable: number }> {
  const [flat] = await redisPipeline([["HGETALL", HASH(storeId)]], "read", 8000);
  const orders: OldOrder[] = [];
  let unreadable = 0;
  const list = Array.isArray(flat) ? flat : [];
  for (let index = 0; index + 1 < list.length; index += 2) {
    const order = open(storeId, String(list[index]), list[index + 1]);
    if (order) orders.push(order);
    else unreadable += 1;
  }
  return { orders: orders.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)), unreadable };
}

export async function loadOldOrder(storeId: StoreId, orderId: string) {
  const [sealed] = await redisPipeline([["HGET", HASH(storeId), orderId]], "read");
  return open(storeId, orderId, sealed);
}

/**
 * Saves new orders only: an order ID that is already saved is skipped (HSETNX), so importing the
 * same export twice never duplicates anything. Dashboard orders with the same ID that have no
 * customer details get them filled in from the message.
 */
export async function importOldOrders(storeId: StoreId, orders: OldOrder[]) {
  if (orders.length === 0) return { imported: [] as string[], duplicates: [] as string[], backfilled: [] as string[], stored: 0, totalSaved: 0 };
  const sealed = orders.map((order) => seal(storeId, order));
  const results = await redisPipeline(orders.map((order, index) => ["HSETNX", HASH(storeId), order.orderId, sealed[index]]), "write", 8000);
  const imported = orders.filter((_, index) => Number(results[index]) === 1).map((order) => order.orderId);
  const duplicates = orders.filter((_, index) => Number(results[index]) !== 1).map((order) => order.orderId);

  // Read back: success is reported only when every order of the batch is really in storage.
  const present = await redisPipeline(orders.map((order) => ["HEXISTS", HASH(storeId), order.orderId]), "write", 8000);
  const missing = orders.filter((_, index) => Number(present[index]) !== 1).map((order) => order.orderId);
  if (missing.length > 0) throw new OldOrdersNotPersistedError(missing);

  const details = orders.flatMap((order) => {
    const view = oldOrderToDetails(order);
    const sealedDetails = view ? sealOrderDetails(storeId, view) : null;
    return sealedDetails ? [{ orderId: order.orderId, sealed: sealedDetails }] : [];
  });
  const backfilled = await backfillOrderDetails(storeId, details);
  const [total] = await redisPipeline([["HLEN", HASH(storeId)]], "write");
  return { imported, duplicates, backfilled, stored: orders.length, totalSaved: Number(total) || 0 };
}

/** Replaces a saved order (edit, status, archive). null when it does not exist. */
export async function updateOldOrder(storeId: StoreId, order: OldOrder) {
  const [exists] = await redisPipeline([["HEXISTS", HASH(storeId), order.orderId]], "write");
  if (Number(exists) !== 1) return null;
  await redisPipeline([["HSET", HASH(storeId), order.orderId, seal(storeId, order)]], "write");
  return order;
}

export async function deleteOldOrder(storeId: StoreId, orderId: string) {
  const [removed] = await redisPipeline([["HDEL", HASH(storeId), orderId]], "write");
  return Number(removed) === 1;
}
