// Shared by the /api/platform routes: JSON in, Result → JSON out (with the Arabic message for errors).
import { platformErrorText } from "../../messages/ar.ts";
import type { Result } from "./admin-api.ts";

export function reply<T extends object>(result: Result<T>) {
  const headers = { "Cache-Control": "no-store" };
  if (result.ok) return Response.json({ success: true, ...result.value }, { headers });
  return Response.json({ success: false, error: { code: result.code, detail: result.detail, message: platformErrorText(result.code, result.detail) } }, { status: result.status, headers });
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = (await request.json().catch(() => null)) as unknown;
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
