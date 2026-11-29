import { cookies } from "next/headers";

import { isSameOrigin } from "@/lib/admin-auth";
import { isPlatformHost } from "@/lib/platform/platform-auth";
import { deleteSession, PLATFORM_SESSION_COOKIE, sessionCookieOptions } from "@/lib/platform/sessions";

export async function POST(request: Request) {
  if (!isPlatformHost(request.headers.get("host"))) return Response.json({ success: false }, { status: 404 });
  if (!isSameOrigin(request)) return Response.json({ success: false }, { status: 403 });
  const jar = await cookies();
  await deleteSession(jar.get(PLATFORM_SESSION_COOKIE)?.value).catch(() => undefined);
  jar.set(PLATFORM_SESSION_COOKIE, "", sessionCookieOptions(0));
  return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
}
