// Server-only storage for Financial Management (same Upstash Redis, no TTL — kept until deleted).
//
// Keys (prefix bm:{prod|preview|dev}:v1:)
//   finance:costs      HASH  productId → JSON ProductCost (factory name + factory price per piece)
//   finance:expenses   HASH  expenseId → JSON Expense
//   finance:factories  SET   factory names added by the admin (DEFAULT_FACTORY is always there)
//   finance:direct     HASH  saleId → JSON DirectSale (sales to friends and family; the buyer is a short optional label)
// No customer data (phones, addresses) is stored here.
import type { DirectSale } from "./direct-sales.ts";
import { DEFAULT_FACTORY, type Expense, type ProductCost } from "./finance.ts";
import { redisPipeline } from "./redis.ts";
import { key, type StoreId } from "./store-keys.ts";

const COSTS = (storeId: StoreId) => key(storeId, "finance:costs");
const EXPENSES = (storeId: StoreId) => key(storeId, "finance:expenses");
const FACTORIES = (storeId: StoreId) => key(storeId, "finance:factories");
const DIRECT = (storeId: StoreId) => key(storeId, "finance:direct");

/** Factory names: the default, every one added by the admin, and any already used on a product. */
export async function loadFactories(storeId: StoreId, costs: Record<string, ProductCost> = {}) {
  const [members] = await redisPipeline([["SMEMBERS", FACTORIES(storeId)]], "read");
  const names = new Set([DEFAULT_FACTORY, ...(Array.isArray(members) ? members.map(String) : []), ...Object.values(costs).map((cost) => cost.factory).filter(Boolean)]);
  return [...names].toSorted((a, b) => (a === DEFAULT_FACTORY ? -1 : b === DEFAULT_FACTORY ? 1 : a.localeCompare(b, "ar")));
}

export async function addFactory(storeId: StoreId, name: string) {
  const [, present] = await redisPipeline([["SADD", FACTORIES(storeId), name], ["SISMEMBER", FACTORIES(storeId), name]], "write");
  return Number(present) === 1;
}

function parseHash<T>(flat: unknown): T[] {
  const list = Array.isArray(flat) ? flat : [];
  const values: T[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      values.push(JSON.parse(String(list[index])) as T);
    } catch {
      // Skip a corrupt entry instead of failing the whole page.
    }
  }
  return values;
}

export async function loadProductCosts(storeId: StoreId): Promise<Record<string, ProductCost>> {
  const [flat] = await redisPipeline([["HGETALL", COSTS(storeId)]], "read", 5000);
  return Object.fromEntries(parseHash<ProductCost>(flat).map((cost) => [cost.productId, cost]));
}

/** Costs of the given products only (used when an order is confirmed). Write token: called inside writes. */
export async function productCostsFor(storeId: StoreId, productIds: string[]): Promise<Record<string, ProductCost>> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const [values] = await redisPipeline([["HMGET", COSTS(storeId), ...ids]], "write");
  const result: Record<string, ProductCost> = {};
  ids.forEach((id, index) => {
    const raw = (values as (string | null)[] | null)?.[index];
    if (typeof raw !== "string") return;
    try {
      result[id] = JSON.parse(raw) as ProductCost;
    } catch {
      // ignore
    }
  });
  return result;
}

/** Saves a product's factory name and cost, and reads it back before reporting success. */
export async function saveProductCost(storeId: StoreId, cost: ProductCost) {
  const [, stored] = await redisPipeline([["HSET", COSTS(storeId), cost.productId, JSON.stringify(cost)], ["HGET", COSTS(storeId), cost.productId]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as ProductCost) : null;
}

export async function loadExpenses(storeId: StoreId): Promise<Expense[]> {
  const [flat] = await redisPipeline([["HGETALL", EXPENSES(storeId)]], "read", 5000);
  return parseHash<Expense>(flat).toSorted((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export async function loadExpense(storeId: StoreId, id: string) {
  const [raw] = await redisPipeline([["HGET", EXPENSES(storeId), id]], "write");
  return typeof raw === "string" ? (JSON.parse(raw) as Expense) : null;
}

/** Adds or replaces an expense, and reads it back before reporting success. */
export async function saveExpense(storeId: StoreId, expense: Expense) {
  const [, stored] = await redisPipeline([["HSET", EXPENSES(storeId), expense.id, JSON.stringify(expense)], ["HGET", EXPENSES(storeId), expense.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as Expense) : null;
}

export async function deleteExpense(storeId: StoreId, id: string) {
  const [removed] = await redisPipeline([["HDEL", EXPENSES(storeId), id]], "write");
  return Number(removed) === 1;
}

export async function loadDirectSales(storeId: StoreId): Promise<DirectSale[]> {
  const [flat] = await redisPipeline([["HGETALL", DIRECT(storeId)]], "read", 5000);
  return parseHash<DirectSale>(flat).toSorted((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export async function loadDirectSale(storeId: StoreId, id: string) {
  const [raw] = await redisPipeline([["HGET", DIRECT(storeId), id]], "write");
  return typeof raw === "string" ? (JSON.parse(raw) as DirectSale) : null;
}

/** Adds or replaces a direct sale, and reads it back before reporting success. */
export async function saveDirectSale(storeId: StoreId, sale: DirectSale) {
  const [, stored] = await redisPipeline([["HSET", DIRECT(storeId), sale.id, JSON.stringify(sale)], ["HGET", DIRECT(storeId), sale.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as DirectSale) : null;
}

export async function deleteDirectSale(storeId: StoreId, id: string) {
  const [removed] = await redisPipeline([["HDEL", DIRECT(storeId), id]], "write");
  return Number(removed) === 1;
}
