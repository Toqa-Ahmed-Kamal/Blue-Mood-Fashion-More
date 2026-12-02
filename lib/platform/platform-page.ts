// For the /platform pages (server components): the signed-in super admin, or null. Same checks as the APIs
// (lib/platform/platform-auth.ts): a platform session, a user that is still active and still a platform admin.
import { cookies } from "next/headers";

import { PLATFORM_SESSION_COOKIE, readSession } from "./sessions.ts";
import { getUserState } from "./store-directory.ts";

export async function currentPlatformAdmin(): Promise<{ userId: string; name: string } | null> {
  try {
    const session = await readSession((await cookies()).get(PLATFORM_SESSION_COOKIE)?.value);
    if (!session || session.kind !== "platform") return null;
    const user = await getUserState(session.userId);
    return user?.active && user.isPlatformAdmin ? { userId: session.userId, name: user.name } : null;
  } catch {
    return null;
  }
}
