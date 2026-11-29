// Errors the platform repositories raise. Each carries a stable code; the UI maps codes to text (messages/ar.ts).

export const PLATFORM_ERROR_CODES = [
  "INVALID_INPUT",
  "SLUG_TAKEN",
  "HOST_TAKEN",
  "EMAIL_TAKEN",
  "NOT_FOUND",
  "STORE_NOT_FOUND",
  "USER_NOT_FOUND",
  "PLAN_NOT_FOUND",
  "LAST_OWNER",
  "LAST_PLATFORM_ADMIN",
  "STAFF_LIMIT",
  "TOKEN_INVALID",
  "DATABASE_UNAVAILABLE",
] as const;
export type PlatformErrorCode = (typeof PLATFORM_ERROR_CODES)[number];

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  /** For INVALID_INPUT: the first validation code (e.g. SLUG_RESERVED). */
  readonly detail: string | null;
  constructor(code: PlatformErrorCode, detail: string | null = null) {
    super(detail ? `${code}:${detail}` : code);
    this.name = "PlatformError";
    this.code = code;
    this.detail = detail;
  }
}

/** Postgres unique-violation (23505) → which value was taken, from the constraint name. Null for anything else. */
export function uniqueViolation(error: unknown): PlatformErrorCode | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const value = current as { code?: unknown; constraint?: unknown; constraint_name?: unknown; message?: unknown; cause?: unknown };
    if (value.code === "23505") {
      const name = String(value.constraint ?? value.constraint_name ?? value.message ?? "");
      if (name.includes("stores_slug")) return "SLUG_TAKEN";
      if (name.includes("store_hosts")) return "HOST_TAKEN";
      if (name.includes("users_email")) return "EMAIL_TAKEN";
      return "INVALID_INPUT";
    }
    current = value.cause;
  }
  return null;
}
