import { requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { deleteExpense } from "@/lib/shop-money-store";

export const runtime = "nodejs";

export async function DELETE(request: Request, context: { params: Promise<{ expenseId: string }> }) {
  const gate = await requireShopAccess(request, ["money"], { write: true });
  if (gate instanceof Response) return gate;
  const { expenseId } = await context.params;
  if (!/^e-[a-z\d]{6,30}$/.test(expenseId)) return shopFail(404, "NOT_FOUND", "المصروف غير موجود.");
  try {
    if (!(await deleteExpense(gate.storeId, expenseId))) return shopFail(404, "NOT_FOUND", "المصروف غير موجود.");
    return shopJson(200, { success: true });
  } catch {
    return storageFailed("حذف المصروف");
  }
}
