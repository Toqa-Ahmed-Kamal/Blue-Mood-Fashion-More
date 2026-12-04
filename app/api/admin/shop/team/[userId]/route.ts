import { platformRepos, removeMembership, setMembership } from "@/lib/platform/service";
import { readShopBody, requireShopAccess, shopFail, shopJson, teamFailure } from "@/lib/platform/shop-access";

export const runtime = "nodejs";

type Context = { params: Promise<{ userId: string }> };

/** The member to change: must be in this store, not an owner, and not the one asking. */
async function target(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["team"], { write: true });
  if (gate instanceof Response) return gate;
  const { userId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) return shopFail(404, "NOT_FOUND", "العضو غير موجود.");
  if (userId === gate.access.userId) return shopFail(400, "SELF", "لا يمكن تعديل صلاحيتك أو حذف نفسك من هنا.");
  const members = await platformRepos().memberships.listForStore(gate.storeId);
  const member = members.find((item) => item.userId === userId);
  if (!member) return shopFail(404, "NOT_FOUND", "العضو غير موجود.");
  if (member.role === "owner") return shopFail(403, "OWNER", "لا يمكن تعديل المالك من هنا. يرجى التواصل مع إدارة المنصة.");
  return { gate, member };
}

/** Changes a member's role: { role: admin | staff }. */
export async function PATCH(request: Request, context: Context) {
  try {
    const found = await target(request, context);
    if (found instanceof Response) return found;
    const body = await readShopBody(request);
    if (body instanceof Response) return body;
    if (body.role !== "admin" && body.role !== "staff") return shopFail(400, "INVALID_INPUT", "يرجى اختيار الصلاحية.");
    await setMembership(found.member.userId, found.gate.storeId, body.role, { userId: found.gate.access.userId });
    return shopJson(200, { success: true, role: body.role });
  } catch (error) {
    return teamFailure(error);
  }
}

/** Removes a member from this store (their account stays; they lose access to this store at once). */
export async function DELETE(request: Request, context: Context) {
  try {
    const found = await target(request, context);
    if (found instanceof Response) return found;
    await removeMembership(found.member.userId, found.gate.storeId, { userId: found.gate.access.userId });
    return shopJson(200, { success: true });
  } catch (error) {
    return teamFailure(error);
  }
}
