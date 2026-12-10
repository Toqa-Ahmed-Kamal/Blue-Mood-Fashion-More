import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { journeySummary, sanitizeLinkCode, trackedLinkCode, trackedLinkUrl } from "../lib/tracked-links.ts";

test("link codes: English letters, digits and dashes", () => {
  assert.equal(sanitizeLinkCode(" Mona Ahmed "), "mona-ahmed");
  assert.equal(sanitizeLinkCode("link_1"), "link-1");
  assert.equal(sanitizeLinkCode("منى"), null);
  assert.equal(sanitizeLinkCode(""), null);
  assert.equal(sanitizeLinkCode(5), null);
  assert.equal(sanitizeLinkCode("a".repeat(60)).length, 40);
});

test("the link and the visit it brings", () => {
  const url = trackedLinkUrl("https://shop.example/", "mona");
  assert.equal(url, "https://shop.example/?utm_source=link&utm_medium=tracked&utm_campaign=mona");
  const params = new URL(url).searchParams;
  assert.equal(trackedLinkCode({ utmMedium: params.get("utm_medium"), utmCampaign: params.get("utm_campaign") }), "mona");
  assert.equal(trackedLinkCode({ utmMedium: "Tracked", utmCampaign: "Mona" }), "mona");
  assert.equal(trackedLinkCode({ utmMedium: "cpc", utmCampaign: "mona" }), null, "an ad campaign is not a tracking link");
  assert.equal(trackedLinkCode({ utmMedium: "tracked", utmCampaign: "bad code!" }), null);
});

test("journey summary: products once each, checkout, orders", () => {
  const at = "2026-12-10T10:00:00.000Z";
  const sum = journeySummary([
    { e: "visit", at, s: "Referral", c: "mona" },
    { e: "page", at, l: "/" },
    { e: "view", at, p: "a" }, { e: "view", at, p: "b" }, { e: "view", at, p: "a" },
    { e: "add", at, p: "a", q: 1 }, { e: "add", at, p: "a", q: 1 },
    { e: "checkout", at },
    { e: "order", at, o: "BM-1", v: 300 },
  ]);
  assert.deepEqual(sum, { pages: 1, viewed: ["a", "b"], added: ["a"], checkout: true, orders: ["BM-1"] });
});

test("a visit by a tracking link joins the link's list (same pipeline as the visit)", () => {
  const source = readFileSync(new URL("../lib/analytics-store.ts", import.meta.url), "utf8");
  assert.match(source, /trackedLinkCode\(input\.touch\)/);
  assert.match(source, /\["ZADD", linkKey, now\.getTime\(\), input\.visitorId\]/);
  const route = readFileSync(new URL("../app/api/admin/tracked-links/route.ts", import.meta.url), "utf8");
  assert.equal((route.match(/dashboardDenied\(request, \["marketing"\]\)/g) ?? []).length, 3, "every method checks the marketing permission");
});
