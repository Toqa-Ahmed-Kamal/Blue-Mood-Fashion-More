// Input rules for the platform (Zod). Every repository write goes through these, so the database only ever
// sees normalised values: lower-case e-mail / slug / host, trimmed names. Messages are codes, never UI text
// (the UI maps them through messages/ar.ts).
import { z } from "zod";

import { MEMBER_ROLES, STORE_STATUSES, USER_STATUSES } from "../db/schema.ts";

/** Sub-domains and paths the platform itself uses: never a store's slug. */
export const RESERVED_SLUGS = ["www", "admin", "api", "platform", "app"] as const;

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "SLUG_TOO_SHORT")
  .max(40, "SLUG_TOO_LONG")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "SLUG_FORMAT")
  .refine((slug) => !(RESERVED_SLUGS as readonly string[]).includes(slug), "SLUG_RESERVED");

/** A bare host name: letters, digits, dots and dashes, no scheme, no port, no path (e.g. shop-name.vercel.app). */
export const hostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253, "HOST_FORMAT")
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "HOST_FORMAT");

export const emailSchema = z.string().trim().toLowerCase().max(254, "EMAIL_FORMAT").pipe(z.email("EMAIL_FORMAT"));
export const personNameSchema = z.string().trim().min(2, "NAME_TOO_SHORT").max(80, "NAME_TOO_LONG");
export const storeNameSchema = z.string().trim().min(2, "NAME_TOO_SHORT").max(80, "NAME_TOO_LONG");
export const roleSchema = z.enum(MEMBER_ROLES);
export const storeStatusSchema = z.enum(STORE_STATUSES);
export const userStatusSchema = z.enum(USER_STATUSES);
export const planIdSchema = z.string().trim().regex(/^[a-z0-9_-]{2,32}$/, "PLAN_FORMAT");
/** #rrggbb; stored lower-case. */
export const accentColorSchema = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, "COLOR_FORMAT");
export const passwordSchema = z.string().min(10, "PASSWORD_TOO_SHORT").max(128, "PASSWORD_TOO_LONG");

export const createStoreSchema = z
  .object({
    name: storeNameSchema,
    slug: slugSchema,
    host: hostSchema.nullable().default(null),
    planId: planIdSchema,
    /** Trial length in days, or null to activate straight away. */
    trialDays: z.number().int().min(1).max(365).nullable(),
    /** Paid-until date when activated directly (manual renewal); ignored for a trial. */
    currentPeriodEnd: z.date().nullable().default(null),
    currency: z.string().trim().regex(/^[A-Z]{3}$/, "CURRENCY_FORMAT").default("EGP"),
    locale: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/, "LOCALE_FORMAT").default("ar-EG"),
    accentColor: accentColorSchema.nullable().default(null),
    owner: z.union([
      z.object({ userId: z.uuid("USER_ID_FORMAT") }),
      z.object({ name: personNameSchema, email: emailSchema }),
    ]),
  })
  .strict();
export type CreateStoreInput = z.input<typeof createStoreSchema>;

export const updateStoreSchema = z
  .object({
    name: storeNameSchema.optional(),
    planId: planIdSchema.optional(),
    status: storeStatusSchema.optional(),
    trialEndsAt: z.date().nullable().optional(),
    currentPeriodEnd: z.date().nullable().optional(),
    accentColor: accentColorSchema.nullable().optional(),
  })
  .strict();
export type UpdateStoreInput = z.input<typeof updateStoreSchema>;

export const createUserSchema = z
  .object({
    name: personNameSchema,
    email: emailSchema,
    isPlatformAdmin: z.boolean().default(false),
    memberships: z.array(z.object({ storeId: z.string().regex(/^[a-z0-9]{2,32}$/, "STORE_ID_FORMAT"), role: roleSchema })).max(50).default([]),
  })
  .strict();
export type CreateUserInput = z.input<typeof createUserSchema>;

export const storeListFilterSchema = z
  .object({
    search: z.string().trim().max(80).optional(),
    status: storeStatusSchema.optional(),
    planId: planIdSchema.optional(),
    limit: z.number().int().min(1).max(100).default(25),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type StoreListFilter = z.input<typeof storeListFilterSchema>;

export const userListFilterSchema = z
  .object({
    search: z.string().trim().max(80).optional(),
    storeId: z.string().regex(/^[a-z0-9]{2,32}$/).optional(),
    role: roleSchema.optional(),
    status: userStatusSchema.optional(),
    limit: z.number().int().min(1).max(100).default(25),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type UserListFilter = z.input<typeof userListFilterSchema>;

/** First error code of a failed parse (the UI turns it into text). */
export function firstIssueCode(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue && /^[A-Z_]+$/.test(issue.message) ? issue.message : "INVALID_INPUT";
}
