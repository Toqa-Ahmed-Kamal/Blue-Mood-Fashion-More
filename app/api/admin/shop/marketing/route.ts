import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { isSoldOut } from "@/lib/shop";
import { MAX_OFFERS, MAX_REVIEWS, newOfferId, newReviewId, sanitizeOffer, sanitizeReview } from "@/lib/shop-marketing";
import { loadMarketing, saveMarketing } from "@/lib/shop-marketing-store";
import { knownImages, loadShop, removeUnusedImages } from "@/lib/shop-store";

export const runtime = "nodejs";

/** The store's offers and reviews, with its products (name, price, photo) to choose an offer's pieces from. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["marketing"], { feature: "marketing" });
  if (gate instanceof Response) return gate;
  try {
    const [marketing, shop] = await Promise.all([loadMarketing(gate.storeId), loadShop(gate.storeId)]);
    const products = shop.products.map((product) => ({ id: product.id, name: product.name, price: product.price, image: product.images[0] ?? null, hidden: product.hidden, soldOut: isSoldOut(product) }));
    return shopJson(200, { success: true, ...marketing, products });
  } catch {
    return storageFailed("تحميل العروض والتقييمات");
  }
}

/** Adds an offer ({ kind: "offer", name, count, price, productIds, active }) or a review ({ kind: "review", imageId, name, caption }). */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["marketing"], { write: true, feature: "marketing" });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const kind = (body as { kind?: unknown }).kind;
  try {
    const marketing = await loadMarketing(gate.storeId);
    if (kind === "offer") {
      if (marketing.offers.length >= MAX_OFFERS) return shopFail(409, "OFFERS_FULL", `الحد الأقصى ${MAX_OFFERS} عروض.`);
      const shop = await loadShop(gate.storeId);
      const checked = sanitizeOffer(body, newOfferId(), new Set(shop.products.map((product) => product.id)));
      if ("error" in checked) return shopFail(400, "INVALID_OFFER", checked.error);
      const saved = await saveMarketing(gate.storeId, { ...marketing, offers: [...marketing.offers, checked.offer] });
      return saved ? shopJson(200, { success: true, ...saved }) : storageFailed("حفظ العرض");
    }
    if (kind === "review") {
      if (marketing.reviews.length >= MAX_REVIEWS) return shopFail(409, "REVIEWS_FULL", `الحد الأقصى ${MAX_REVIEWS} تقييم.`);
      const checked = sanitizeReview(body, newReviewId());
      if ("error" in checked) return shopFail(400, "INVALID_REVIEW", checked.error);
      if (!(await knownImages(gate.storeId, [checked.review.imageId])).has(checked.review.imageId)) return shopFail(400, "UNKNOWN_IMAGE", "الصورة غير موجودة. يرجى رفعها مرة أخرى.");
      const saved = await saveMarketing(gate.storeId, { ...marketing, reviews: [...marketing.reviews, checked.review] });
      return saved ? shopJson(200, { success: true, ...saved }) : storageFailed("حفظ التقييم");
    }
    return shopFail(400, "INVALID_KIND");
  } catch {
    return storageFailed("الحفظ");
  } finally {
    await removeUnusedImages(gate.storeId).catch(() => undefined);
  }
}
