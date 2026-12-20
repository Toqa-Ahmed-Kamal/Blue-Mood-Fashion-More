// Platform repositories: the only way screens and APIs reach platform data. Implemented on Postgres
// (lib/repos/pg.ts); swapping the storage later means a new implementation of these interfaces, nothing else.
import type { MEMBER_ROLES, PlanLimits, STORE_STATUSES, TOKEN_PURPOSES, USER_STATUSES } from "../db/schema.ts";
import type { CreateStoreInput, CreateUserInput, StoreListFilter, UpdateStoreInput, UserListFilter } from "../platform/validation.ts";

export type StoreStatus = (typeof STORE_STATUSES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type TokenPurpose = (typeof TOKEN_PURPOSES)[number];

/** Who does an action: a platform user, or null for the system (seed, scripts). */
export type Actor = { userId: string | null };

export type Store = {
  id: string;
  name: string;
  slug: string;
  status: StoreStatus;
  planId: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  currency: string;
  locale: string;
  accentColor: string | null;
  createdAt: Date;
  updatedAt: Date;
  hosts: string[];
};

/** A user as the platform shows it. The password hash never leaves the repository except via getAuthByEmail. */
export type PlatformUser = {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  isPlatformAdmin: boolean;
  hasPassword: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
  memberships: { storeId: string; role: MemberRole }[];
};

export type Membership = { userId: string; storeId: string; role: MemberRole; createdAt: Date };
export type Plan = { id: string; name: string; limits: PlanLimits };
export type AuditEntry = {
  id: number;
  actorUserId: string | null;
  action: string;
  storeId: string | null;
  targetUserId: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
};

export type Page<T> = { items: T[]; total: number };

export interface StoresRepo {
  /** One transaction: store + host + owner (new or existing user) + owner membership + audit (+ set-password token for a new owner). */
  create(input: CreateStoreInput, actor: Actor): Promise<{ store: Store; ownerUserId: string; ownerCreated: boolean; passwordToken: string | null }>;
  getById(id: string): Promise<Store | null>;
  getBySlug(slug: string): Promise<Store | null>;
  getByHost(host: string): Promise<Store | null>;
  isSlugAvailable(slug: string): Promise<boolean>;
  list(filter: StoreListFilter): Promise<Page<Store>>;
  update(id: string, patch: UpdateStoreInput, actor: Actor): Promise<Store>;
  addHost(storeId: string, host: string, actor: Actor): Promise<Store>;
  removeHost(storeId: string, host: string, actor: Actor): Promise<Store>;
}

export interface UsersRepo {
  /** One transaction: user + memberships (staff limit checked) + audit + set-password token. */
  create(input: CreateUserInput, actor: Actor): Promise<{ user: PlatformUser; passwordToken: string }>;
  getById(id: string): Promise<PlatformUser | null>;
  getByEmail(email: string): Promise<PlatformUser | null>;
  /** For the login only: the stored hash next to the user. */
  getAuthByEmail(email: string): Promise<{ user: PlatformUser; passwordHash: string | null } | null>;
  list(filter: UserListFilter): Promise<Page<PlatformUser>>;
  rename(id: string, name: string, actor: Actor): Promise<PlatformUser>;
  /** Disabling the last active platform admin is refused (row-locked, race-safe). */
  setStatus(id: string, status: UserStatus, actor: Actor): Promise<PlatformUser>;
  setPlatformAdmin(id: string, isPlatformAdmin: boolean, actor: Actor): Promise<PlatformUser>;
  recordLogin(id: string): Promise<void>;
}

export interface MembershipsRepo {
  listForStore(storeId: string): Promise<(Membership & { name: string; email: string })[]>;
  listForUser(userId: string): Promise<Membership[]>;
  /** Adds the user to the store or changes their role. Demoting the last owner and going over the plan's staff limit are refused. */
  set(userId: string, storeId: string, role: MemberRole, actor: Actor): Promise<Membership>;
  /** Removing the last owner is refused. The store row is locked first, so two removals cannot both pass. */
  remove(userId: string, storeId: string, actor: Actor): Promise<void>;
}

export interface PlansRepo {
  list(): Promise<Plan[]>;
  get(id: string): Promise<Plan | null>;
  /** Inserts the plan, or leaves an existing one untouched (seed). True when it was inserted. */
  ensure(plan: Plan): Promise<boolean>;
  /** Adds the plan or changes its name and limits (audited "plan.save"). */
  save(plan: Plan, actor: Actor): Promise<Plan>;
}

export interface AuditRepo {
  /** For actions that are not a repository write themselves (sign-in as owner ended, …). */
  record(actor: Actor, action: string, storeId: string | null, targetUserId: string | null, details?: Record<string, unknown>): Promise<void>;
  list(filter: { storeId?: string; limit?: number; beforeId?: number }): Promise<AuditEntry[]>;
}

export interface TokensRepo {
  /** A new one-time password link token (raw value returned once; only its hash is stored). Default 48 h. */
  createPasswordToken(userId: string, purpose: TokenPurpose, actor: Actor, ttlMs?: number): Promise<string>;
  /** Sets the password and burns the token in one transaction. Throws TOKEN_INVALID when unknown, used or expired. */
  redeemPasswordToken(rawToken: string, passwordHash: string): Promise<{ userId: string }>;
  /** A one-minute, one-time token for "enter as owner". */
  createImpersonationToken(actorUserId: string, storeId: string, ttlMs?: number): Promise<string>;
  redeemImpersonationToken(rawToken: string): Promise<{ actorUserId: string; storeId: string }>;
}

export type Repos = {
  stores: StoresRepo;
  users: UsersRepo;
  memberships: MembershipsRepo;
  plans: PlansRepo;
  audit: AuditRepo;
  tokens: TokensRepo;
};
