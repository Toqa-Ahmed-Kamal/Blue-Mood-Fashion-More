import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("only the super admin manages a store's team, and every change is a same-origin write", () => {
  for (const path of ["../app/api/platform/stores/[storeId]/members/route.ts", "../app/api/platform/stores/[storeId]/members/[userId]/route.ts"]) {
    const source = read(path);
    const handlers = source.match(/export async function (GET|POST|PUT|PATCH|DELETE)/g) ?? [];
    const reads = source.match(/requirePlatformAdmin\(request\)/g) ?? [];
    const writes = source.match(/requirePlatformAdmin\(request, true\)/g) ?? [];
    assert.equal(reads.length + writes.length, handlers.length, path);
    assert.equal(reads.length, (source.match(/export async function GET/g) ?? []).length, path);
  }
});

test("the team functions refuse Blue Mood and go through the service (staff limit, last owner, cache)", () => {
  const panel = read("../lib/platform/admin-api.ts");
  for (const name of ["storeTeamFromPanel", "addTeamMemberFromPanel", "changeTeamMemberFromPanel", "removeTeamMemberFromPanel", "memberPasswordLinkFromPanel"]) {
    const body = panel.slice(panel.indexOf(`export function ${name}`));
    assert.match(body.slice(0, 400), /await panelStore\(storeId\)/, name);
  }
  assert.match(panel, /await setMembership\(member\.userId, id, body\.role, actor\)/);
  assert.match(panel, /await removeMembership\(member\.userId, id, actor\)/);
  assert.doesNotMatch(panel, /memberships\.(set|remove)\(/);
});

test("archiving: only the super admin, it suspends the store, and Blue Mood can't be archived", () => {
  const route = readFileSync(new URL("../app/api/platform/stores/[storeId]/archive/route.ts", import.meta.url), "utf8");
  assert.match(route, /requirePlatformAdmin\(request, true\)/);
  const panel = readFileSync(new URL("../lib/platform/admin-api.ts", import.meta.url), "utf8");
  assert.match(panel, /if \(body\.archived\) await updateStore\(id, \{ status: "suspended" \}, actor\)/);
  const archive = readFileSync(new URL("../lib/platform/store-archive.ts", import.meta.url), "utf8");
  assert.match(archive, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  assert.doesNotMatch(archive, /"DEL"/);
});
