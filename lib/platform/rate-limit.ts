// Login throttling for e-mail logins: 5 wrong attempts per e-mail + IP in 15 minutes, then locked until the
// window passes. @upstash/ratelimit on the same Upstash Redis (REST; free). Only failures are counted.
// The e-mail and IP never appear in a key: the identifier is a hash.
import { createHash } from "node:crypto";

import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import { platformKey } from "../store-keys.ts";

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW = "15 m";

let limiter: Ratelimit | null = null;
function loginLimiter() {
  if (limiter) return limiter;
  const url = process.env.KV_REST_API_URL?.trim();
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) throw new Error("RATE_LIMIT_NOT_CONFIGURED");
  limiter = new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.fixedWindow(LOGIN_MAX_FAILURES, LOGIN_WINDOW),
    prefix: platformKey("rl:login"),
    analytics: false,
  });
  return limiter;
}

const identifier = (email: string, ipHash: string) => createHash("sha256").update(`${email.toLowerCase()}|${ipHash}`).digest("base64url");

/** Seconds until the lock ends, or 0 when attempts are allowed. */
export async function loginLockedFor(email: string, ipHash: string): Promise<number> {
  const { remaining, reset } = await loginLimiter().getRemaining(identifier(email, ipHash));
  return remaining <= 0 ? Math.max(1, Math.ceil((reset - Date.now()) / 1000)) : 0;
}

export async function recordLoginFailure(email: string, ipHash: string) {
  await loginLimiter().limit(identifier(email, ipHash));
}

export async function clearLoginFailures(email: string, ipHash: string) {
  await loginLimiter().resetUsedTokens(identifier(email, ipHash));
}
