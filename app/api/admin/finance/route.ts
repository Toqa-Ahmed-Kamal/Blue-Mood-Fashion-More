import { can, requireDashboardAccess } from "@/lib/admin-users";
import { loadAllOrdersForSummary } from "@/lib/analytics-store";
import { DEFAULT_FACTORY, buildFinanceReport } from "@/lib/finance";
import { loadDirectSales, loadExpenses, loadFactories, loadProductCosts } from "@/lib/finance-store";
import { loadOldOrders } from "@/lib/old-orders-store";
import { isOrderVaultConfigured } from "@/lib/order-vault";
import { RedisUnavailableError } from "@/lib/redis";
import { basePriceOf, catalog, isAutoSoldOut, isBigSize, isBuiltInProduct, isEditedProduct, isManualSoldOut, listPriceOf, wasPriceOf } from "@/lib/site-data";
import { ensureCustomProducts } from "@/lib/custom-products-store";
import { storeOf } from "@/lib/platform/store-header";
import { loadCourierLedger } from "@/lib/couriers-store";
import { ledgerEffects } from "@/lib/shipment";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Financial Management: profit report for ?from=YYYY-MM-DD&to=YYYY-MM-DD (both optional), the catalog
 * with factory costs, and all expenses. Read-only; no customer data in the response.
 */
export async function GET(request: Request) {
  const access = await requireDashboardAccess(request, ["money", "products"]);
  if (access instanceof Response) return access;
  // "المنتجات والعروض" without "الفلوس": the products and their prices only, no profit report or expenses.
  const showMoney = can(access, "money");
  const params = new URL(request.url).searchParams;
  try {
    await ensureCustomProducts(storeOf(request));
    const vault = isOrderVaultConfigured();
    const [live, old, costs, expenses, directSales, ledger] = await Promise.all([
      loadAllOrdersForSummary(storeOf(request)),
      vault ? loadOldOrders(storeOf(request)) : Promise.resolve({ orders: [], unreadable: 0 }),
      loadProductCosts(storeOf(request)),
      loadExpenses(storeOf(request)),
      loadDirectSales(storeOf(request)),
      loadCourierLedger(storeOf(request)),
    ]);
    const effects = ledgerEffects(ledger);
    const report = buildFinanceReport({ live: live.map((item) => item.order), old: old.orders, costs, expenses, direct: directSales, companyCharges: effects.companyCharges, transferred: effects.transferred, ledgerCharges: effects.orderCharges, from: params.get("from"), to: params.get("to") });
    const factories = await loadFactories(storeOf(request), costs);
    const products = catalog.map((product) => ({
      productId: product.id,
      name: product.name,
      category: product.category,
      image: product.image,
      hidden: Boolean(product.hidden),
      // Deleted from the dashboard (or by the team): only listed under "المنتجات الممسوحة".
      deleted: Boolean(product.removed),
      salePrice: listPriceOf(product),
      // Original price (code, or saved with an added product); differs from salePrice after a change.
      basePrice: basePriceOf(product),
      // Price before the discount ("بدل كذا"), shown struck through on the store.
      wasPrice: wasPriceOf(product),
      // Every product without a saved factory comes from the default factory.
      factory: costs[product.id]?.factory || DEFAULT_FACTORY,
      custom: !isBuiltInProduct(product.id),
      edited: isEditedProduct(product.id),
      pending: Boolean(product.pending),
      team: product.addedBy === "team",
      soldOut: isManualSoldOut(product.id),
      autoSoldOut: isAutoSoldOut(product.id),
      bigSize: isBigSize(product.id),
      imageAlt: product.imageAlt,
      price: product.price ?? null,
      maxWeightKg: product.maxWeightKg ?? null,
      cost: costs[product.id]?.cost ?? null,
      costUpdatedAt: costs[product.id]?.updatedAt ?? null,
    }));
    if (!showMoney) return json(200, { success: true, report: null, products, expenses: [], directSales: [], factories, vaultConfigured: vault, unreadableOldOrders: 0 });
    return json(200, { success: true, report, products, expenses, directSales, factories, vaultConfigured: vault, unreadableOldOrders: old.unreadable });
  } catch (error) {
    console.error("[admin] finance report failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مش قادرين نحسب الماليات دلوقتي. جربي تاني." } });
  }
}
