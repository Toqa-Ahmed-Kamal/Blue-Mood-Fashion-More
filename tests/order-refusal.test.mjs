import test from "node:test";
import assert from "node:assert/strict";
import { canRefuse, isPieceReason, keepRefusal, refusalStatus, sanitizeRefusal } from "../lib/order-refusal.ts";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const products = [
  { modelId: "bm-winter-pajama-001", quantity: 1 },
  { modelId: "bm-winter-pajama-002", quantity: 2 },
];

test("a reason about the whole order: no pieces, the whole order comes back", () => {
  for (const reason of ["whole-order", "changed-mind"]) {
    const { refusal } = sanitizeRefusal({ reason, pieces: [{ modelId: "bm-winter-pajama-001", quantity: 1 }], whole: false }, products, NOW);
    assert.deepEqual(refusal, { reason, pieces: [], whole: true, at: NOW.toISOString() });
    assert.equal(refusalStatus(refusal), "returned");
  }
  assert.ok("error" in sanitizeRefusal({ reason: "nope" }, products, NOW));
  assert.ok("error" in sanitizeRefusal(null, products, NOW));
});

test("a piece reason: the piece is chosen, and she sent back the whole order or only it", () => {
  assert.equal(isPieceReason("small-size"), true);
  assert.equal(isPieceReason("disliked-piece"), true);
  assert.ok("error" in sanitizeRefusal({ reason: "small-size", pieces: [], whole: true }, products, NOW), "a piece is needed");
  assert.ok("error" in sanitizeRefusal({ reason: "small-size", pieces: [{ modelId: "other", quantity: 1 }], whole: true }, products, NOW), "not in the order");
  assert.ok("error" in sanitizeRefusal({ reason: "small-size", pieces: [{ modelId: "bm-winter-pajama-002", quantity: 3 }], whole: true }, products, NOW), "more than ordered");
  assert.ok("error" in sanitizeRefusal({ reason: "small-size", pieces: [{ modelId: "bm-winter-pajama-002", quantity: 0 }], whole: true }, products, NOW));
  assert.ok("error" in sanitizeRefusal({ reason: "small-size", pieces: [{ modelId: "bm-winter-pajama-002", quantity: 1 }] }, products, NOW), "whole or only the piece must be said");

  const only = sanitizeRefusal({ reason: "small-size", pieces: [{ modelId: "bm-winter-pajama-002", quantity: 1 }], whole: false }, products, NOW).refusal;
  assert.deepEqual(only.pieces, [{ modelId: "bm-winter-pajama-002", quantity: 1 }]);
  assert.equal(only.whole, false);
  assert.equal(refusalStatus(only), "delivered");

  const all = sanitizeRefusal({ reason: "disliked-piece", pieces: [{ modelId: "bm-winter-pajama-001", quantity: 1 }], whole: true }, products, NOW).refusal;
  assert.equal(all.whole, true);
  assert.equal(refusalStatus(all), "returned");
  // Every piece "only" = the whole order.
  const every = sanitizeRefusal({ reason: "disliked-piece", pieces: [{ modelId: "bm-winter-pajama-001", quantity: 1 }, { modelId: "bm-winter-pajama-002", quantity: 2 }], whole: false }, products, NOW).refusal;
  assert.equal(every.whole, true);
});

test("recorded on an order that went out; kept only while it stays in the status it set", () => {
  assert.equal(canRefuse("confirmed"), true);
  assert.equal(canRefuse("delivered"), true);
  assert.equal(canRefuse("returned"), true);
  assert.equal(canRefuse("submitted"), false);
  assert.equal(canRefuse("cancelled"), false);
  const whole = { reason: "changed-mind", pieces: [], whole: true, at: "" };
  const partial = { reason: "small-size", pieces: [{ modelId: "x", quantity: 1 }], whole: false, at: "" };
  assert.equal(keepRefusal(whole, "returned"), whole);
  assert.equal(keepRefusal(whole, "submitted"), undefined);
  assert.equal(keepRefusal(whole, "confirmed"), undefined);
  assert.equal(keepRefusal(partial, "delivered"), partial);
  assert.equal(keepRefusal(partial, "returned"), undefined);
  assert.equal(keepRefusal(undefined, "returned"), undefined);
});
