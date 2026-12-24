// Static guards for store isolation (read the source, no server needed).
//
// 1) BM_STORE_ID may appear only in an allowlist: where it is defined, where a host is resolved to it, Blue Mood's own
//    storefront pages (other hosts are rewritten away from them by the proxy), and tests. Anywhere else, code must
//    take the store from the request (signed header) or the session — so this test fails.
// 2) Every API route decides who / which store it serves through one of the known gates.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const posix = (path) => relative(ROOT, path).split(sep).join("/");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name)) out.push(path);
  }
  return out;
}

const SOURCE = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "lib")), ...walk(join(ROOT, "components")), ...walk(join(ROOT, "scripts")), join(ROOT, "proxy.ts"), join(ROOT, "next.config.ts")];

const BM_STORE_ID_ALLOWED = new Map([
  ["lib/store-keys.ts", "definition"],
  ["lib/platform/store-directory.ts", "host → store resolution (BM_HOSTS) and Blue Mood's fixed state"],
  ["app/(bm)/layout.tsx", "Blue Mood root layout (its own Meta Pixel; other hosts use the neutral layout)"],
  ["app/(bm)/page.tsx", "Blue Mood storefront (static; other hosts are rewritten by the proxy)"],
  ["app/(bm)/checkout/page.tsx", "Blue Mood storefront"],
  ["app/(bm)/offer/[offerId]/page.tsx", "Blue Mood storefront"],
  ["app/(bm)/bundle/[bundleId]/page.tsx", "Blue Mood storefront"],
  ["app/(bm)/p/[productId]/page.tsx", "Blue Mood storefront (one product page)"],
]);

test("BM_STORE_ID appears only in the allowlist", () => {
  const offenders = SOURCE.filter((path) => /\bBM_STORE_ID\b/.test(readFileSync(path, "utf8"))).map(posix).filter((path) => !BM_STORE_ID_ALLOWED.has(path));
  assert.deepEqual(offenders, [], `BM_STORE_ID used outside the allowlist: ${offenders.join(", ")}`);
});

test("every allowlisted file still exists (the list cannot silently grow stale)", () => {
  for (const path of BM_STORE_ID_ALLOWED.keys()) assert.ok(statSync(join(ROOT, path)).isFile(), path);
});

const GATES = /\b(requireAccess|accessDenied|bmFeatureDenied|dashboardDenied|requireDashboardAccess|requireTeam|storeGate|storeIdFromRequest|requirePlatformAdmin|isPlatformHost|requireShopAccess)\(/;
/** Routes that only clear this host's own cookies or use a one-time token (checked inside). */
const NO_GATE_NEEDED = new Map([
  ["app/api/admin/logout/route.ts", "clears this host's cookies only"],
  ["app/api/team/logout/route.ts", "clears this host's cookie only"],
  ["app/api/auth/set-password/route.ts", "one-time token is the authorisation (hashed, 48 h, single use)"],
]);

test("every API route goes through a store / access / platform gate", () => {
  const routes = SOURCE.filter((path) => posix(path).startsWith("app/api/") && path.endsWith("route.ts"));
  assert.ok(routes.length > 40, `routes found: ${routes.length}`);
  const ungated = routes.map((path) => [posix(path), readFileSync(path, "utf8")]).filter(([path, text]) => !GATES.test(text) && !NO_GATE_NEEDED.has(path)).map(([path]) => path);
  assert.deepEqual(ungated, [], `API routes without a gate: ${ungated.join(", ")}`);
});

test("the current dashboard APIs (built on Blue Mood's catalog) use the bm-only gate", () => {
  const OPEN = new Set(["app/api/admin/login/route.ts", "app/api/admin/logout/route.ts"]);
  // app/api/admin/shop/: the other stores' own catalog and settings (requireShopAccess, which refuses Blue Mood).
  const isShop = (path) => posix(path).startsWith("app/api/admin/shop/");
  for (const path of SOURCE.filter((path) => isShop(path) && path.endsWith("route.ts"))) {
    assert.match(readFileSync(path, "utf8"), /\brequireShopAccess\(/, posix(path));
  }
  const routes = SOURCE.filter((path) => posix(path).startsWith("app/api/admin/") && path.endsWith("route.ts") && !OPEN.has(posix(path)) && !isShop(path));
  assert.ok(routes.length >= 30, `admin routes found: ${routes.length}`);
  const open = routes.filter((path) => {
    const text = readFileSync(path, "utf8");
    return !/\b(dashboardDenied|requireDashboardAccess|bmFeatureDenied)\(/.test(text) || /\b(accessDenied|requireAccess)\(/.test(text);
  });
  assert.deepEqual(open.map(posix), [], "admin routes not limited to Blue Mood");
});

test("no route reads a store ID from the request body or query (only from the signed header or the session)", () => {
  const routes = SOURCE.filter((path) => posix(path).startsWith("app/api/") && path.endsWith("route.ts"));
  for (const path of routes) {
    const text = readFileSync(path, "utf8");
    assert.ok(!/body\??\.storeId|searchParams\.get\(["']store(Id)?["']\)/.test(text), `${posix(path)} reads a store from the request`);
  }
});
