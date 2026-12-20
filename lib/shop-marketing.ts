// Offers, cart suggestions and reviews of a store other than Blue Mood (pure, tested). Storage is
// lib/shop-marketing-store.ts.
//
// Offer: "any N pieces from these products for P" (no products chosen = every product). The checkout applies the
// store's offers by itself: eligible pieces are grouped, the dearest first (the customer gets the most), each full
// group costs P instead of its pieces' prices, and the saving is the order's discount. A piece counts in one offer
// only; the offer saving the most is applied first. Lines keep their prices; the discount is on the order.
//
// Review: a photo the owner uploads (a customer's message or photo), with an optional first name and caption, shown
// on the store's home page in the owner's order.
import type { OrderLine, ShopOrder } from "./shop-orders.ts";
import { MAX_PRICE, type ShopProduct } from "./shop.ts";

export const MAX_OFFERS = 10;
export const MAX_OFFER_PIECES = 10;
export const MAX_REVIEWS = 40;

export type ShopOffer = { id: string; name: string; count: number; price: number; productIds: string[]; active: boolean };
export type ShopReview = { id: string; imageId: string; name: string; caption: string };
export type ShopMarketing = { offers: ShopOffer[]; reviews: ShopReview[] };
export const EMPTY_MARKETING: ShopMarketing = { offers: [], reviews: [] };

/** An offer applied to an order: how many groups and what it saved. */
export type AppliedOffer = { offerId: string; name: string; groups: number; discount: number };

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });
const oneLine = (value: unknown, limit: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");
const randomPart = (now: number, random: number) => `${now.toString(36)}${Math.floor(random * 36 ** 5).toString(36).padStart(5, "0")}`;
export const newOfferId = (now = Date.now(), random = Math.random()) => `o-${randomPart(now, random)}`;
export const newReviewId = (now = Date.now(), random = Math.random()) => `r-${randomPart(now, random)}`;
const OFFER_ID = /^o-[a-z\d]{6,20}$/;
const REVIEW_ID = /^r-[a-z\d]{6,20}$/;
const IMAGE_ID = /^img-[a-z\d]{6,20}$/;

/** One offer from the form. `known` = the store's product ids (unknown ones are dropped). */
export function sanitizeOffer(raw: unknown, id: string, known: ReadonlySet<string>): { offer: ShopOffer } | Fail {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const name = oneLine(input.name, 60);
  if (name.length < 2) return fail("اكتبي اسم العرض.");
  const count = Number(input.count);
  if (!Number.isInteger(count) || count < 2 || count > MAX_OFFER_PIECES) return fail(`عدد القطع في العرض من 2 لـ ${MAX_OFFER_PIECES}.`);
  const price = Number(input.price);
  if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE * MAX_OFFER_PIECES) return fail("سعر العرض لازم يبقى رقم أكبر من صفر.");
  const list = Array.isArray(input.productIds) ? input.productIds : [];
  const productIds = [...new Set(list.filter((item): item is string => typeof item === "string" && known.has(item)))].slice(0, 300);
  return { offer: { id, name, count, price: Math.round(price), productIds, active: input.active !== false } };
}

export function sanitizeReview(raw: unknown, id: string): { review: ShopReview } | Fail {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (typeof input.imageId !== "string" || !IMAGE_ID.test(input.imageId)) return fail("ارفعي صورة الريفيو.");
  return { review: { id, imageId: input.imageId, name: oneLine(input.name, 40), caption: oneLine(input.caption, 160) } };
}

/** What is stored, read back safely (bad entries dropped). */
export function parseMarketing(raw: unknown): ShopMarketing {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const offers: ShopOffer[] = [];
  for (const item of Array.isArray(value.offers) ? value.offers.slice(0, MAX_OFFERS) : []) {
    const row = item as Record<string, unknown>;
    if (!row || typeof row.id !== "string" || !OFFER_ID.test(row.id)) continue;
    const checked = sanitizeOffer(row, row.id, new Set(Array.isArray(row.productIds) ? row.productIds.filter((id): id is string => typeof id === "string") : []));
    if (!("error" in checked)) offers.push(checked.offer);
  }
  const reviews: ShopReview[] = [];
  for (const item of Array.isArray(value.reviews) ? value.reviews.slice(0, MAX_REVIEWS) : []) {
    const row = item as Record<string, unknown>;
    if (!row || typeof row.id !== "string" || !REVIEW_ID.test(row.id)) continue;
    const checked = sanitizeReview(row, row.id);
    if (!("error" in checked)) reviews.push(checked.review);
  }
  return { offers, reviews };
}

/** Does the offer take this product (no products chosen = every product)? */
export const offerTakes = (offer: Pick<ShopOffer, "productIds">, productId: string) => offer.productIds.length === 0 || offer.productIds.includes(productId);

/** The live offers a product is part of (for its badge on the store). */
export const offersFor = (offers: readonly ShopOffer[], productId: string) => offers.filter((offer) => offer.active && offerTakes(offer, productId));

type PriceLine = Pick<OrderLine, "productId" | "price" | "quantity">;

/**
 * The store's offers on a cart: the total discount and each offer used. Pieces are taken dearest first; the offer
 * saving the most per group goes first, and a piece is used by one offer only. Never more than the pieces' prices.
 */
export function applyOffers(lines: readonly PriceLine[], offers: readonly ShopOffer[]): { discount: number; applied: AppliedOffer[] } {
  const units: { productId: string; price: number; used: boolean }[] = [];
  for (const line of lines) for (let index = 0; index < line.quantity; index += 1) units.push({ productId: line.productId, price: line.price, used: false });
  units.sort((a, b) => b.price - a.price);
  const applied: AppliedOffer[] = [];
  let left = offers.filter((offer) => offer.active);
  while (left.length) {
    // The offer that saves the most on its next group, with the pieces still free.
    let best: { offer: ShopOffer; picks: number[]; saving: number } | null = null;
    for (const offer of left) {
      const picks: number[] = [];
      for (let index = 0; index < units.length && picks.length < offer.count; index += 1) if (!units[index].used && offerTakes(offer, units[index].productId)) picks.push(index);
      if (picks.length < offer.count) continue;
      const saving = picks.reduce((sum, index) => sum + units[index].price, 0) - offer.price;
      if (saving > 0 && (!best || saving > best.saving)) best = { offer, picks, saving };
    }
    if (!best) break;
    for (const index of best.picks) units[index].used = true;
    const entry = applied.find((item) => item.offerId === best.offer.id);
    if (entry) {
      entry.groups += 1;
      entry.discount += best.saving;
    } else applied.push({ offerId: best.offer.id, name: best.offer.name, groups: 1, discount: best.saving });
    left = left.filter((offer) => offer.count <= units.filter((unit) => !unit.used).length);
  }
  return { discount: Math.round(applied.reduce((sum, item) => sum + item.discount, 0)), applied };
}

/** How many more eligible pieces complete the next group of each live offer the cart has started. */
export function offerProgress(lines: readonly PriceLine[], offers: readonly ShopOffer[]) {
  return offers
    .filter((offer) => offer.active)
    .map((offer) => {
      const pieces = lines.filter((line) => offerTakes(offer, line.productId)).reduce((sum, line) => sum + line.quantity, 0);
      const missing = pieces === 0 ? offer.count : (offer.count - (pieces % offer.count)) % offer.count;
      return { offer, pieces, missing };
    });
}

export const MAX_SUGGESTIONS = 4;
type SuggestProduct = Pick<ShopProduct, "id" | "categoryId"> & { soldOut: boolean };

/**
 * "You may also like" in the cart: products not in the cart and not sold out. First those that complete an offer the
 * cart has started, then the cart's own sections, then the rest, in the store's order.
 */
export function cartSuggestions(lines: readonly PriceLine[], products: readonly SuggestProduct[], offers: readonly ShopOffer[] = [], max = MAX_SUGGESTIONS): string[] {
  if (lines.length === 0) return [];
  const inCart = new Set(lines.map((line) => line.productId));
  const free = products.filter((product) => !product.soldOut && !inCart.has(product.id));
  const started = offerProgress(lines, offers).filter((entry) => entry.pieces > 0 && entry.missing > 0).map((entry) => entry.offer);
  const sections = new Set(products.filter((product) => inCart.has(product.id) && product.categoryId).map((product) => product.categoryId));
  const rank = (product: SuggestProduct) => (started.some((offer) => offerTakes(offer, product.id)) ? 0 : product.categoryId && sections.has(product.categoryId) ? 1 : 2);
  return free
    .map((product, index) => ({ product, index, rank: rank(product) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, max)
    .map((entry) => entry.product.id);
}

/** What the customer pays for the products after the order's offer discount (never below zero). */
export const afterDiscount = (order: Pick<ShopOrder, "subtotal"> & { discount?: number }) => Math.max(0, order.subtotal - (order.discount ?? 0));

/** Share of a line's price the customer actually paid (the order's discount spread over its products). */
export const paidShare = (order: Pick<ShopOrder, "subtotal"> & { discount?: number }) => (order.subtotal > 0 && order.discount ? Math.max(0, 1 - order.discount / order.subtotal) : 1);
