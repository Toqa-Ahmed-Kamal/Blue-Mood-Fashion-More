// For the neutral store pages (server components): the store of this request and who is signed in on it.
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { ADMIN_COOKIE } from "../admin-auth.ts";
import { accessFromTokens, USER_COOKIE, type AdminAccess } from "../admin-users.ts";
import { STORE_SESSION_COOKIE } from "./sessions.ts";
import { getStoreState, type StoreState } from "./store-directory.ts";
import { storeIdFromHeaders } from "./store-header.ts";

/** The store of this page; 404 when the host is unknown or the store header is missing / forged. */
export async function currentStore(): Promise<StoreState> {
  const storeId = storeIdFromHeaders(await headers());
  if (!storeId) notFound();
  const state = await getStoreState(storeId).catch(() => null);
  if (!state) notFound();
  return state;
}

export async function currentAccess(store: StoreState): Promise<AdminAccess | null> {
  const jar = await cookies();
  return accessFromTokens(store.id, {
    admin: jar.get(ADMIN_COOKIE)?.value,
    user: jar.get(USER_COOKIE)?.value,
    session: jar.get(STORE_SESSION_COOKIE)?.value,
  }).catch(() => null);
}

/** The store's own colour on its pages (stored as #rrggbb), as a CSS variable. */
export const accentStyle = (store: StoreState) => (store.accentColor ? ({ "--accent": store.accentColor } as React.CSSProperties) : undefined);
