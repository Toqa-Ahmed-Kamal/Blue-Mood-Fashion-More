import { cookies } from "next/headers";

import { fillText, storeTexts } from "@/messages/ar";
import { ADMIN_COOKIE, adminCookieOptions, createAdminSessionToken, isAdminAuthConfigured, isSameOrigin, verifyAdminPassword } from "@/lib/admin-auth";
import { USER_COOKIE, createUserSessionToken, loadUsers, normalizeUsername, saveUser, storeGate, userCookieOptions, verifyUserPassword } from "@/lib/admin-users";
import { clearLoginFailures, clientIp, hashIp, isLoginLocked, recordLoginFailure } from "@/lib/analytics-store";
import { isPlatformDbConfigured } from "@/lib/db/client";
import { dummyPasswordHash, verifyPlatformPassword } from "@/lib/platform/passwords";
import * as emailLimit from "@/lib/platform/rate-limit";
import { createSession, STORE_SESSION_COOKIE, STORE_SESSION_SECONDS, sessionCookieOptions } from "@/lib/platform/sessions";
import { membershipRole } from "@/lib/platform/store-directory";
import { emailSchema } from "@/lib/platform/validation";
import { getRepos } from "@/lib/repos";
import { isBm, type StoreId } from "@/lib/store-keys";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const gate = await storeGate(request);
  if (gate instanceof Response) return gate;
  const { storeId } = gate;

  let body: Record<string, unknown> = {};
  try {
    const value = await request.json();
    if (typeof value === "object" && value !== null) body = value as Record<string, unknown>;
  } catch {
    // Treated as a wrong password below.
  }
  const password = typeof body.password === "string" ? body.password : "";
  const ipHash = hashIp(clientIp(request));

  if (typeof body.email === "string" && body.email.trim()) return emailLogin(storeId, body.email, password, ipHash);
  // The old logins (shared password, dashboard usernames) are Blue Mood's only.
  if (!isBm(storeId)) return json(401, { success: false, error: { code: "INVALID_PASSWORD", message: storeTexts.wrongCredentials } });
  return legacyLogin(storeId, password, normalizeUsername(body.username), ipHash);
}

/** E-mail + password, for any store: an active user with a membership in THIS store. */
async function emailLogin(storeId: StoreId, rawEmail: string, password: string, ipHash: string) {
  const parsed = emailSchema.safeParse(rawEmail);
  const email = parsed.success ? parsed.data : rawEmail.trim().toLowerCase().slice(0, 254);
  if (!isPlatformDbConfigured()) return json(503, { success: false, error: { code: "NOT_CONFIGURED", message: storeTexts.serviceUnavailable } });
  try {
    const lockedFor = await emailLimit.loginLockedFor(email, ipHash);
    if (lockedFor > 0) return json(429, { success: false, error: { code: "TOO_MANY_ATTEMPTS", message: fillText(storeTexts.lockedOut, { minutes: Math.ceil(lockedFor / 60) }) } });

    const auth = parsed.success ? await getRepos().users.getAuthByEmail(email) : null;
    const passwordOk = await verifyPlatformPassword(password, auth?.passwordHash ?? dummyPasswordHash());
    const role = auth && passwordOk && auth.user.status === "active" ? await membershipRole(storeId, auth.user.id) : null;
    if (!auth || !role) {
      // Same answer for an unknown e-mail, a wrong password, a disabled account and no membership here.
      await emailLimit.recordLoginFailure(email, ipHash);
      return json(401, { success: false, error: { code: "INVALID_CREDENTIALS", message: storeTexts.wrongCredentials } });
    }
    await emailLimit.clearLoginFailures(email, ipHash);
    const token = await createSession({ kind: "store", userId: auth.user.id, storeId, impersonatorUserId: null }, STORE_SESSION_SECONDS);
    await getRepos().users.recordLogin(auth.user.id).catch(() => undefined);
    const jar = await cookies();
    jar.set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
    jar.set(USER_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
    jar.set(STORE_SESSION_COOKIE, token, sessionCookieOptions(STORE_SESSION_SECONDS));
    return json(200, { success: true });
  } catch (error) {
    console.error("[auth] e-mail login failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: storeTexts.serviceUnavailable } });
  }
}

/** Blue Mood's old logins, kept as a fallback until they are switched off. Every use is logged as a warning. */
async function legacyLogin(storeId: StoreId, password: string, username: string, ipHash: string) {
  if (!isAdminAuthConfigured()) {
    console.error("[admin] ADMIN_PASSWORD_HASH / ADMIN_SESSION_SECRET are missing or invalid");
    return json(503, { success: false, error: { code: "NOT_CONFIGURED", message: "الدخول مش متفعّل لسه على السيرفر." } });
  }
  // Throttling needs Redis; if Redis is down the slow scrypt check still limits guessing.
  const locked = await isLoginLocked(storeId, ipHash).catch(() => false);
  if (locked) return json(429, { success: false, error: { code: "TOO_MANY_ATTEMPTS", message: "محاولات كتير غلط. استني ربع ساعة وجربي تاني." } });

  // A dashboard user (username + password): their own session, limited to their sections.
  if (username) {
    let user = null;
    try {
      user = (await loadUsers(storeId)).find((item) => item.username === username) ?? null;
    } catch {
      return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مش قادرين نتأكد دلوقتي. جربي تاني." } });
    }
    if (!user || !user.active || !verifyUserPassword(password, user)) {
      await recordLoginFailure(storeId, ipHash).catch(() => {});
      return json(401, { success: false, error: { code: "INVALID_PASSWORD", message: "اسم الدخول أو الباسورد غلط." } });
    }
    await clearLoginFailures(storeId, ipHash).catch(() => {});
    await saveUser(storeId, { ...user, lastLoginAt: new Date().toISOString() }).catch(() => false);
    console.warn("[auth] legacy login used: Blue Mood dashboard username (switch to e-mail login when ready)", { username });
    const jar = await cookies();
    jar.set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
    jar.set(STORE_SESSION_COOKIE, "", sessionCookieOptions(0));
    jar.set(USER_COOKIE, createUserSessionToken(user), userCookieOptions);
    return json(200, { success: true });
  }

  if (!verifyAdminPassword(password)) {
    await recordLoginFailure(storeId, ipHash).catch(() => {});
    return json(401, { success: false, error: { code: "INVALID_PASSWORD", message: "الباسورد غلط." } });
  }

  await clearLoginFailures(storeId, ipHash).catch(() => {});
  console.warn("[auth] legacy login used: Blue Mood shared admin password (switch to e-mail login when ready)");
  const jar = await cookies();
  jar.set(USER_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
  jar.set(STORE_SESSION_COOKIE, "", sessionCookieOptions(0));
  jar.set(ADMIN_COOKIE, createAdminSessionToken(), adminCookieOptions);
  return json(200, { success: true });
}
