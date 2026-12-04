import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { MAX_EXPENSES, newExpenseId, sanitizeExpense, type ShopExpense } from "@/lib/shop-money";
import { countExpenses, saveExpense } from "@/lib/shop-money-store";

export const runtime = "nodejs";

/** Adds an expense: { name, amount, date }. */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["money"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const checked = sanitizeExpense(body);
  if ("error" in checked) return shopFail(400, "INVALID_EXPENSE", checked.error);
  try {
    if ((await countExpenses(gate.storeId)) >= MAX_EXPENSES) return shopFail(409, "EXPENSES_FULL", `الحد الأقصى ${MAX_EXPENSES} مصروف.`);
    const expense: ShopExpense = { id: newExpenseId(), ...checked.input, createdAt: new Date().toISOString() };
    await saveExpense(gate.storeId, expense);
    return shopJson(200, { success: true, expense });
  } catch {
    return storageFailed("حفظ المصروف");
  }
}
