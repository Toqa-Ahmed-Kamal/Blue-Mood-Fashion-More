// Sessions for the platform's e-mail logins (server only). Stored in Redis with a TTL; the browser holds only a
// random token in an HttpOnly, host-only cookie (no Domain attribute), Secure on production, SameSite=Lax.
//
//   platform:session:<sha256(token)>   STR  JSON session                     (TTL = the session's life)
//   platform:user-sessions:<userId>    SET  session hashes of the user       (to sign a user out everywhere)
import { createHash, randomBytes } from "node:crypto";

import { redisPipeline } from "../redis.ts";
import { platformKey, STORE_ID_PATTERN } from "../store-keys.ts";

export const STORE_SESSION_COOKIE = "store_session";
export const PLATFORM_SESSION_COOKIE = "platform_session";
export const STORE_SESSION_SECONDS = 7 * 24 * 60 * 60;
export const IMPERSONATION_SESSION_SECONDS = 60 * 60;
export const PLATFORM_SESSION_SECONDS = 12 * 60 * 60;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type StoreSession = { v: 1; kind: "store"; userId: string; storeId: string; impersonatorUserId: string | null; createdAt: string; expiresAt: string };
export type PlatformSession = { v: 1; kind: "platform"; userId: string; createdAt: string; expiresAt: string };
export type Session = StoreSession | PlatformSession;

const hash = (token: string) => createHash("sha256").update(token).digest("base64url");
const sessionKey = (token: string) => platformKey(`session:${hash(token)}`);
const userSetKey = (userId: string) => platformKey(`user-sessions:${userId}`);

export async function createSession(session: Omit<StoreSession, "v" | "createdAt" | "expiresAt"> | Omit<PlatformSession, "v" | "createdAt" | "expiresAt">, seconds: number) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const value = { v: 1, ...session, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + seconds * 1000).toISOString() } as Session;
  const [stored] = await redisPipeline([
    ["SET", sessionKey(token), JSON.stringify(value), "EX", seconds],
    ["SADD", userSetKey(session.userId), hash(token)],
    ["EXPIRE", userSetKey(session.userId), STORE_SESSION_SECONDS],
  ], "write");
  if (stored !== "OK") throw new Error("SESSION_NOT_STORED");
  return token;
}

export async function readSession(token: string | null | undefined): Promise<Session | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const [raw] = await redisPipeline([["GET", sessionKey(token)]], "read");
  if (typeof raw !== "string") return null;
  try {
    const session = JSON.parse(raw) as Session;
    if (session.v !== 1 || Date.parse(session.expiresAt) <= Date.now()) return null;
    if (session.kind === "store" && !STORE_ID_PATTERN.test(session.storeId)) return null;
    return session;
  } catch {
    return null;
  }
}

export async function deleteSession(token: string | null | undefined) {
  if (!token || !TOKEN_PATTERN.test(token)) return;
  await redisPipeline([["DEL", sessionKey(token)]], "write");
}

/** Signs a user out everywhere (account disabled, password changed). */
export async function revokeUserSessions(userId: string) {
  const [members] = await redisPipeline([["SMEMBERS", userSetKey(userId)]], "write");
  const hashes = Array.isArray(members) ? members.map(String) : [];
  await redisPipeline([["DEL", userSetKey(userId), ...hashes.map((value) => platformKey(`session:${value}`))]], "write");
  return hashes.length;
}

export const sessionCookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
