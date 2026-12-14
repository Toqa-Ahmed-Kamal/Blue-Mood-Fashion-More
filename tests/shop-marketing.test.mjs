// Offers, cart suggestions and reviews of stores other than Blue Mood (lib/shop-marketing.ts) and how an offer's
// discount flows into checkout, returns, money and the invoice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EMPTY_SETTINGS } from "../lib/shop.ts";
import { applyOffers, cartSuggestions, offerProgress, offersFor, parseMarketing, paidShare, sanitizeOffer, sanitizeReview } from "../lib/shop-marketing.ts";
import { checkCheckout, checkOrderEdit } from "../lib/shop-orders.ts";
import { collectAmount, returnedAmount, shopReturnDifference } from "../lib/shop-order-tools.ts";
import { moneyReport } from "../lib/shop-money.ts";
import { shopInvoice } from "../lib/order-invoice-data.ts";

const base = { description: "", categoryId: null, wasPrice: null, images: [], hidden: false, soldOut: false, stock: null, cost: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", sizes: [], colors: [] };
const a = { ...base, id: "p-aaaaaaaa1", name: "أ", price: 500, categoryId: "c-1" };
const b = { ...base, id: "p-bbbbbbbb1", name: "ب", price: 400, categoryId: "c-1" };
const c = { ...base, id: "p-cccccccc1", name: "ج", price: 300, categoryId: "c-2" };
const d = { ...base, id: "p-dddddddd1", name: "د", price: 200, categoryId: "c-2" };
const products = [a, b, c, d];
const known = new Set(products.map((product) => product.id));
const offer = (patch) => ({ id: "o-aaaaaa", name: "أي 2 بـ 700", count: 2, price: 700, productIds: [], active: true, ...patch });
const line = (product, quantity = 1) => ({ productId: product.id, price: product.price, quantity });
const customer = { name: "عميل تجربة", phone: "01012345678", governorate: "القاهرة", area: "مدينة نصر", address: "شارع التجربة عمارة 5", notes: "" };

test("offer form: name, 2 to 10 pieces, a price, only the store's own products", () => {
  const ok = sanitizeOffer({ name: " أي 3 قطع ", count: "3", price: "1000", productIds: ["p-aaaaaaaa1", "p-unknown01", "p-aaaaaaaa1"] }, "o-xxxxxx", known);
  assert.deepEqual(ok.offer, { id: "o-xxxxxx", name: "أي 3 قطع", count: 3, price: 1000, productIds: ["p-aaaaaaaa1"], active: true });
  assert.ok("error" in sanitizeOffer({ name: "x", count: 2, price: 100 }, "o-xxxxxx", known));
  assert.ok("error" in sanitizeOffer({ name: "عرض", count: 1, price: 100 }, "o-xxxxxx", known));
  assert.ok("error" in sanitizeOffer({ name: "عرض", count: 11, price: 100 }, "o-xxxxxx", known));
  assert.ok("error" in sanitizeOffer({ name: "عرض", count: 2, price: 0 }, "o-xxxxxx", known));
  assert.equal(sanitizeOffer({ name: "عرض", count: 2, price: 100, active: false }, "o-xxxxxx", known).offer.active, false);
});

test("review: a photo is required; name and caption are optional and short", () => {
  assert.ok("error" in sanitizeReview({ name: "سارة" }, "r-xxxxxx"));
  assert.ok("error" in sanitizeReview({ imageId: "../etc" }, "r-xxxxxx"));
  const ok = sanitizeReview({ imageId: "img-abcdef12", name: "سارة", caption: "x".repeat(300) }, "r-xxxxxx");
  assert.equal(ok.review.caption.length, 160);
});

test("stored data is read back safely", () => {
  const parsed = parseMarketing({ offers: [offer(), { id: "bad", name: "x" }], reviews: [{ id: "r-abcdef", imageId: "img-abcdef12", name: "", caption: "" }, { id: "r-zzzzzz" }] });
  assert.equal(parsed.offers.length, 1);
  assert.equal(parsed.reviews.length, 1);
  assert.deepEqual(parseMarketing("junk"), { offers: [], reviews: [] });
});

test("offer: dearest pieces grouped first, the rest at full price", () => {
  // 500 + 400 → 700 (saves 200); 300 stays.
  const deal = applyOffers([line(a), line(b), line(c)], [offer()]);
  assert.equal(deal.discount, 200);
  assert.deepEqual(deal.applied, [{ offerId: "o-aaaaaa", name: "أي 2 بـ 700", groups: 1, discount: 200 }]);
  // Four pieces: two groups.
  assert.equal(applyOffers([line(a), line(b), line(c), line(d)], [offer()]).discount, 200);
  assert.equal(applyOffers([line(a, 4)], [offer()]).discount, 600);
});

test("offer: only its own products; never a negative saving; stopped offers do nothing", () => {
  assert.equal(applyOffers([line(a), line(c)], [offer({ productIds: [c.id, d.id] })]).discount, 0);
  assert.equal(applyOffers([line(c), line(d)], [offer({ productIds: [c.id, d.id], price: 400 })]).discount, 100);
  // 300 + 200 = 500 < 700: no saving, not applied.
  assert.equal(applyOffers([line(c), line(d)], [offer()]).discount, 0);
  assert.equal(applyOffers([line(a), line(b)], [offer({ active: false })]).discount, 0);
});

test("two offers: a piece counts once, the bigger saving goes first", () => {
  const three = offer({ id: "o-bbbbbb", name: "أي 3 بـ 900", count: 3, price: 900 });
  // 3 for 900 on 500+400+300 saves 300; 2 for 700 on 500+400 saves 200 → the 3-piece offer wins.
  const deal = applyOffers([line(a), line(b), line(c)], [offer(), three]);
  assert.equal(deal.discount, 300);
  assert.equal(deal.applied.length, 1);
  assert.equal(deal.applied[0].offerId, "o-bbbbbb");
});

test("offer progress and badges", () => {
  const progress = offerProgress([line(c)], [offer({ count: 3 })]);
  assert.equal(progress[0].missing, 2);
  assert.equal(offerProgress([line(c, 3)], [offer({ count: 3 })])[0].missing, 0);
  assert.equal(offersFor([offer({ productIds: [a.id] })], b.id).length, 0);
  assert.equal(offersFor([offer()], b.id).length, 1);
});

test("cart suggestions: not in the cart, not sold out; offer pieces first, then the same section", () => {
  const list = products.map((product) => ({ id: product.id, categoryId: product.categoryId, soldOut: product.id === b.id }));
  assert.deepEqual(cartSuggestions([], list), []);
  // In the cart: a (section c-1). b is sold out. Same section first → none left; then the rest in order.
  assert.deepEqual(cartSuggestions([line(a)], list), [c.id, d.id]);
  // An offer on d started with c: d first.
  assert.deepEqual(cartSuggestions([line(c)], list, [offer({ count: 2, productIds: [c.id, d.id] })]), [d.id, a.id]);
});

test("checkout: the offer comes off the total; free delivery counts what is paid after it", () => {
  const settings = { ...EMPTY_SETTINGS, defaultShippingFee: 50, freeShippingFrom: 800 };
  const order = checkCheckout({ lines: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }], customer }, products, settings, [offer()]);
  assert.equal(order.subtotal, 900);
  assert.equal(order.discount, 200);
  assert.equal(order.shippingFee, 50); // 700 < 800
  assert.equal(order.total, 750);
  const none = checkCheckout({ lines: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }], customer }, products, settings);
  assert.equal(none.discount, 0);
  assert.equal(none.total, 900);
});

test("editing an order keeps its discount (never more than the products)", () => {
  const order = { lines: [{ ...line(a), name: "أ", size: "", color: "", image: null }], subtotal: 500, discount: 200, shippingFee: 0, total: 300, note: "" };
  const edited = checkOrderEdit({ lines: [{ productId: c.id, size: "", color: "", quantity: 1 }], customer, shippingFee: 0, note: "" }, order, products);
  assert.ok(!("error" in edited), JSON.stringify(edited));
  assert.equal(edited.discount, 200);
  assert.equal(edited.total, 100);
});

test("a returned piece gives back what was paid for it after the offer", () => {
  const order = { lines: [{ ...line(a), name: "أ", size: "", color: "" }, { ...line(b), name: "ب", size: "", color: "" }], subtotal: 900, discount: 200, total: 700, shippingFee: 0, returns: [{ productId: a.id, size: "", color: "", quantity: 1, at: "2026-12-02T00:00:00.000Z" }] };
  assert.equal(paidShare(order), 700 / 900);
  assert.equal(returnedAmount(order), 388.89);
  assert.equal(collectAmount(order), 311.11);
  assert.equal(Math.round(shopReturnDifference(order, order.returns[0]) * 100) / 100, -388.89);
});

test("money report counts the discount off the sales", () => {
  const order = { createdAt: "2026-12-05T10:00:00.000Z", status: "delivered", lines: [{ ...line(a), cost: null }, { ...line(b), cost: null }], subtotal: 900, discount: 200, shippingFee: 0 };
  const report = moneyReport([order], [], "2026-12-01", "2026-12-31");
  assert.equal(report.sold.revenue, 700);
});

test("invoice shows the offer's discount", () => {
  const order = { number: 1, createdAt: "2026-12-05T10:00:00.000Z", status: "new", lines: [{ ...line(a), name: "أ", size: "", color: "" }, { ...line(b), name: "ب", size: "", color: "" }], subtotal: 900, discount: 200, offers: [{ offerId: "o-aaaaaa", name: "أي 2 بـ 700", groups: 1, discount: 200 }], shippingFee: 0, total: 700, governorate: "القاهرة" };
  const invoice = shopInvoice(order, customer, "متجر");
  const row = invoice.rows.find((item) => item.label.startsWith("خصم"));
  assert.ok(row, JSON.stringify(invoice.rows));
  assert.equal(row.amount, 200);
  assert.equal(row.minus, true);
});

test("offers and reviews: per-store storage that refuses Blue Mood; review photos are never cleared", () => {
  const store = readFileSync(new URL("../lib/shop-marketing-store.ts", import.meta.url), "utf8");
  assert.match(store, /if \(isBm\(storeId\)\) throw new Error\("SHOP_NOT_FOR_BM"\)/);
  assert.match(store, /key\(storeId, "shop:marketing"\)/);
  const shop = readFileSync(new URL("../lib/shop-store.ts", import.meta.url), "utf8");
  assert.match(shop, /for \(const review of parseMarketingJson\(marketing\)\.reviews\) used\.add\(review\.imageId\)/);
  for (const path of ["marketing/route.ts", "marketing/[itemId]/route.ts"]) {
    const source = readFileSync(new URL(`../app/api/admin/shop/${path}`, import.meta.url), "utf8");
    const handlers = source.match(/export async function (GET|POST|PUT|DELETE)/g) ?? [];
    const gates = source.match(/await requireShopAccess\(request, \["marketing"\], \{ (write: true, )?feature: "marketing" \}\)/g) ?? [];
    assert.equal(gates.length, handlers.length, path);
  }
  const route = readFileSync(new URL("../app/api/shop/orders/route.ts", import.meta.url), "utf8");
  assert.match(route, /checkCheckout\(body, shop\.products, shop\.settings, marketing\?\.offers \?\? \[\]\)/);
});
