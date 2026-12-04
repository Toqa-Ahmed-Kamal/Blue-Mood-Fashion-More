import { NextResponse, type NextRequest } from "next/server";

import { storeTexts } from "@/messages/ar";
import { ADMIN_COOKIE, isValidAdminSessionToken } from "@/lib/admin-auth";
import { USER_COOKIE, userIdFromToken } from "@/lib/admin-users";
import { normalizeHost, platformHosts } from "@/lib/platform/config";
import { INTERNAL_PREFIX } from "@/lib/platform/routes";
import { STORE_SESSION_COOKIE } from "@/lib/platform/sessions";
import { getStoreState, isStoreOpen, resolveHost } from "@/lib/platform/store-directory";
import { INTERNAL_HEADERS, STORE_HEADER, signStoreHeader } from "@/lib/platform/store-header";
import { isBm, type StoreId } from "@/lib/store-keys";
import { isWellFormedTeamToken, TEAM_COOKIE } from "@/lib/team-auth";

const BM_PUBLIC_PATHS = new Set(["/admin/login", "/api/admin/login", "/team/login", "/api/team/login", "/api/team/logout"]);
/** Blue Mood's own icons: never served on another store's host. */
const BM_ICONS = new Set(["/favicon.ico", "/icon.png", "/apple-icon.png"]);
const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Plain 404 for unknown hosts and blocked paths (no store name, no platform name, browser default styles). */
function notFound() {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${storeTexts.notFoundTitle}</title></head><body><main style="max-width:32rem;margin:15vh auto;padding:0 1rem;font-family:system-ui,sans-serif;text-align:center"><h1>${storeTexts.notFoundTitle}</h1><p>${storeTexts.notFoundBody}</p></main></body></html>`;
  return new NextResponse(html, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

function privateHeaders(response: NextResponse) {
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * Every request (except build assets) passes here:
 * 1. Any store header sent by the client is deleted.
 * 2. The host is turned into a store (lib/platform/store-directory.ts). Unknown host → 404.
 * 3. The store is passed on in a header signed for this host, which pages and APIs verify themselves.
 * 4. Blue Mood keeps its own pages and its old first-layer login check, exactly as before.
 *    Any other store is rewritten to its neutral pages (under preparation / login / inactive subscription).
 * Pages and APIs still check access themselves: this is only the first layer.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const host = normalizeHost(request.headers.get("host"));
  const headers = new Headers(request.headers);
  for (const name of INTERNAL_HEADERS) headers.delete(name);

  // The neutral store pages are reachable only through the rewrite below, never by their own path.
  if (isUnder(pathname, INTERNAL_PREFIX)) return notFound();

  const config = platformHosts();
  if (isUnder(pathname, "/platform") || isUnder(pathname, "/api/platform")) {
    if (!config.platformHosts.has(host)) return notFound();
    return privateHeaders(NextResponse.next({ request: { headers } }));
  }

  let storeId: StoreId;
  try {
    const resolution = await resolveHost(host, request.nextUrl.searchParams);
    if (resolution.kind === "unknown") return notFound();
    storeId = resolution.storeId;
  } catch (error) {
    console.error("[proxy] store lookup failed", { host, reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return new NextResponse(storeTexts.serviceUnavailable, { status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }
  const signed = signStoreHeader(storeId, host);
  if (!signed) {
    console.error("[proxy] ADMIN_SESSION_SECRET (or PLATFORM_HEADER_SECRET) is missing: no store can be served");
    return new NextResponse(storeTexts.serviceUnavailable, { status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }
  headers.set(STORE_HEADER, signed);

  return isBm(storeId) ? blueMood(request, headers) : otherStore(request, headers, storeId);
}

/** Blue Mood: its pages as they are; the admin / team areas keep their first-layer login check. */
function blueMood(request: NextRequest, headers: Headers) {
  const { pathname } = request.nextUrl;
  if (pathname === "/admin/set-password") return rewrite(request, headers, `${INTERNAL_PREFIX}/admin/set-password`);
  // E-mail login for Blue Mood's new accounts, next to its old login page (which stays exactly as it is).
  if (pathname === "/admin/email-login") return rewrite(request, headers, `${INTERNAL_PREFIX}/admin/login`);
  const isTeamArea = isUnder(pathname, "/team") || isUnder(pathname, "/api/team");
  const isAdminArea = isUnder(pathname, "/admin") || isUnder(pathname, "/api/admin");
  if (!isTeamArea && !isAdminArea) return NextResponse.next({ request: { headers } });

  const isPublic = BM_PUBLIC_PATHS.has(pathname);
  const isAdmin = isValidAdminSessionToken(request.cookies.get(ADMIN_COOKIE)?.value);
  const isUser = !isTeamArea && userIdFromToken(request.cookies.get(USER_COOKIE)?.value) !== null;
  const hasSession = !isTeamArea && SESSION_TOKEN.test(request.cookies.get(STORE_SESSION_COOKIE)?.value ?? "");
  const isSignedIn = isAdmin || isUser || hasSession || (isTeamArea && isWellFormedTeamToken(request.cookies.get(TEAM_COOKIE)?.value));

  let response: NextResponse;
  if (isPublic || isSignedIn) {
    response = NextResponse.next({ request: { headers } });
  } else if (pathname.startsWith("/api/")) {
    response = NextResponse.json({ success: false, error: { code: "UNAUTHORIZED" } }, { status: 401 });
  } else {
    response = NextResponse.redirect(new URL(isTeamArea ? "/team/login" : "/admin/login", request.url));
  }
  return privateHeaders(response);
}

function rewrite(request: NextRequest, headers: Headers, path: string) {
  const url = request.nextUrl.clone();
  url.pathname = path;
  return privateHeaders(NextResponse.rewrite(url, { request: { headers } }));
}

/** Any other store: neutral pages only. Nothing of Blue Mood (pages, icons, team area) is served here. */
async function otherStore(request: NextRequest, headers: Headers, storeId: StoreId) {
  const { pathname } = request.nextUrl;
  if (BM_ICONS.has(pathname) || isUnder(pathname, "/team") || isUnder(pathname, "/api/team")) return notFound();

  let state;
  try {
    state = await getStoreState(storeId);
  } catch {
    return new NextResponse(storeTexts.serviceUnavailable, { status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (!state) return notFound();
  // APIs check the store, its status and the caller themselves (lib/admin-users.ts storeGate / requireAccess).
  if (pathname.startsWith("/api/")) return privateHeaders(NextResponse.next({ request: { headers } }));

  const open = isStoreOpen(state);
  if (isUnder(pathname, "/admin")) {
    if (pathname === "/admin/set-password") return rewrite(request, headers, `${INTERNAL_PREFIX}/admin/set-password`);
    if (!open) return rewrite(request, headers, `${INTERNAL_PREFIX}/admin/inactive`);
    if (pathname === "/admin/login") return rewrite(request, headers, `${INTERNAL_PREFIX}/admin/login`);
    if (pathname === "/admin") return rewrite(request, headers, `${INTERNAL_PREFIX}/admin`);
    return notFound();
  }
  if (!open) return rewrite(request, headers, `${INTERNAL_PREFIX}/unavailable`);
  // The store's own shop (app/(neutral)/store-host/shop): home, one page per product, checkout. Anything else: 404.
  if (pathname === "/") return publicRewrite(request, headers, `${INTERNAL_PREFIX}/shop`);
  const product = /^\/p\/(p-[a-z\d]{8,32})$/.exec(pathname);
  if (product) return publicRewrite(request, headers, `${INTERNAL_PREFIX}/shop/p/${product[1]}`);
  if (pathname === "/checkout") return rewrite(request, headers, `${INTERNAL_PREFIX}/shop/checkout`);
  return notFound();
}

/** A store's public shop page: may be indexed by search engines (still never cached across stores). */
function publicRewrite(request: NextRequest, headers: Headers, path: string) {
  const url = request.nextUrl.clone();
  url.pathname = path;
  const response = NextResponse.rewrite(url, { request: { headers } });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    // Everything except build assets and public files (images, fonts…). Blue Mood's public files are its own
    // public assets; no store page links to them. Its icons are listed separately so other hosts get 404.
    "/((?!_next/static|_next/image|images/|.*\\.(?:png|jpe?g|webp|gif|svg|ico|css|js|mjs|woff2?|ttf|txt|xml|json|map|webmanifest)$).*)",
    "/favicon.ico",
    "/icon.png",
    "/apple-icon.png",
  ],
};
