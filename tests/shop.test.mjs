// The catalog and settings of stores other than Blue Mood (lib/shop.ts): validation and stored-data parsing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  EMPTY_SETTINGS,
  MAX_PRODUCT_IMAGES,
  cleanEgyptPhone,
  cleanLink,
  cleanOptions,
  newShopCategoryId,
  newShopImageId,
  newShopProductId,
  parseCategories,
  parseShopProduct,
  parseShopSettings,
  sanitizeCategories,
  sanitizeShopProduct,
  sanitizeShopSettings,
  shippingFeeFor,
  shopImageType,
  usedImages,
  CATEGORY_ID,
  IMAGE_ID,
  PRODUCT_ID,
} from "../lib/shop.ts";

const categories = [{ id: "c-abc123", name: "فساتين" }];
const img = (n) => `img-aaaaaaa${n}`;

test("new IDs match their patterns (and the public photo route's)", () => {
  assert.match(newShopProductId(), PRODUCT_ID);
  assert.match(newShopCategoryId(), CATEGORY_ID);
  assert.match(newShopImageId(), IMAGE_ID);
  assert.match(newShopImageId(), /^img-[a-z\d]{8,40}$/);
});

test("phone numbers: Egyptian mobiles in any common spelling, empty allowed, others refused", () => {
  assert.equal(cleanEgyptPhone("010 1234 5678"), "01012345678");
  assert.equal(cleanEgyptPhone("+201112345678"), "01112345678");
  assert.equal(cleanEgyptPhone("٠١٢٢٣٤٥٦٧٨٩"), "01223456789");
  assert.equal(cleanEgyptPhone(""), "");
  assert.equal(cleanEgyptPhone("0123"), null);
  assert.equal(cleanEgyptPhone("01312345678"), null);
});

test("links: https added, non-web refused", () => {
  assert.equal(cleanLink("instagram.com/shop"), "https://instagram.com/shop");
  assert.equal(cleanLink("http://facebook.com/x"), "https://facebook.com/x");
  assert.equal(cleanLink(""), "");
  assert.equal(cleanLink("javascript:alert(1)"), null);
  assert.equal(cleanLink("not a link"), null);
});

test("sizes / colours: split on commas (Arabic too), trimmed, no duplicates", () => {
  assert.deepEqual(cleanOptions("S, M ,m، L\nXL"), ["S", "M", "L", "XL"]);
  assert.deepEqual(cleanOptions(["أسود", " ", "أسود"]), ["أسود"]);
  assert.equal(cleanOptions(Array.from({ length: 40 }, (_, i) => `S${i}`)).length, 20);
});

test("settings: valid form is cleaned; fees per governorate only for known ones", () => {
  const result = sanitizeShopSettings({
    tagline: "  أجمل   الملابس ",
    whatsapp: "01012345678",
    instagram: "instagram.com/x",
    defaultShippingFee: "60",
    freeShippingFrom: "",
    shippingFees: { "القاهرة": "50", "الجيزة": "", "مكان": "10" },
    logoImageId: img(1),
  });
  assert.ok("settings" in result, JSON.stringify(result));
  assert.equal(result.settings.tagline, "أجمل الملابس");
  assert.equal(result.settings.defaultShippingFee, 60);
  assert.equal(result.settings.freeShippingFrom, null);
  assert.deepEqual(result.settings.shippingFees, { "القاهرة": 50 });
  assert.equal(result.settings.instagram, "https://instagram.com/x");
});

test("settings: bad phone, link, fee or logo are refused with a message", () => {
  assert.ok("error" in sanitizeShopSettings({ whatsapp: "123" }));
  assert.ok("error" in sanitizeShopSettings({ facebook: "javascript:x" }));
  assert.ok("error" in sanitizeShopSettings({ defaultShippingFee: "-5" }));
  assert.ok("error" in sanitizeShopSettings({ logoImageId: "../x" }));
  assert.ok("error" in sanitizeShopSettings(null));
});

test("settings: zero delivery fee is allowed; broken stored settings fall back to empty", () => {
  const result = sanitizeShopSettings({ defaultShippingFee: 0 });
  assert.equal(result.settings.defaultShippingFee, 0);
  assert.deepEqual(parseShopSettings({ whatsapp: "bad" }), EMPTY_SETTINGS);
});

test("delivery fee: governorate's own, else default, else null; free above the limit", () => {
  const settings = { ...EMPTY_SETTINGS, defaultShippingFee: 70, shippingFees: { "القاهرة": 50 }, freeShippingFrom: 1000 };
  assert.equal(shippingFeeFor(settings, "القاهرة", 200), 50);
  assert.equal(shippingFeeFor(settings, "أسوان", 200), 70);
  assert.equal(shippingFeeFor(settings, "أسوان", 1000), 0);
  assert.equal(shippingFeeFor({ ...EMPTY_SETTINGS }, "أسوان"), null);
});

test("sections: new ones get IDs, existing keep theirs, duplicates and short names refused", () => {
  let n = 0;
  const make = () => `c-new00${n++}`;
  const result = sanitizeCategories([{ id: "c-abc123", name: "فساتين" }, { name: " بلوزات " }], make);
  assert.deepEqual(result.categories, [{ id: "c-abc123", name: "فساتين" }, { id: "c-new000", name: "بلوزات" }]);
  assert.ok("error" in sanitizeCategories([{ name: "فساتين" }, { name: "فساتين" }]));
  assert.ok("error" in sanitizeCategories([{ name: "ف" }]));
  assert.ok("error" in sanitizeCategories(Array.from({ length: 31 }, (_, i) => ({ name: `قسم ${i}` }))));
  assert.deepEqual(parseCategories([{ id: "c-abc123", name: "فساتين" }, { name: "بلا رقم" }]), [{ id: "c-abc123", name: "فساتين" }]);
});

test("product: valid form; unknown section becomes none; options cleaned", () => {
  const result = sanitizeShopProduct({ name: "فستان", price: "450", wasPrice: "600", categoryId: "c-abc123", sizes: "S,M", images: [img(1), img(1), img(2)], hidden: true }, categories);
  assert.ok("input" in result, JSON.stringify(result));
  assert.equal(result.input.price, 450);
  assert.equal(result.input.wasPrice, 600);
  assert.equal(result.input.categoryId, "c-abc123");
  assert.deepEqual(result.input.images, [img(1), img(2)]);
  assert.deepEqual(result.input.sizes, ["S", "M"]);
  assert.equal(result.input.hidden, true);
  assert.equal(result.input.soldOut, false);
  assert.equal(sanitizeShopProduct({ name: "فستان", price: 1, categoryId: "c-zzzzzz" }, categories).input.categoryId, null);
});

test("product: missing price, discount not above price, bad or too many photos are refused", () => {
  assert.ok("error" in sanitizeShopProduct({ name: "فستان" }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 0 }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, wasPrice: 500 }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, images: ["../etc"] }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, images: Array.from({ length: MAX_PRODUCT_IMAGES + 1 }, (_, i) => img(i)) }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "ف", price: 500 }, categories));
});

test("stored product: parsed back with its section ID kept; junk is null", () => {
  const stored = { id: "p-abcdefgh1", name: "فستان", description: "", categoryId: "c-gone99", price: 300, wasPrice: null, images: [img(1)], sizes: [], colors: [], hidden: false, soldOut: true, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z" };
  // Stock lives apart (shop:stock) and is merged on load: a stored product reads back with stock null.
  assert.deepEqual(parseShopProduct(stored), { ...stored, stock: null, cost: null });
  assert.equal(parseShopProduct({ ...stored, cost: 120 }).cost, 120);
  assert.equal(parseShopProduct({ ...stored, id: "bm-robe-1" }), null);
  assert.equal(parseShopProduct({ ...stored, price: -1 }), null);
  assert.equal(parseShopProduct("x"), null);
});

test("photos in use: products' photos and the logo", () => {
  const used = usedImages([{ images: [img(1), img(2)] }, { images: [img(2)] }], { ...EMPTY_SETTINGS, logoImageId: img(3) });
  assert.deepEqual([...used].sort(), [img(1), img(2), img(3)]);
});

test("photo type is read from the file's bytes", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120)]).toString("base64");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(120)]).toString("base64");
  assert.equal(shopImageType(jpeg), "image/jpeg");
  assert.equal(shopImageType(png), "image/png");
  assert.equal(shopImageType(Buffer.from("<svg>" + "x".repeat(200)).toString("base64")), null);
  assert.equal(shopImageType(42), null);
});

test("storage refuses Blue Mood and uses only the store's own keys", () => {
  const source = readFileSync(new URL("../lib/shop-store.ts", import.meta.url), "utf8");
  assert.match(source, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  const keyLines = source.split("\n").filter((line) => /redisPipeline\(/.test(line));
  assert.ok(keyLines.length > 5);
  // Every Redis call builds its keys with the helpers above (key(storeId, …)), never a literal key.
  assert.ok(!/redisPipeline\(\[\[\s*"[A-Z]+",\s*"/.test(source));
  for (const fn of ["loadShop", "saveSettings", "saveCategories", "loadProduct", "countProducts", "saveProduct", "deleteProduct", "knownImages", "saveImage", "removeUnusedImages"]) {
    const body = source.slice(source.indexOf(`export async function ${fn}(`));
    assert.match(body.slice(0, 200), /own\(storeId\)/, `${fn} checks the store`);
  }
});

test("the shop routes are gated by requireShopAccess and refuse Blue Mood", () => {
  const access = readFileSync(new URL("../lib/platform/shop-access.ts", import.meta.url), "utf8");
  assert.match(access, /isBm\(access\.storeId\) \|\| access\.via !== "session"\) return shopFail\(404/);
  for (const path of ["route.ts", "settings/route.ts", "categories/route.ts", "images/route.ts", "products/route.ts", "products/[productId]/route.ts"]) {
    const source = readFileSync(new URL(`../app/api/admin/shop/${path}`, import.meta.url), "utf8");
    const handlers = source.match(/export async function (GET|POST|PUT|DELETE)/g) ?? [];
    const gates = source.match(/await requireShopAccess\(request, \[[^\]]+\](, \{ write: true \})?\)/g) ?? [];
    assert.equal(gates.length, handlers.length, path);
    for (const gate of gates.filter((_, index) => !/export async function GET/.test(handlers[index]))) assert.match(gate, /write: true/, path);
  }
});

test("product: stock (empty = not counted, whole number from 0) and cost", () => {
  const ok = sanitizeShopProduct({ name: "فستان", price: 500, stock: "0", cost: "300" }, categories);
  assert.equal(ok.input.stock, 0);
  assert.equal(ok.input.cost, 300);
  assert.equal(sanitizeShopProduct({ name: "فستان", price: 500, stock: "" }, categories).input.stock, null);
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, stock: "-1" }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, stock: "2.5" }, categories));
  assert.ok("error" in sanitizeShopProduct({ name: "فستان", price: 500, cost: "-3" }, categories));
});

test("sold out: by hand, or no stock left", async () => {
  const { isSoldOut } = await import("../lib/shop.ts");
  assert.equal(isSoldOut({ soldOut: false, stock: null }), false);
  assert.equal(isSoldOut({ soldOut: false, stock: 3 }), false);
  assert.equal(isSoldOut({ soldOut: false, stock: 0 }), true);
  assert.equal(isSoldOut({ soldOut: true, stock: 9 }), true);
});

test("stock is changed only by the all-or-nothing scripts, and a product save writes it only when asked", () => {
  const source = readFileSync(new URL("../lib/shop-store.ts", import.meta.url), "utf8");
  assert.match(source, /if left and tonumber\(left\) < tonumber\(ARGV\[i \+ 1\]\) then return \{ ARGV\[i\] \} end/);
  assert.match(source, /if \(setStock\) commands\.push/);
  const route = readFileSync(new URL("../app/api/admin/shop/products/[productId]/route.ts", import.meta.url), "utf8");
  assert.match(route, /setStock: body\.stockChanged === true/);
});
