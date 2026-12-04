import { createUser, platformRepos, setMembership } from "@/lib/platform/service";
import { readShopBody, requireShopAccess, shopFail, shopJson, teamFailure } from "@/lib/platform/shop-access";
import { emailSchema, personNameSchema } from "@/lib/platform/validation";

export const runtime = "nodejs";

const ROLES = ["admin", "staff"] as const;
type TeamRole = (typeof ROLES)[number];
const isTeamRole = (value: unknown): value is TeamRole => typeof value === "string" && (ROLES as readonly string[]).includes(value);

/** The store's members and how many seats its plan allows (owner and admin). */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["team"]);
  if (gate instanceof Response) return gate;
  try {
    const repos = platformRepos();
    const [members, store] = await Promise.all([repos.memberships.listForStore(gate.storeId), repos.stores.getById(gate.storeId)]);
    const plan = store ? await repos.plans.get(store.planId) : null;
    return shopJson(200, {
      success: true,
      members: members.map((member) => ({ userId: member.userId, name: member.name, email: member.email, role: member.role, you: member.userId === gate.access.userId })),
      seats: { used: members.filter((member) => member.role !== "owner").length, limit: plan?.limits.staff ?? null },
    });
  } catch (error) {
    return teamFailure(error);
  }
}

/**
 * Adds a member: { name, email, role: admin | staff }. An e-mail that already has an account joins with it
 * (same password). A new one gets a one-time link to set a password (48 h), shown once, to send by hand.
 */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["team"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const name = personNameSchema.safeParse(body.name);
  const email = emailSchema.safeParse(body.email);
  if (!name.success) return shopFail(400, "INVALID_INPUT", "يرجى كتابة الاسم (حرفين على الأقل).");
  if (!email.success) return shopFail(400, "INVALID_INPUT", "البريد الإلكتروني غير صحيح.");
  if (!isTeamRole(body.role)) return shopFail(400, "INVALID_INPUT", "يرجى اختيار الصلاحية.");
  const actor = { userId: gate.access.userId };
  try {
    const repos = platformRepos();
    const existing = await repos.users.getByEmail(email.data);
    if (existing) {
      if (existing.memberships.some((membership) => membership.storeId === gate.storeId)) return shopFail(409, "ALREADY_MEMBER", "هذا البريد عضو في المتجر بالفعل.");
      await setMembership(existing.id, gate.storeId, body.role, actor);
      return shopJson(200, { success: true, existing: true, setPasswordUrl: null });
    }
    const created = await createUser({ name: name.data, email: email.data, memberships: [{ storeId: gate.storeId, role: body.role }] }, actor);
    const host = request.headers.get("host") ?? "";
    const scheme = host.startsWith("localhost") || host.includes(".localhost") ? "http" : "https";
    return shopJson(200, { success: true, existing: false, setPasswordUrl: `${scheme}://${host}/admin/set-password?token=${encodeURIComponent(created.passwordToken)}` });
  } catch (error) {
    return teamFailure(error);
  }
}
