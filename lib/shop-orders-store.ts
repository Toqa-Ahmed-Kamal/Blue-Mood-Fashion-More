// Server-only storage of a store's orders (stores other than Blue Mood). Keys through key(storeId, …):
//
//   shop:orderseq          STR   last order number (INCR; the first order is 1001)
//   shop:orders            ZSET  order number, scored by creation time
//   shop:orders:new        ZSET  the numbers still "new" (for the dashboard's count)
//   shop:order:{number}    STR   JSON ShopOrder (customer details sealed inside)
//   shop:rl:{ipHash}       STR   orders placed from one address in the last 10 minutes
import { parseEdits, withEdit, type OrderEditEntry, type OrderSnapshot } from "./order-history.ts";
import { openRecord, sealRecord } from "./order-vault.ts";
import { redisPipeline, type RedisCommand } from "./redis.ts";
import { canAwaitReply, parseShopOrder, stockChange, type OrderLine, type ShopCustomer, type ShopOrder, type ShopOrderStatus } from "./shop-orders.ts";
import { applyOrderChange, type OrderChange } from "./shop-order-tools.ts";
import { giveStock, takeStock } from "./shop-store.ts";
import type { ShopProduct } from "./shop.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";

const SEQ = (storeId: StoreId) => key(storeId, "shop:orderseq");
const ORDERS = (storeId: StoreId) => key(storeId, "shop:orders");
const NEW_ORDERS = (storeId: StoreId) => key(storeId, "shop:orders:new");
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
/** Its edit history is sealed the same way, bound to the order too. */
const historyAad = (number: number) => `shop-order:${number}:edits`;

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
  const score = Date.parse(order.createdAt);
  const results = await redisPipeline(
    [["SET", ORDER(storeId, order.number), JSON.stringify(order), "NX"], ["ZADD", ORDERS(storeId), score, String(order.number)], ["ZADD", NEW_ORDERS(storeId), score, String(order.number)], ["GET", ORDER(storeId, order.number)]],
    "write",
    8000,
  );
  return typeof results[3] === "string";
}

/** How many orders are still "new" (shown on the dashboard's orders tab). */
export async function countNewOrders(storeId: StoreId) {
  own(storeId);
  const [count] = await redisPipeline([["ZCARD", NEW_ORDERS(storeId)]], "read");
  return Number(count) || 0;
}

export type OpenedOrder = Omit<ShopOrder, "sealed" | "history"> & { customer: ShopCustomer | null; edits: OrderEditEntry[] };

function parseStored(raw: unknown): ShopOrder | null {
  try {
    return typeof raw === "string" ? parseShopOrder(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

const openEdits = (storeId: StoreId, order: ShopOrder) => (order.history ? parseEdits(openRecord<unknown>(storeId, historyAad(order.number), order.history)) : []);

function open(storeId: StoreId, order: ShopOrder): OpenedOrder {
  const { sealed, history: _history, ...rest } = order;
  void _history;
  return { ...rest, customer: openRecord<ShopCustomer>(storeId, customerAad(order.number), sealed), edits: openEdits(storeId, order) };
}

/** The editable part of an order, for its edit history. */
function snapshot(order: Pick<ShopOrder, "lines" | "shippingFee" | "total" | "governorate">, customer: ShopCustomer | null): OrderSnapshot {
  return {
    customerName: customer?.name ?? "",
    phone: customer?.phone ?? "",
    governorate: customer?.governorate || order.governorate,
    area: customer?.area ?? "",
    address: customer?.address ?? "",
    notes: customer?.notes ?? "",
    items: order.lines.map((line) => ({ name: line.name, detail: [line.size, line.color].filter(Boolean).join(" · "), quantity: line.quantity, unitPrice: line.price })),
    shipping: order.shippingFee,
    total: order.total,
  };
}

/** Newest first, customer details opened with the store's key (null when they cannot be opened). */
export async function listOrders(storeId: StoreId, limit = 500): Promise<OpenedOrder[]> {
  own(storeId);
  const [numbers] = await redisPipeline([["ZREVRANGE", ORDERS(storeId), 0, limit - 1]], "read", 5000);
  const list = Array.isArray(numbers) ? numbers.map(Number).filter(Number.isInteger) : [];
  if (list.length === 0) return [];
  const [raws] = await redisPipeline([["MGET", ...list.map((number) => ORDER(storeId, number))]], "read", 8000);
  const orders: OpenedOrder[] = [];
  for (const raw of Array.isArray(raws) ? raws : []) {
    const order = parseStored(raw);
    if (order) orders.push(open(storeId, order));
  }
  return orders;
}

/** How many orders the store has had in all, and since a time (ms). */
export async function countOrders(storeId: StoreId, since: number) {
  own(storeId);
  const [total, recent] = await redisPipeline([["ZCARD", ORDERS(storeId)], ["ZCOUNT", ORDERS(storeId), since, "+inf"]], "read", 5000);
  return { total: Number(total) || 0, since: Number(recent) || 0 };
}

/** Orders created between two times (ms), oldest first, without customer details (for the money report). */
export async function ordersBetween(storeId: StoreId, from: number, to: number): Promise<Omit<ShopOrder, "sealed">[]> {
  own(storeId);
  const [numbers] = await redisPipeline([["ZRANGE", ORDERS(storeId), from, to, "BYSCORE"]], "read", 5000);
  const list = Array.isArray(numbers) ? numbers.map(Number).filter(Number.isInteger) : [];
  const orders: Omit<ShopOrder, "sealed">[] = [];
  for (let start = 0; start < list.length; start += 500) {
    const [raws] = await redisPipeline([["MGET", ...list.slice(start, start + 500).map((number) => ORDER(storeId, number))]], "read", 8000);
    for (const raw of Array.isArray(raws) ? raws : []) {
      const order = parseStored(raw);
      if (order) {
        const rest: Omit<ShopOrder, "sealed"> & { sealed?: string } = { ...order };
        delete rest.sealed;
        delete rest.history;
        orders.push(rest);
      }
    }
  }
  return orders;
}

async function loadOrder(storeId: StoreId, number: number) {
  const [raw] = await redisPipeline([["GET", ORDER(storeId, number)]], "write");
  return parseStored(raw);
}

/** One order with its customer details opened (null when there is no such order). */
export async function getOrder(storeId: StoreId, number: number): Promise<OpenedOrder | null> {
  own(storeId);
  const order = await loadOrder(storeId, number);
  return order && open(storeId, order);
}

function writeOrder(storeId: StoreId, order: ShopOrder): RedisCommand[] {
  const commands: RedisCommand[] = [["SET", ORDER(storeId, order.number), JSON.stringify(order), "XX"]];
  commands.push(order.status === "new" ? ["ZADD", NEW_ORDERS(storeId), Date.parse(order.createdAt), String(order.number)] : ["ZREM", NEW_ORDERS(storeId), String(order.number)]);
  return commands;
}

const piecesTaken = (order: ShopOrder) => order.stockTaken !== false;
const stockLines = (lines: readonly OrderLine[]) => lines.map((line) => ({ productId: line.productId, quantity: line.quantity }));

export type OrderUpdate =
  | { ok: true; order: OpenedOrder }
  | { ok: false; reason: "NOT_FOUND" }
  | { ok: false; reason: "SHORT"; productId: string }
  | { ok: false; reason: "HAS_RETURNS" }
  | { ok: false; reason: "INVALID"; message: string };

/**
 * Changes an order's status. Cancelling gives its pieces back to stock; leaving "cancelled" takes them again
 * (refused when there are not enough left).
 */
export async function setOrderStatus(storeId: StoreId, number: number, status: ShopOrderStatus, by = ""): Promise<OrderUpdate> {
  own(storeId);
  const order = await loadOrder(storeId, number);
  if (!order) return { ok: false, reason: "NOT_FOUND" };
  // Pieces given back are already in stock again: the order must stay delivered while they are recorded.
  if (order.returns?.length && status !== order.status) return { ok: false, reason: "HAS_RETURNS" };
  let stockTaken = piecesTaken(order);
  if (status === "cancelled" && stockTaken) {
    await giveStock(storeId, stockLines(order.lines), { reason: "cancel", ref: String(number), by });
    stockTaken = false;
  } else if (status !== "cancelled" && !stockTaken) {
    const short = await takeStock(storeId, stockLines(order.lines), { reason: "reorder", ref: String(number), by });
    if (short) return { ok: false, reason: "SHORT", productId: short };
    stockTaken = true;
  }
  // "Waiting for the customer's reply" ends when the status changes.
  // The cancel reason stays only while the order stays cancelled.
  const { awaitingReplyAt, cancelReason, ...rest } = order;
  const keep = status === order.status && awaitingReplyAt ? { awaitingReplyAt } : {};
  const reason = status === "cancelled" && cancelReason ? { cancelReason } : {};
  const updated: ShopOrder = { ...rest, ...keep, ...reason, status, stockTaken, updatedAt: new Date().toISOString() };
  await redisPipeline(writeOrder(storeId, updated), "write");
  return { ok: true, order: open(storeId, updated) };
}

/** Marks (or unmarks) "called the customer, waiting for the reply". CLOSED when the order is no longer open. */
export async function setAwaitingReply(storeId: StoreId, number: number, on: boolean): Promise<OrderUpdate | { ok: false; reason: "CLOSED" }> {
  own(storeId);
  const order = await loadOrder(storeId, number);
  if (!order) return { ok: false, reason: "NOT_FOUND" };
  if (on && !canAwaitReply(order.status)) return { ok: false, reason: "CLOSED" };
  const { awaitingReplyAt, ...rest } = order;
  const at = on ? awaitingReplyAt ?? new Date().toISOString() : null;
  const updated: ShopOrder = { ...rest, ...(at ? { awaitingReplyAt: at } : {}), updatedAt: new Date().toISOString() };
  await redisPipeline(writeOrder(storeId, updated), "write");
  return { ok: true, order: open(storeId, updated) };
}

/**
 * Saves an edited order (lines, customer, delivery fee, note). For an order whose pieces are taken, only the
 * difference is taken from / given back to stock.
 */
export async function updateOrder(
  storeId: StoreId,
  number: number,
  edit: { lines: OrderLine[]; customer: ShopCustomer; shippingFee: number | null; note: string; subtotal: number; discount?: number; total: number },
  by = "",
): Promise<OrderUpdate | { ok: false; reason: "VAULT" }> {
  own(storeId);
  const order = await loadOrder(storeId, number);
  if (!order) return { ok: false, reason: "NOT_FOUND" };
  if (order.returns?.length) return { ok: false, reason: "HAS_RETURNS" };
  const sealed = sealRecord(storeId, customerAad(number), edit.customer);
  if (!sealed) return { ok: false, reason: "VAULT" };
  // What it was before this save (customer details included, so sealed too).
  const before = openRecord<ShopCustomer>(storeId, customerAad(number), order.sealed);
  const edits = withEdit(openEdits(storeId, order), snapshot(order, before), snapshot({ ...edit, governorate: edit.customer.governorate }, edit.customer), by);
  const history = edits.length ? sealRecord(storeId, historyAad(number), edits) : null;
  if (piecesTaken(order) && order.status !== "cancelled") {
    const { take, give } = stockChange(order.lines, edit.lines);
    const why = { reason: "edit" as const, ref: String(number), by };
    const short = await takeStock(storeId, take, why);
    if (short) return { ok: false, reason: "SHORT", productId: short };
    await giveStock(storeId, give, why);
  }
  const updated: ShopOrder = {
    ...order,
    lines: edit.lines,
    subtotal: edit.subtotal,
    shippingFee: edit.shippingFee,
    total: edit.total,
    governorate: edit.customer.governorate,
    note: edit.note,
    sealed,
    ...(history ? { history } : {}),
    updatedAt: new Date().toISOString(),
  };
  if (edit.discount !== undefined) {
    if (edit.discount > 0) updated.discount = edit.discount;
    else delete updated.discount;
  }
  await redisPipeline(writeOrder(storeId, updated), "write");
  return { ok: true, order: open(storeId, updated) };
}

/**
 * Deposit, shipping steps, cancel reason or pieces given back (lib/shop-order-tools.ts). Given-back pieces go
 * back to stock; taking them off the list takes them from stock again (refused when not enough are left).
 */
export async function changeOrder(storeId: StoreId, number: number, change: OrderChange, products: readonly ShopProduct[] = [], by = ""): Promise<OrderUpdate> {
  own(storeId);
  const order = await loadOrder(storeId, number);
  if (!order) return { ok: false, reason: "NOT_FOUND" };
  const applied = applyOrderChange(order, change, new Date(), products);
  if ("error" in applied) return { ok: false, reason: "INVALID", message: applied.error };
  if (piecesTaken(order)) {
    // Pieces taken again come off the returns list; pieces given back are new returns.
    const short = await takeStock(storeId, applied.take, { reason: "return-undo", ref: String(number), by });
    if (short) return { ok: false, reason: "SHORT", productId: short };
    await giveStock(storeId, applied.give, { reason: "return", ref: String(number), by });
  }
  const updated: ShopOrder = { ...applied.order, updatedAt: new Date().toISOString() };
  await redisPipeline(writeOrder(storeId, updated), "write");
  return { ok: true, order: open(storeId, updated) };
}
