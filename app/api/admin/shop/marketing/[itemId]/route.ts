import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { sanitizeOffer, sanitizeReview, type ShopMarketing } from "@/lib/shop-marketing";
import { loadMarketing, saveMarketing } from "@/lib/shop-marketing-store";
import { knownImages, loadShop, removeUnusedImages } from "@/lib/shop-store";

export const runtime = "nodejs";

const ITEM_ID = /^[or]-[a-z\d]{6,20}$/;
type Context = { params: Promise<{ itemId: string }> };

/** Moves an item one place: { move: -1 | 1 }. */
function moved<T extends { id: string }>(list: T[], id: string, step: number): T[] | null {
  const from = list.findIndex((item) => item.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= list.length) return null;
  const copy = [...list];
  [copy[from], copy[to]] = [copy[to], copy[from]];
  return copy;
}

/** Edits an offer or review (the whole form), or moves it: { move: -1 | 1 }. */
export async function PUT(request: Request, { params }: Context) {
  const gate = await requireShopAccess(request, ["marketing"], { write: true, feature: "marketing" });
  if (gate instanceof Response) return gate;
  const { itemId } = await params;
  if (!ITEM_ID.test(itemId)) return shopFail(404, "NOT_FOUND");
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  try {
    const marketing = await loadMarketing(gate.storeId);
    const isOffer = itemId.startsWith("o-");
    let next: ShopMarketing;
    const move = (body as { move?: unknown }).move;
    if (move === 1 || move === -1) {
      const list = isOffer ? moved(marketing.offers, itemId, move) : moved(marketing.reviews, itemId, move);
      if (!list) return shopJson(200, { success: true, ...marketing });
      next = isOffer ? { ...marketing, offers: list as ShopMarketing["offers"] } : { ...marketing, reviews: list as ShopMarketing["reviews"] };
    } else if (isOffer) {
      if (!marketing.offers.some((offer) => offer.id === itemId)) return shopFail(404, "NOT_FOUND", "العرض غير موجود.");
      const shop = await loadShop(gate.storeId);
      const checked = sanitizeOffer(body, itemId, new Set(shop.products.map((product) => product.id)));
      if ("error" in checked) return shopFail(400, "INVALID_OFFER", checked.error);
      next = { ...marketing, offers: marketing.offers.map((offer) => (offer.id === itemId ? checked.offer : offer)) };
    } else {
      if (!marketing.reviews.some((review) => review.id === itemId)) return shopFail(404, "NOT_FOUND", "التقييم غير موجود.");
      const checked = sanitizeReview(body, itemId);
      if ("error" in checked) return shopFail(400, "INVALID_REVIEW", checked.error);
      if (!(await knownImages(gate.storeId, [checked.review.imageId])).has(checked.review.imageId)) return shopFail(400, "UNKNOWN_IMAGE", "الصورة غير موجودة. يرجى رفعها مرة أخرى.");
      next = { ...marketing, reviews: marketing.reviews.map((review) => (review.id === itemId ? checked.review : review)) };
    }
    const saved = await saveMarketing(gate.storeId, next);
    await removeUnusedImages(gate.storeId).catch(() => undefined);
    return saved ? shopJson(200, { success: true, ...saved }) : storageFailed("الحفظ");
  } catch {
    return storageFailed("الحفظ");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const gate = await requireShopAccess(request, ["marketing"], { write: true, feature: "marketing" });
  if (gate instanceof Response) return gate;
  const { itemId } = await params;
  if (!ITEM_ID.test(itemId)) return shopFail(404, "NOT_FOUND");
  try {
    const marketing = await loadMarketing(gate.storeId);
    const next = itemId.startsWith("o-") ? { ...marketing, offers: marketing.offers.filter((offer) => offer.id !== itemId) } : { ...marketing, reviews: marketing.reviews.filter((review) => review.id !== itemId) };
    const saved = await saveMarketing(gate.storeId, next);
    await removeUnusedImages(gate.storeId).catch(() => undefined);
    return saved ? shopJson(200, { success: true, ...saved }) : storageFailed("الحذف");
  } catch {
    return storageFailed("الحذف");
  }
}
