import { requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { checkRange, moneyReport } from "@/lib/shop-money";
import { loadExpenses } from "@/lib/shop-money-store";
import { ordersBetween } from "@/lib/shop-orders-store";

export const runtime = "nodejs";

/** The money report of a period (?from=YYYY-MM-DD&to=YYYY-MM-DD, Cairo days) and that period's expenses. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["money"]);
  if (gate instanceof Response) return gate;
  const params = new URL(request.url).searchParams;
  const range = checkRange(params.get("from"), params.get("to"));
  if ("error" in range) return shopFail(400, "INVALID_RANGE", range.error);
  try {
    // A day either side, then each order is placed on its own Cairo day by the report.
    const start = Date.parse(`${range.from}T00:00:00Z`) - 86_400_000;
    const end = Date.parse(`${range.to}T23:59:59Z`) + 86_400_000;
    const [orders, expenses] = await Promise.all([ordersBetween(gate.storeId, start, end), loadExpenses(gate.storeId)]);
    return shopJson(200, {
      success: true,
      report: moneyReport(orders, expenses, range.from, range.to),
      expenses: expenses.filter((expense) => expense.date >= range.from && expense.date <= range.to),
    });
  } catch {
    return storageFailed("تحميل الحسابات");
  }
}
