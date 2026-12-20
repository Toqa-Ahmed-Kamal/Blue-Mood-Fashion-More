import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { deleteCourierCompany, loadCourierCompanies, saveCourierCompany } from "@/lib/couriers-store";
import { sameCompany, sanitizeCourierCompany } from "@/lib/shipment";
import { listOrders } from "@/lib/shop-orders-store";
import { shopCompanyTotals } from "@/lib/shop-shipping";

export const runtime = "nodejs";

const MAX_COMPANIES = 30;
const newCompanyId = () => `k${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** The store's shipping companies, and what each one owes over the orders given to it. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["orders"], { feature: "shipping" });
  if (gate instanceof Response) return gate;
  try {
    // ?only=companies: just the list (the order's shipping window).
    if (new URL(request.url).searchParams.get("only") === "companies") return shopJson(200, { success: true, companies: await loadCourierCompanies(gate.storeId), totals: [] });
    const [companies, orders] = await Promise.all([loadCourierCompanies(gate.storeId), listOrders(gate.storeId)]);
    return shopJson(200, { success: true, companies, totals: shopCompanyTotals(orders) });
  } catch {
    return storageFailed("تحميل شركات الشحن");
  }
}

/** Adds a company: { name, phone?, note?, self? }. */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["orders"], { write: true, feature: "shipping" });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const company = sanitizeCourierCompany(body, newCompanyId(), new Date());
  if ("error" in company) return shopFail(400, "INVALID_COMPANY", company.error);
  try {
    const companies = await loadCourierCompanies(gate.storeId);
    if (companies.length >= MAX_COMPANIES) return shopFail(409, "COMPANIES_FULL", `الحد الأقصى ${MAX_COMPANIES} شركة.`);
    if (companies.some((entry) => sameCompany(entry.name, company.name))) return shopFail(409, "SAME_NAME", "الشركة دي موجودة بالفعل.");
    const saved = await saveCourierCompany(gate.storeId, company);
    if (!saved) {
      await deleteCourierCompany(gate.storeId, company.id).catch(() => undefined);
      return storageFailed("حفظ الشركة");
    }
    return shopJson(200, { success: true, company: saved });
  } catch {
    return storageFailed("حفظ الشركة");
  }
}
