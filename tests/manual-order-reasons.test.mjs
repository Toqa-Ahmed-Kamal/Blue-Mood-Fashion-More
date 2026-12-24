import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { DEFAULT_CANCEL_REASONS, cancelReasonLabel, parseCancelReason } from "../lib/analytics-report.ts";
import { applyCancelReasonChange, parseCancelReasonChange, readCancelReasons } from "../lib/cancel-reasons.ts";
import { MANUAL_CHANNELS, MANUAL_SOURCE, manualOrderNote, readManualOrder } from "../lib/manual-order.ts";
import { sourceTypeOf, isTrafficSource } from "../lib/traffic-source.ts";

const apply = (list, change, id = "r-new") => {
  const result = applyCancelReasonChange(list, change, id);
  if ("error" in result) throw new Error(result.error);
  return result.reasons;
};

test("cancel reasons: the default list until the admin changes it; malformed entries dropped", () => {
  assert.deepEqual(readCancelReasons(null).map((item) => item.id), DEFAULT_CANCEL_REASONS.map((item) => item.id));
  assert.deepEqual(readCancelReasons("not json").length, DEFAULT_CANCEL_REASONS.length);
  assert.deepEqual(readCancelReasons(JSON.stringify([{ id: "a", label: " x  y " }, { id: "a", label: "twin" }, { id: "BAD ID", label: "z" }, { id: "b", label: "" }, { id: "c", label: "c", removed: true }])), [{ id: "a", label: "x y" }, { id: "c", label: "c", removed: true }]);
});

test("cancel reasons: add, rename, remove (kept for old orders) and bring back", () => {
  let list = readCancelReasons(null);
  list = apply(list, { action: "add", label: "لقت أرخص" });
  assert.equal(list.at(-1).id, "r-new");
  assert.equal(parseCancelReason("r-new", list), "r-new", "a new reason can be chosen");
  assert.equal(parseCancelReason("r-new"), undefined, "not on the default list");
  assert.match(applyCancelReasonChange(list, { action: "add", label: "لقت أرخص" }, "r-2").error, /موجود/);
  assert.match(applyCancelReasonChange(list, { action: "add", label: "" }, "r-2").error, /اكتبي/);
  list = apply(list, { action: "rename", id: "duplicate", label: "أوردر مكرر" });
  assert.equal(cancelReasonLabel(list, "duplicate"), "أوردر مكرر");
  list = apply(list, { action: "remove", id: "low-profit" });
  assert.equal(parseCancelReason("low-profit", list), undefined, "a removed reason is not offered any more");
  assert.equal(cancelReasonLabel(list, "low-profit"), "مكسبه أقل من 50 ج", "still named on its orders");
  list = apply(list, { action: "restore", id: "low-profit" });
  assert.equal(parseCancelReason("low-profit", list), "low-profit");
  // Adding the name of a removed reason brings that one back (no twin).
  list = apply(list, { action: "remove", id: "r-new" });
  list = apply(list, { action: "add", label: "لقت أرخص" }, "r-other");
  assert.equal(list.filter((item) => item.label === "لقت أرخص").length, 1);
  assert.equal(parseCancelReason("r-new", list), "r-new");
  assert.match(applyCancelReasonChange([{ id: "a", label: "a" }], { action: "remove", id: "a" }, "x").error, /سبب واحد/);
  assert.match(applyCancelReasonChange(list, { action: "rename", id: "nope", label: "x" }, "x").error, /مش موجود/);
  assert.deepEqual(parseCancelReasonChange({ action: "add", label: "  a  b " }), { action: "add", label: "a b" });
  assert.ok("error" in parseCancelReasonChange({ action: "drop" }));
});

test("cancel reasons: both order routes check the reason against the admin's list", () => {
  for (const file of ["../app/api/admin/orders/[orderId]/route.ts", "../app/api/admin/old-orders/[orderId]/route.ts"]) {
    assert.ok(readFileSync(new URL(file, import.meta.url), "utf8").includes("parseCancelReason(body.cancelReason, await loadCancelReasons(storeOf(request)))"), file);
  }
});

test("manual order: the channel is required, it is its own source, and only the dashboard may place one", () => {
  assert.equal(readManualOrder(undefined), null);
  assert.equal(readManualOrder(false), null);
  assert.deepEqual(readManualOrder({ channel: "واتساب" }), { channel: "واتساب" });
  assert.equal(readManualOrder({ channel: "x" }), undefined);
  assert.equal(readManualOrder("yes"), undefined);
  assert.ok(MANUAL_CHANNELS.includes("ماسنجر"));
  assert.equal(manualOrderNote("واتساب", "توقا"), "أوردر يدوي: سجلته توقا من الموقع — العميلة كلمتنا على واتساب.");
  assert.ok(isTrafficSource(MANUAL_SOURCE));
  assert.equal(sourceTypeOf(MANUAL_SOURCE), "Direct");
  const route = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes('await requireDashboardAccess(request, ["orders"])'), "manual orders need the orders section");
  assert.ok(route.includes("attribution: manual ? undefined"), "no attribution of the admin's own visits");
  const checkout = readFileSync(new URL("../components/checkout.tsx", import.meta.url), "utf8");
  assert.ok(checkout.includes("if (!isManual) trackLead("), "no Meta Lead for a manual order");
});

test("a saved order sends Purchase to Meta too, once per order, without its value", () => {
  const pixel = readFileSync(new URL("../lib/meta-pixel.ts", import.meta.url), "utf8");
  assert.match(pixel, /once\(`purchase:\$\{order\.orderId\}`, \(\) => track\("Purchase", params, order\.orderId\)\)/);
  assert.match(pixel, /once\(`lead:\$\{order\.orderId\}`, \(\) => track\("Lead", params, order\.orderId\)\)/);
  const lead = pixel.slice(pixel.indexOf("export function trackLead"));
  assert.doesNotMatch(lead.slice(0, lead.indexOf("\n}\n")), /value/, "the owner doesn't want the order value in the ads account");
});

test("no price or value goes to Meta from Blue Mood's store events", () => {
  const pixel = readFileSync(new URL("../lib/meta-pixel.ts", import.meta.url), "utf8");
  assert.doesNotMatch(pixel, /\bvalue:|item_price/, "the owner doesn't want prices in the ads account");
});
