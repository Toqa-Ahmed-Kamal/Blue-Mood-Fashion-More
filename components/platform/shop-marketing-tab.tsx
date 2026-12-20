"use client";

// Offers and reviews of a store other than Blue Mood (dashboard tab "العروض والتقييمات").
import { useCallback, useEffect, useState } from "react";

import { money, send } from "@/components/platform/shop-admin-common";
import { photoToBase64 } from "@/lib/photo-resize";
import { MAX_OFFER_PIECES, type ShopMarketing, type ShopOffer, type ShopReview } from "@/lib/shop-marketing";

type Product = { id: string; name: string; price: number; image: string | null; hidden: boolean; soldOut: boolean };
type Data = ShopMarketing & { products: Product[] };
type OfferForm = { name: string; count: string; price: string; productIds: string[]; active: boolean };
const EMPTY_OFFER: OfferForm = { name: "", count: "2", price: "", productIds: [], active: true };
type ReviewForm = { imageId: string; name: string; caption: string };
const EMPTY_REVIEW: ReviewForm = { imageId: "", name: "", caption: "" };

const imageUrl = (id: string) => `/api/product-images/${id}`;

async function uploadPhoto(file: File): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  let data: string;
  try {
    data = await photoToBase64(file);
  } catch {
    return { ok: false, message: "تعذر تجهيز الصورة. جربي صورة تانية." };
  }
  const result = await send<{ imageId: string }>("/api/admin/shop/images", "POST", { data });
  return result.ok ? { ok: true, id: result.data.imageId } : result;
}

/** What an offer saves on its dearest eligible pieces (a rough idea for the owner). */
function offerSummary(offer: Pick<ShopOffer, "count" | "price" | "productIds">, products: Product[]) {
  const pool = products.filter((product) => offer.productIds.length === 0 || offer.productIds.includes(product.id));
  const pieces = offer.productIds.length === 0 ? "أي قطع من المتجر" : `${pool.length} منتج`;
  return `أي ${offer.count} قطع (${pieces}) بـ ${money(offer.price)}`;
}

export function MarketingTab() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [offer, setOffer] = useState<OfferForm>(EMPTY_OFFER);
  const [offerEditing, setOfferEditing] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewForm>(EMPTY_REVIEW);
  const [reviewEditing, setReviewEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "offer" | "review" | "upload">("");
  const [pieceQuery, setPieceQuery] = useState("");

  const load = useCallback(async () => {
    setError("");
    const result = await send<Data>("/api/admin/shop/marketing", "GET");
    if (result.ok) setData(result.data);
    else setError(result.message);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const keep = (saved: ShopMarketing) => setData((current) => current && { ...current, offers: saved.offers, reviews: saved.reviews });

  async function call(url: string, method: string, body?: unknown) {
    setError("");
    const result = await send<ShopMarketing>(url, method, body);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    keep(result.data);
    return true;
  }

  async function saveOffer(event: React.FormEvent) {
    event.preventDefault();
    setBusy("offer");
    const body = { kind: "offer", name: offer.name, count: Number(offer.count), price: Number(offer.price), productIds: offer.productIds, active: offer.active };
    const ok = await call(offerEditing ? `/api/admin/shop/marketing/${offerEditing}` : "/api/admin/shop/marketing", offerEditing ? "PUT" : "POST", body);
    setBusy("");
    if (ok) {
      setOffer(EMPTY_OFFER);
      setOfferEditing(null);
    }
  }

  async function saveReview(event: React.FormEvent) {
    event.preventDefault();
    if (!review.imageId) return setError("ارفعي صورة الريفيو الأول.");
    setBusy("review");
    const ok = await call(reviewEditing ? `/api/admin/shop/marketing/${reviewEditing}` : "/api/admin/shop/marketing", reviewEditing ? "PUT" : "POST", { kind: "review", ...review });
    setBusy("");
    if (ok) {
      setReview(EMPTY_REVIEW);
      setReviewEditing(null);
    }
  }

  async function pickPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy("upload");
    setError("");
    const result = await uploadPhoto(file);
    setBusy("");
    if (!result.ok) return setError(result.message);
    setReview((current) => ({ ...current, imageId: result.id }));
  }

  if (!data) {
    return error ? (
      <div className="platform-notice">
        <p className="neutral-error">{error}</p>
        <button type="button" className="platform-secondary" onClick={() => void load()}>إعادة المحاولة</button>
      </div>
    ) : (
      <p className="neutral-muted shop-empty">جارٍ التحميل…</p>
    );
  }

  const pieces = data.products.filter((product) => !pieceQuery.trim() || product.name.toLowerCase().includes(pieceQuery.trim().toLowerCase()));
  const togglePiece = (id: string) => setOffer((current) => ({ ...current, productIds: current.productIds.includes(id) ? current.productIds.filter((item) => item !== id) : [...current.productIds, id] }));

  return (
    <section className="shop-section">
      {error && <p className="neutral-error" role="alert">{error}</p>}

      <div className="platform-card">
        <h2>العروض</h2>
        <p className="neutral-muted">العرض بيتطبّق لوحده في السلة: لما العميلة تختار عدد القطع المطلوب من المنتجات اللي في العرض، بتدفع سعر العرض بدل أسعارها، والخصم بيظهر لها قبل ما تأكد الطلب. لو مختارتيش منتجات، العرض بيشمل كل المنتجات.</p>
        {data.offers.length === 0 ? (
          <p className="neutral-muted">لسه مفيش عروض.</p>
        ) : (
          <ul className="shop-marketing-list">
            {data.offers.map((item, index) => (
              <li key={item.id}>
                <div>
                  <strong>{item.name}</strong> {!item.active && <span className="platform-badge">متوقف</span>}
                  <p className="neutral-muted">{offerSummary(item, data.products)}</p>
                </div>
                <div className="platform-actions">
                  <button type="button" className="neutral-link" disabled={index === 0} onClick={() => void call(`/api/admin/shop/marketing/${item.id}`, "PUT", { move: -1 })} aria-label="لفوق">↑</button>
                  <button type="button" className="neutral-link" onClick={() => void call(`/api/admin/shop/marketing/${item.id}`, "PUT", { ...item, active: !item.active })}>{item.active ? "إيقاف" : "تشغيل"}</button>
                  <button type="button" className="neutral-link" onClick={() => { setOfferEditing(item.id); setOffer({ name: item.name, count: String(item.count), price: String(item.price), productIds: item.productIds, active: item.active }); }}>تعديل</button>
                  <button type="button" className="neutral-link shop-remove" onClick={() => { if (window.confirm(`حذف عرض "${item.name}"؟ الطلبات القديمة هتفضل بخصمها.`)) void call(`/api/admin/shop/marketing/${item.id}`, "DELETE"); }}>حذف</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <h3>{offerEditing ? "تعديل العرض" : "إضافة عرض"}</h3>
        <form className="shop-expense-form shop-offer-form" onSubmit={saveOffer}>
          <input required aria-label="اسم العرض" placeholder="اسم العرض (مثلاً: أي 3 قطع بـ 1000)" maxLength={60} value={offer.name} onChange={(event) => setOffer((current) => ({ ...current, name: event.target.value }))} />
          <label>عدد القطع <input type="number" required min={2} max={MAX_OFFER_PIECES} inputMode="numeric" value={offer.count} onChange={(event) => setOffer((current) => ({ ...current, count: event.target.value }))} /></label>
          <label>سعر العرض (ج.م) <input type="number" required min={1} inputMode="numeric" value={offer.price} onChange={(event) => setOffer((current) => ({ ...current, price: event.target.value }))} /></label>
          <label className="shop-check"><input type="checkbox" checked={offer.active} onChange={(event) => setOffer((current) => ({ ...current, active: event.target.checked }))} /> شغّال</label>
          <fieldset className="shop-offer-pieces">
            <legend>المنتجات اللي في العرض ({offer.productIds.length === 0 ? "كل المنتجات" : offer.productIds.length})</legend>
            <input type="search" placeholder="دوري على منتج" aria-label="دوري على منتج" value={pieceQuery} onChange={(event) => setPieceQuery(event.target.value)} />
            <div className="shop-offer-pieces-list">
              {pieces.map((product) => (
                <label key={product.id} className="shop-check">
                  <input type="checkbox" checked={offer.productIds.includes(product.id)} onChange={() => togglePiece(product.id)} />
                  {product.name} <small className="neutral-muted">{money(product.price)}{product.hidden ? " · مخفي" : ""}{product.soldOut ? " · نفد" : ""}</small>
                </label>
              ))}
            </div>
            {offer.productIds.length > 0 && <button type="button" className="neutral-link" onClick={() => setOffer((current) => ({ ...current, productIds: [] }))}>إلغاء الاختيار (كل المنتجات)</button>}
          </fieldset>
          <button type="submit" className="neutral-button" disabled={busy === "offer"}>{offerEditing ? "حفظ" : "إضافة العرض"}</button>
          {offerEditing && <button type="button" className="platform-secondary" onClick={() => { setOfferEditing(null); setOffer(EMPTY_OFFER); }}>إلغاء</button>}
        </form>
      </div>

      <div className="platform-card">
        <h2>تقييمات العملاء</h2>
        <p className="neutral-muted">ارفعي صورة رسالة أو صورة من عميلة، وهتظهر في صفحة المتجر الرئيسية بنفس الترتيب ده.</p>
        {data.reviews.length === 0 ? (
          <p className="neutral-muted">لسه مفيش تقييمات.</p>
        ) : (
          <ul className="shop-review-admin">
            {data.reviews.map((item: ShopReview, index) => (
              <li key={item.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl(item.imageId)} alt={item.caption || "تقييم"} loading="lazy" />
                <div>
                  {item.name && <strong>{item.name}</strong>}
                  {item.caption && <p className="neutral-muted">{item.caption}</p>}
                </div>
                <div className="platform-actions">
                  <button type="button" className="neutral-link" disabled={index === 0} onClick={() => void call(`/api/admin/shop/marketing/${item.id}`, "PUT", { move: -1 })} aria-label="لقدام">↑</button>
                  <button type="button" className="neutral-link" disabled={index === data.reviews.length - 1} onClick={() => void call(`/api/admin/shop/marketing/${item.id}`, "PUT", { move: 1 })} aria-label="لورا">↓</button>
                  <button type="button" className="neutral-link" onClick={() => { setReviewEditing(item.id); setReview({ imageId: item.imageId, name: item.name, caption: item.caption }); }}>تعديل</button>
                  <button type="button" className="neutral-link shop-remove" onClick={() => { if (window.confirm("حذف التقييم ده؟")) void call(`/api/admin/shop/marketing/${item.id}`, "DELETE"); }}>حذف</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <h3>{reviewEditing ? "تعديل التقييم" : "إضافة تقييم"}</h3>
        <form className="shop-expense-form" onSubmit={saveReview}>
          <label className="platform-secondary shop-upload">
            {busy === "upload" ? "جارٍ الرفع…" : review.imageId ? "تغيير الصورة" : "اختاري صورة"}
            <input type="file" accept="image/*" hidden onChange={(event) => void pickPhoto(event)} disabled={busy === "upload"} />
          </label>
          {review.imageId && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="shop-review-preview" src={imageUrl(review.imageId)} alt="" />
          )}
          <input aria-label="اسم العميلة" placeholder="اسم العميلة (اختياري)" maxLength={40} value={review.name} onChange={(event) => setReview((current) => ({ ...current, name: event.target.value }))} />
          <input aria-label="تعليق" placeholder="تعليق قصير (اختياري)" maxLength={160} value={review.caption} onChange={(event) => setReview((current) => ({ ...current, caption: event.target.value }))} />
          <button type="submit" className="neutral-button" disabled={busy === "review" || busy === "upload"}>{reviewEditing ? "حفظ" : "إضافة التقييم"}</button>
          {reviewEditing && <button type="button" className="platform-secondary" onClick={() => { setReviewEditing(null); setReview(EMPTY_REVIEW); }}>إلغاء</button>}
        </form>
      </div>
    </section>
  );
}
