// Server-only storage of a store's orders (stores other than Blue Mood). Keys through key(storeId, …):
//
//   shop:orderseq          STR   last order number (INCR; the first order is 1001)
//   shop:orders            ZSET  order number, scored by creation time
//   shop:order:{number}    STR   JSON ShopOrder (customer details sealed inside)
//   shop:rl:{ipHash}       STR   orders placed from one address in the last 10 minutes
import { openRecord } from "./order-vault.ts";
import { redisPipeline } from "./redis.ts";
import { parseShopOrder, type ShopCustomer, type ShopOrder, type ShopOrderStatus } from "./shop-orders.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";

const SEQ = (storeId: StoreId) => key(storeId, "shop:orderseq");
const ORDERS = (storeId: StoreId) => key(storeId, "shop:orders");
const ORDER = (storeId: StoreId, number: number) => key(storeId, `shop:order:${number}`);
const RATE = (storeId: StoreId, ipHash: string) => key(storeId, `shop:rl:${ipHash}`);
const FIRST_NUMBER = 1000;
export const ORDERS_PER_WINDOW = 8;
const WINDOW_SECONDS = 600;

function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  return storeId;
}

/** The customer's sealed details are bound to the store and the order number. */
export const customerAad = (number: number) => `shop-order:${number}`;

/** Counts one order attempt from this address; false when over the limit. */
export async function allowOrder(storeId: StoreId, ipHash: string) {
  own(storeId);
  const [count] = await redisPipeline([["INCR", RATE(storeId, ipHash)], ["EXPIRE", RATE(storeId, ipHash), WINDOW_SECONDS, "NX"]], "write");
  return Number(count) <= ORDERS_PER_WINDOW;
}

export async function nextOrderNumber(storeId: StoreId) {
  own(storeId);
  const [seq] = await redisPipeline([["INCR", SEQ(storeId)]], "write");
  return FIRST_NUMBER + Number(seq);
}

export async function saveNewOrder(storeId: StoreId, order: ShopOrder) {
  own(storeId);
  const results = await redisPipeline([["SET", ORDER(storeId, order.number), JSON.stringify(order), "NX"], ["ZADD", ORDERS(storeId), Date.parse(order.createdAt), String(order.number)], ["GET", ORDER(storeId, order.number)]], "write", 8000);
  return typeof results[2] === "string";
}

export type OpenedOrder = Omit<ShopOrder, "sealed"> & { customer: ShopCustomer | null };

/** Newest first, customer details opened with the store's key (null when they cannot be opened). */
export async function listOrders(storeId: StoreId, limit = 500): Promise<OpenedOrder[]> {
  own(storeId);
  const [numbers] = await redisPipeline([["ZREVRANGE", ORDERS(storeId), 0, limit - 1]], "read", 5000);
  const list = Array.isArray(numbers) ? numbers.map(Number).filter(Number.isInteger) : [];
  if (list.length === 0) return [];
  const [raws] = await redisPipeline([["MGET", ...list.map((number) => ORDER(storeId, number))]], "read", 8000);
  const orders: OpenedOrder[] = [];
  for (const raw of Array.isArray(raws) ? raws : []) {
    let order: ShopOrder | null = null;
    try {
      order = typeof raw === "string" ? parseShopOrder(JSON.parse(raw)) : null;
    } catch {
      order = null;
    }
    if (!order) continue;
    const { sealed, ...rest } = order;
    orders.push({ ...rest, customer: openRecord<ShopCustomer>(storeId, customerAad(order.number), sealed) });
  }
  return orders;
}

export async function setOrderStatus(storeId: StoreId, number: number, status: ShopOrderStatus) {
  own(storeId);
  const [raw] = await redisPipeline([["GET", ORDER(storeId, number)]], "write");
  let order: ShopOrder | null = null;
  try {
    order = typeof raw === "string" ? parseShopOrder(JSON.parse(raw)) : null;
  } catch {
    order = null;
  }
  if (!order) return null;
  const updated: ShopOrder = { ...order, status, updatedAt: new Date().toISOString() };
  await redisPipeline([["SET", ORDER(storeId, number), JSON.stringify(updated), "XX"]], "write");
  return updated;
}
