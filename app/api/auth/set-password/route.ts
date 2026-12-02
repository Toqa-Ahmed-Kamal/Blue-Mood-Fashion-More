import { isSameOrigin } from "@/lib/admin-auth";
import { PlatformError } from "@/lib/platform/errors";
import { redeemPasswordLink } from "@/lib/platform/service";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Sets the password from a one-time link (48 h, one use; only the token's hash is stored). Signs the user out everywhere. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let token = "";
  let password = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    token = typeof body?.token === "string" ? body.token : "";
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    return json(400, { success: false, error: { code: "INVALID_INPUT" } });
  }
  try {
    await redeemPasswordLink(token, password);
    return json(200, { success: true });
  } catch (error) {
    if (error instanceof PlatformError) return json(error.code === "INVALID_INPUT" ? 400 : 410, { success: false, error: { code: error.code, detail: error.detail } });
    console.error("[auth] set password failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "DATABASE_UNAVAILABLE" } });
  }
}
