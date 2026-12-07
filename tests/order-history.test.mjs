// Order edit history (before / after) and the customer invoice: rules, storage of another store's orders, PDF bytes.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

// In-memory Upstash pipeline (strings and sorted sets; stock scripts always succeed).
const strings = new Map();
process.env.KV_REST_API_URL = "https://memory.redis.test";
process.env.KV_REST_API_TOKEN = "w";
process.env.KV_REST_API_READ_ONLY_TOKEN = "r";
process.env.ORDER_DATA_KEY = randomBytes(32).toString("base64url");
globalThis.fetch = async (url, init) => {
  const results = JSON.parse(init.body).map(([name, key, ...args]) => {
    switch (name) {
      case "GET": return { result: strings.get(key) ?? null };
      case "SET": return { result: (strings.set(key, args[0]), "OK") };
      case "ZADD": case "ZREM": case "EVAL": return { result: name === "EVAL" ? "" : 1 };
      default: throw new Error(`unsupported ${name}`);
    }
  });
  return new Response(JSON.stringify(results), { status: 200 });
};

const { diffOrder, withEdit, parseEdits, itemsDiff, itemsText, MAX_EDITS } = await import("../lib/order-history.ts");
const { jpegToPdf } = await import("../lib/invoice-pdf.ts");
const { bmInvoice, shopInvoice } = await import("../lib/order-invoice-data.ts");
const { oldOrderSnapshot } = await import("../lib/order-edit.ts");
const { updateOrder, getOrder } = await import("../lib/shop-orders-store.ts");
const { sealRecord } = await import("../lib/order-vault.ts");
const { key: storeKey } = await import("../lib/store-keys.ts");

const NOW = new Date("2026-12-07T10:00:00.000Z");
const snap = (extra = {}) => ({
  customerName: "سارة",
  phone: "01012345678",
  alternatePhone: "",
  governorate: "القاهرة",
  area: "مدينة نصر",
  address: "شارع ١",
  notes: "",
  offer: "",
  items: [{ name: "عباية", detail: "M", quantity: 1, unitPrice: 500 }],
  shipping: 80,
  total: 580,
  ...extra,
});

test("diff: only the fields that changed, in a fixed order, as text before / after", () => {
  const before = snap();
  const after = snap({ address: "شارع ٢", items: [{ name: "عباية", detail: "M", quantity: 2, unitPrice: 500 }, { name: "روب", detail: "", quantity: 1, unitPrice: null }], total: 1080 });
  const changes = diffOrder(before, after);
  assert.deepEqual(changes.map((change) => change.field), ["address", "items", "total"]);
  assert.deepEqual(changes[0], { field: "address", before: "شارع ١", after: "شارع ٢" });
  assert.equal(changes[1].before, "عباية (M) · الكمية 1 · السعر 500");
  assert.equal(changes[1].after, "عباية (M) · الكمية 2 · السعر 500\nروب · الكمية 1 · ضمن العرض");
  assert.deepEqual(changes[2], { field: "total", before: "580", after: "1080" });
  assert.deepEqual(diffOrder(before, snap({ address: "  شارع ١ " })), [], "spaces around are not a change");
  assert.deepEqual(diffOrder(snap({ shipping: null }), snap({ shipping: 0 })).map((change) => [change.before, change.after]), [["", "0"]], "unknown → free is a change");
});

test("history: one entry per save that changes something, who and when, the oldest dropped past the limit", () => {
  let history = withEdit(undefined, snap(), snap({ phone: "01111111111" }), " أحمد ", NOW);
  assert.deepEqual(history, [{ at: NOW.toISOString(), by: "أحمد", changes: [{ field: "phone", before: "01012345678", after: "01111111111" }] }]);
  assert.equal(withEdit(history, snap(), snap(), "أحمد", NOW).length, 1, "no change: nothing added");
  for (let index = 0; index < MAX_EDITS + 5; index += 1) history = withEdit(history, snap(), snap({ notes: `ملاحظة ${index}` }), "", new Date(NOW.getTime() + index * 1000));
  assert.equal(history.length, MAX_EDITS);
  assert.equal(history.at(-1).changes[0].after, `ملاحظة ${MAX_EDITS + 4}`);
});

test("stored history is checked: malformed entries and unknown fields are dropped", () => {
  const good = { at: NOW.toISOString(), by: "x", changes: [{ field: "address", before: "a", after: "b" }] };
  assert.deepEqual(parseEdits([good, { at: "bad", changes: [] }, { at: NOW.toISOString(), changes: [{ field: "status", before: "a", after: "b" }] }, null, "x"]), [good]);
  assert.deepEqual(parseEdits(undefined), []);
  assert.deepEqual(parseEdits({}), []);
});

test("pieces: what was removed and what was added (a quantity change shows both lines)", () => {
  const before = itemsText([{ name: "عباية", detail: "M", quantity: 1, unitPrice: 500 }, { name: "روب", detail: "", quantity: 1, unitPrice: 300 }]);
  const after = itemsText([{ name: "عباية", detail: "M", quantity: 2, unitPrice: 500 }, { name: "روب", detail: "", quantity: 1, unitPrice: 300 }]);
  assert.deepEqual(itemsDiff(before, after), { removed: ["عباية (M) · الكمية 1 · السعر 500"], added: ["عباية (M) · الكمية 2 · السعر 500"] });
  assert.deepEqual(itemsDiff("", "روب · الكمية 1 · ضمن العرض"), { removed: [], added: ["روب · الكمية 1 · ضمن العرض"] });
});

test("Telegram order: size and color are the piece's detail", () => {
  const value = oldOrderSnapshot({ customerName: "س", phone: "1", alternatePhone: "", governorate: "ج", area: "", address: "", notes: "", offerName: "عرض", products: [{ modelId: "x", name: "بيجامة", size: "L", color: "أحمر", quantity: 1, unitPrice: null }], shippingCost: null, total: null });
  assert.deepEqual(value.items, [{ name: "بيجامة", detail: "L · أحمر", quantity: 1, unitPrice: null }]);
});

test("another store: saving an edit keeps the history sealed with the order; it opens with the order", async () => {
  const storeId = "demo";
  const number = 1001;
  const customer = { name: "منى", phone: "01012345678", governorate: "القاهرة", area: "المعادي", address: "شارع ٩", notes: "" };
  const line = { productId: "p1", size: "M", color: "", quantity: 1, name: "قميص", price: 300, cost: 100, image: null };
  const order = { number, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), status: "new", lines: [line], subtotal: 300, shippingFee: 50, total: 350, governorate: "القاهرة", sealed: sealRecord(storeId, `shop-order:${number}`, customer), stockTaken: true };
  const key = storeKey(storeId, `shop:order:${number}`);
  strings.set(key, JSON.stringify(order));
  const edit = { lines: [{ ...line, quantity: 2 }], customer: { ...customer, address: "شارع ١٠" }, shippingFee: 50, note: "", subtotal: 600, total: 650 };
  const result = await updateOrder(storeId, number, edit, "مدير المتجر");
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.order.edits.length, 1);
  assert.equal(result.order.edits[0].by, "مدير المتجر");
  assert.deepEqual(result.order.edits[0].changes.map((change) => change.field), ["address", "items", "total"]);
  assert.equal("history" in result.order, false, "the sealed copy is not handed out");
  const stored = strings.get(key);
  assert.equal(stored.includes("شارع ٩"), false, "the old address is not stored in the clear");
  assert.equal(typeof JSON.parse(stored).history, "string");
  const again = await getOrder(storeId, number);
  assert.equal(again.edits.length, 1);
  await updateOrder(storeId, number, edit, "مدير المتجر");
  assert.equal((await getOrder(storeId, number)).edits.length, 1, "same again: nothing added");
});

test("invoice of a Blue Mood order: pieces, offer, shipping, deposit and what is left", () => {
  const order = {
    orderId: "BM-ABC", createdAt: NOW.toISOString(), status: "confirmed", customerName: "سارة", phone: "010", governorate: "القاهرة", area: "", address: "شارع", offerName: "عرض ٣ قطع", offerPrice: 900,
    products: [{ modelId: "a", name: "عباية", size: "M", quantity: 3, unitPrice: null }, { modelId: "b", name: "روب", size: "", quantity: 1, unitPrice: 300 }],
    shippingCost: 80, total: 1280, value: 1280, returns: [], deposit: { amount: 200, at: NOW.toISOString() },
  };
  const invoice = bmInvoice(order);
  assert.equal(invoice.storeName, "Blue Mood");
  assert.equal(invoice.offer, "عرض ٣ قطع — 900 ج.م");
  assert.deepEqual(invoice.lines.map((line) => line.total), [null, 300]);
  assert.deepEqual(invoice.rows.map((row) => [row.label, row.amount]), [["المنتجات", 1200], ["الشحن", 80], ["الإجمالي", 1280], ["عربون مدفوع", 200], ["المتبقي", 1080]]);
  assert.equal(invoice.status, "مؤكد");
  const later = bmInvoice({ ...order, shippingCost: null, total: null, value: 1200, deposit: null });
  assert.equal(later.rows.find((row) => row.label === "الشحن").text, "يُحدد لاحقًا");
});

test("invoice of another store's order: lines with options, returns and what is left to collect", () => {
  const order = { number: 1001, createdAt: NOW.toISOString(), status: "delivered", lines: [{ productId: "p1", size: "M", color: "أسود", quantity: 2, name: "قميص", price: 300, cost: null, image: null }], subtotal: 600, shippingFee: null, total: 600, governorate: "الجيزة", returns: [{ productId: "p1", size: "M", color: "أسود", quantity: 1, at: NOW.toISOString() }] };
  const invoice = shopInvoice(order, null, "متجر تجريبي");
  assert.equal(invoice.number, "1001");
  assert.equal(invoice.customer.governorate, "الجيزة");
  assert.deepEqual(invoice.lines, [{ name: "قميص", detail: "M · أسود", quantity: 2, total: 600 }]);
  assert.deepEqual(invoice.rows.map((row) => [row.label, row.amount]), [["المنتجات", 600], ["التوصيل", null], ["الإجمالي", 600], ["قطع مرتجعة", 300], ["المتبقي", 300]]);
});

test("PDF: one page with the picture, a valid cross-reference table", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = jpegToPdf(jpeg, 2000, 3000);
  const text = Buffer.from(pdf).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.match(text, /\/MediaBox \[0 0 595\.28 892\.92\]/);
  assert.match(text, /\/Width 2000 \/Height 3000 .*\/Filter \/DCTDecode \/Length 9/);
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(start).startsWith("xref\n0 6\n"));
  // Every object offset points at "N 0 obj".
  const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((match) => Number(match[1]));
  offsets.forEach((offset, index) => assert.ok(text.slice(offset).startsWith(`${index + 1} 0 obj`), `object ${index + 1}`));
  assert.ok(Buffer.from(pdf).includes(Buffer.from(jpeg)), "the JPEG bytes as they are");
});

test("who edited is taken from the signed-in user on every edit route", () => {
  assert.match(readFileSync(new URL("../app/api/admin/orders/[orderId]/route.ts", import.meta.url), "utf8"), /checked\.edit, access\.name\)/);
  assert.match(readFileSync(new URL("../app/api/admin/old-orders/[orderId]/route.ts", import.meta.url), "utf8"), /withEdit\(current\.edits, oldOrderSnapshot\(current\), oldOrderSnapshot\(next\), by, now\)/);
  assert.match(readFileSync(new URL("../app/api/admin/shop/orders/[orderNumber]/route.ts", import.meta.url), "utf8"), /updateOrder\([^)]*gate\.access\.name\)/);
});
