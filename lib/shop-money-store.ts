// Server-only: a store's expenses (stores other than Blue Mood).   shop:expenses  HASH  expenseId → JSON ShopExpense
import { redisPipeline } from "./redis.ts";
import { parseExpense, type ShopExpense } from "./shop-money.ts";
import { isBm, key, type StoreId } from "./store-keys.ts";

const EXPENSES = (storeId: StoreId) => key(storeId, "shop:expenses");

function own(storeId: StoreId) {
  if (isBm(storeId)) throw new Error("SHOP_NOT_FOR_BM");
  return storeId;
}

/** Newest day first. */
export async function loadExpenses(storeId: StoreId): Promise<ShopExpense[]> {
  own(storeId);
  const [flat] = await redisPipeline([["HGETALL", EXPENSES(storeId)]], "read", 5000);
  const list = Array.isArray(flat) ? flat : [];
  const expenses: ShopExpense[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      const expense = parseExpense(JSON.parse(String(list[index])));
      if (expense) expenses.push(expense);
    } catch {
      // Skip a broken entry.
    }
  }
  return expenses.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export async function countExpenses(storeId: StoreId) {
  own(storeId);
  const [count] = await redisPipeline([["HLEN", EXPENSES(storeId)]], "write");
  return Number(count) || 0;
}

export async function saveExpense(storeId: StoreId, expense: ShopExpense) {
  own(storeId);
  await redisPipeline([["HSET", EXPENSES(storeId), expense.id, JSON.stringify(expense)]], "write");
}

export async function deleteExpense(storeId: StoreId, id: string) {
  own(storeId);
  const [removed] = await redisPipeline([["HDEL", EXPENSES(storeId), id]], "write");
  return Number(removed) === 1;
}
