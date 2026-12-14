import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { deleteCourierCompany, loadCourierCompanies, saveCourierCompany } from "@/lib/couriers-store";
import { sameCompany, sanitizeCourierCompany } from "@/lib/shipment";

export const runtime = "nodejs";

const ID = /^k[\da-f]{12}$/;

/** Edits a company (orders keep the name they were saved with). */
export async function PUT(request: Request, context: { params: Promise<{ companyId: string }> }) {
  const gate = await requireShopAccess(request, ["orders"], { write: true, feature: "shipping" });
  if (gate instanceof Response) return gate;
  const { companyId } = await context.params;
  if (!ID.test(companyId)) return shopFail(404, "NOT_FOUND", "الشركة غير موجودة.");
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  try {
    const companies = await loadCourierCompanies(gate.storeId);
    const current = companies.find((entry) => entry.id === companyId);
    if (!current) return shopFail(404, "NOT_FOUND", "الشركة غير موجودة.");
    const company = sanitizeCourierCompany(body, companyId, new Date(), current.createdAt);
    if ("error" in company) return shopFail(400, "INVALID_COMPANY", company.error);
    if (companies.some((entry) => entry.id !== companyId && sameCompany(entry.name, company.name))) return shopFail(409, "SAME_NAME", "الشركة دي موجودة بالفعل.");
    const saved = await saveCourierCompany(gate.storeId, company);
    if (!saved) return storageFailed("حفظ الشركة");
    return shopJson(200, { success: true, company: saved });
  } catch {
    return storageFailed("حفظ الشركة");
  }
}

/** Removes a company from the list (its orders keep its name). */
export async function DELETE(request: Request, context: { params: Promise<{ companyId: string }> }) {
  const gate = await requireShopAccess(request, ["orders"], { write: true, feature: "shipping" });
  if (gate instanceof Response) return gate;
  const { companyId } = await context.params;
  if (!ID.test(companyId)) return shopFail(404, "NOT_FOUND", "الشركة غير موجودة.");
  try {
    if (!(await deleteCourierCompany(gate.storeId, companyId))) return shopFail(404, "NOT_FOUND", "الشركة غير موجودة.");
    return shopJson(200, { success: true });
  } catch {
    return storageFailed("حذف الشركة");
  }
}
