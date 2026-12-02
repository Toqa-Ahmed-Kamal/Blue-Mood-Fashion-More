// Platform writes as the APIs use them: the repository call, then the cache entries it made stale, then any
// sessions that must end. APIs call these, never the repositories' write methods directly.
import { getRepos } from "../repos/index.ts";
import type { Actor, MemberRole, Repos, UserStatus } from "../repos/types.ts";
import type { CreateStoreInput, CreateUserInput, UpdateStoreInput } from "./validation.ts";
import { passwordSchema } from "./validation.ts";
import { PlatformError } from "./errors.ts";
import { hashPlatformPassword } from "./passwords.ts";
import { revokeUserSessions } from "./sessions.ts";
import { invalidate } from "./store-directory.ts";

let reposProvider: () => Repos = () => getRepos();
/** Tests only. */
export function useServiceRepos(repos: Repos | null) {
  reposProvider = repos ? () => repos : () => getRepos();
}

/** Reads for the platform screens (same repositories as the writes below). */
export const platformRepos = () => reposProvider();

export async function createStore(input: CreateStoreInput, actor: Actor) {
  const result = await reposProvider().stores.create(input, actor);
  // A host that was looked up before it existed is cached as "unknown" for a minute: drop that.
  await invalidate({ storeId: result.store.id, hosts: result.store.hosts, userId: result.ownerUserId });
  return result;
}

export async function updateStore(storeId: string, patch: UpdateStoreInput, actor: Actor) {
  const store = await reposProvider().stores.update(storeId, patch, actor);
  await invalidate({ storeId, hosts: store.hosts });
  return store;
}

export async function addStoreHost(storeId: string, host: string, actor: Actor) {
  const store = await reposProvider().stores.addHost(storeId, host, actor);
  await invalidate({ storeId, hosts: store.hosts });
  return store;
}

export async function removeStoreHost(storeId: string, host: string, actor: Actor) {
  const store = await reposProvider().stores.removeHost(storeId, host, actor);
  await invalidate({ storeId, hosts: [host, ...store.hosts] });
  return store;
}

export async function createUser(input: CreateUserInput, actor: Actor) {
  const result = await reposProvider().users.create(input, actor);
  await invalidate({ userId: result.user.id });
  for (const member of result.user.memberships) await invalidate({ member: { storeId: member.storeId, userId: result.user.id } });
  return result;
}

export async function setMembership(userId: string, storeId: string, role: MemberRole, actor: Actor) {
  const membership = await reposProvider().memberships.set(userId, storeId, role, actor);
  await invalidate({ member: { storeId, userId } });
  return membership;
}

export async function removeMembership(userId: string, storeId: string, actor: Actor) {
  await reposProvider().memberships.remove(userId, storeId, actor);
  await invalidate({ member: { storeId, userId } });
}

/** Disabling a user ends every session they have, at once. */
export async function setUserStatus(userId: string, status: UserStatus, actor: Actor) {
  const user = await reposProvider().users.setStatus(userId, status, actor);
  await invalidate({ userId });
  if (status === "disabled") await revokeUserSessions(userId);
  return user;
}

export async function setPlatformAdmin(userId: string, isPlatformAdmin: boolean, actor: Actor) {
  const user = await reposProvider().users.setPlatformAdmin(userId, isPlatformAdmin, actor);
  await invalidate({ userId });
  if (!isPlatformAdmin) await revokeUserSessions(userId);
  return user;
}

/** Set / reset password link: hashes the new password, burns the link, signs the user out everywhere. */
export async function redeemPasswordLink(rawToken: string, password: string) {
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) throw new PlatformError("INVALID_INPUT", parsed.error.issues[0]?.message ?? null);
  const { userId } = await reposProvider().tokens.redeemPasswordToken(rawToken, await hashPlatformPassword(parsed.data));
  await revokeUserSessions(userId);
  await invalidate({ userId });
  return { userId };
}
