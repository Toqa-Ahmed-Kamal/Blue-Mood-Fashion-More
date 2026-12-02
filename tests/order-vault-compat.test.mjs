// Customer data Blue Mood sealed BEFORE the multi-store change must still open with the new code.
// tests/fixtures/order-vault.before-multistore.json was produced by the old lib/order-vault.ts (master e1bf43f)
// with a test-only key; nothing in it is real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/order-vault.before-multistore.json", import.meta.url), "utf8"));
process.env.ORDER_DATA_KEY = fixture.orderDataKey;
const vault = await import("../lib/order-vault.ts");
const { BM_STORE_ID, toStoreId } = await import("../lib/store-keys.ts");

test("an order's customer details sealed by the old code open with the new code for bm", () => {
  const { orderId, sealed, plain } = fixture.orderDetails;
  assert.deepEqual(vault.openOrderDetails(BM_STORE_ID, orderId, sealed), plain);
});

test("an old (Telegram) order sealed by the old code opens with the new code for bm", () => {
  const { aad, sealed, plain } = fixture.oldOrder;
  assert.deepEqual(vault.openRecord(BM_STORE_ID, aad, sealed), plain);
});

test("bm's old blobs stay unreadable for any other store, and for another order", () => {
  const other = toStoreId("teststore00001");
  assert.equal(vault.openOrderDetails(other, fixture.orderDetails.orderId, fixture.orderDetails.sealed), null);
  assert.equal(vault.openRecord(other, fixture.oldOrder.aad, fixture.oldOrder.sealed), null);
  assert.equal(vault.openOrderDetails(BM_STORE_ID, "BM-20261101-OTHER", fixture.orderDetails.sealed), null);
});

test("what the new code seals for bm, the old format still describes (v1.iv.tag.data) and round-trips", () => {
  const sealed = vault.sealOrderDetails(BM_STORE_ID, fixture.orderDetails.plain);
  assert.match(sealed, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(vault.openOrderDetails(BM_STORE_ID, fixture.orderDetails.orderId, sealed), fixture.orderDetails.plain);
});
