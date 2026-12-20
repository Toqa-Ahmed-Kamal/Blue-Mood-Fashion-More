"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { applyOffers, cartSuggestions, offerProgress, type ShopOffer } from "@/lib/shop-marketing";
import type { CartLine } from "@/lib/shop-orders";
import type { ShopProduct } from "@/lib/shop";

import { pixelOnce, pixelTrack } from "./store-tracking";

// Browser parts of a store's shop (stores other than Blue Mood): the cart (kept in this browser, per store
// address), choosing size / colour, the photo gallery and checkout. Neutral texts.

const CART_KEY = "shop-cart-v1";
const CART_EVENT = "shop-cart-change";
const money = (value: number) => `${value.toLocaleString("en-US")} ج.م`;
export const imageUrl = (id: string) => `/api/product-images/${id}`;

function parseCart(text: string): CartLine[] {
  try {
    const raw = JSON.parse(text) as unknown;
    return Array.isArray(raw) ? (raw as CartLine[]).filter((line) => line && typeof line.productId === "string" && Number(line.quantity) > 0) : [];
  } catch {
    return [];
  }
}
const readCart = () => parseCart(window.localStorage.getItem(CART_KEY) ?? "[]");
function writeCart(lines: CartLine[]) {
  window.localStorage.setItem(CART_KEY, JSON.stringify(lines));
  window.dispatchEvent(new Event(CART_EVENT));
}
function subscribe(callback: () => void) {
  window.addEventListener(CART_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CART_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
const snapshot = () => window.localStorage.getItem(CART_KEY) ?? "[]";

function useCart(): [CartLine[], (lines: CartLine[]) => void] {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "[]");
  // From the snapshot itself, so the first render in the browser matches the server's (empty cart).
  const lines = useMemo(() => parseCart(raw), [raw]);
  return [lines, writeCart];
}

export function CartButton() {
  const [lines] = useCart();
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <Link href="/checkout" className="sf-cart-button" aria-label={`السلة (${count})`}>
      <span aria-hidden="true">🛒</span>
      <span>السلة</span>
      {count > 0 && <span className="sf-cart-count">{count}</span>}
    </Link>
  );
}

export function ProductGallery({ images, name }: { images: string[]; name: string }) {
  const [index, setIndex] = useState(0);
  if (images.length === 0) return <div className="sf-photo sf-no-photo" />;
  return (
    <div className="sf-gallery">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="sf-photo" src={imageUrl(images[index] ?? images[0])} alt={name} />
      {images.length > 1 && (
        <div className="sf-thumbs">
          {images.map((id, i) => (
            <button key={id} type="button" aria-label={`صورة ${i + 1}`} aria-pressed={i === index} onClick={() => setIndex(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(id)} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AddToCart({ product }: { product: Pick<ShopProduct, "id" | "sizes" | "colors" | "soldOut" | "stock"> & Partial<Pick<ShopProduct, "name" | "price">> }) {
  const most = Math.min(20, product.stock ?? 20);
  const [, setCart] = useCart();
  const [size, setSize] = useState(product.sizes.length === 1 ? product.sizes[0] : "");
  const [color, setColor] = useState(product.colors.length === 1 ? product.colors[0] : "");
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  if (product.soldOut) return <p className="sf-sold-out">نفدت الكمية</p>;

  function add() {
    if (product.sizes.length && !size) return setMessage({ error: true, text: "يرجى اختيار المقاس." });
    if (product.colors.length && !color) return setMessage({ error: true, text: "يرجى اختيار اللون." });
    const lines = readCart();
    const existing = lines.find((line) => line.productId === product.id && line.size === size && line.color === color);
    if ((existing?.quantity ?? 0) + quantity > most) return setMessage({ error: true, text: `المتاح ${product.stock} قطعة فقط.` });
    if (existing) existing.quantity = Math.min(20, existing.quantity + quantity);
    else lines.push({ productId: product.id, size, color, quantity });
    setCart(lines);
    pixelTrack("AddToCart", { content_ids: [product.id], content_name: product.name, content_type: "product", contents: [{ id: product.id, quantity, item_price: product.price }], value: (product.price ?? 0) * quantity });
    setMessage({ error: false, text: "تمت الإضافة إلى السلة." });
  }

  return (
    <div className="sf-buy">
      {product.sizes.length > 0 && (
        <fieldset className="sf-options">
          <legend>المقاس</legend>
          {product.sizes.map((option) => (
            <button key={option} type="button" aria-pressed={size === option} onClick={() => setSize(option)}>{option}</button>
          ))}
        </fieldset>
      )}
      {product.colors.length > 0 && (
        <fieldset className="sf-options">
          <legend>اللون</legend>
          {product.colors.map((option) => (
            <button key={option} type="button" aria-pressed={color === option} onClick={() => setColor(option)}>{option}</button>
          ))}
        </fieldset>
      )}
      <div className="sf-qty" role="group" aria-label="الكمية">
        <button type="button" aria-label="إنقاص" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>−</button>
        <span>{quantity}</span>
        <button type="button" aria-label="زيادة" onClick={() => setQuantity((q) => Math.min(most, q + 1))}>+</button>
      </div>
      {product.stock !== null && product.stock <= 5 && <p className="sf-few">باقي {product.stock} {product.stock === 1 ? "قطعة" : "قطع"} فقط</p>}
      <button type="button" className="neutral-button sf-add" onClick={add}>أضف إلى السلة</button>
      {message && (
        <p className={message.error ? "neutral-error" : "sf-ok"} role={message.error ? "alert" : "status"}>
          {message.text} {!message.error && <Link href="/checkout">إتمام الطلب</Link>}
        </p>
      )}
    </div>
  );
}

type CheckoutProduct = Pick<ShopProduct, "id" | "name" | "price" | "images" | "categoryId" | "sizes" | "colors" | "soldOut" | "stock">;
type CheckoutSettings = { defaultShippingFee: number | null; shippingFees: Record<string, number>; freeShippingFrom: number | null; whatsapp: string };

function feeFor(settings: CheckoutSettings, governorate: string, subtotal: number) {
  if (settings.freeShippingFrom !== null && subtotal >= settings.freeShippingFrom) return 0;
  return settings.shippingFees[governorate] ?? settings.defaultShippingFee;
}

export function Checkout({ products, settings, governorates, offers = [] }: { products: CheckoutProduct[]; settings: CheckoutSettings; governorates: string[]; offers?: ShopOffer[] }) {
  const [cart, setCart] = useCart();
  const byId = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const [customer, setCustomer] = useState({ name: "", phone: "", governorate: "", area: "", address: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ number: number; total: number; discount?: number; shippingFee: number | null } | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // The cart lives in this browser: shown only after the page is running here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, []);

  const lines = cart.map((line) => ({ line, product: byId.get(line.productId) }));
  const valid = lines.filter((item): item is { line: CartLine; product: CheckoutProduct } => Boolean(item.product));
  const subtotal = valid.reduce((sum, { line, product }) => sum + product.price * line.quantity, 0);
  // Same rule as the server (lib/shop-marketing.ts): the server's total is the one that counts.
  const priced = valid.filter(({ product }) => !product.soldOut).map(({ line, product }) => ({ productId: product.id, price: product.price, quantity: line.quantity }));
  const deal = applyOffers(priced, offers);
  const toPay = subtotal - deal.discount;
  const fee = customer.governorate ? feeFor(settings, customer.governorate, toPay) : null;
  const nearly = offerProgress(priced, offers).filter((entry) => entry.pieces > 0 && entry.missing > 0);
  const suggested = cartSuggestions(priced, products, offers)
    .map((id) => byId.get(id))
    .filter((product): product is CheckoutProduct => Boolean(product));
  // Pixel: the cart was opened, once per distinct cart in this tab.
  const cartKey = valid.map(({ line }) => `${line.productId}:${line.quantity}`).join(",");
  useEffect(() => {
    if (!ready || !cartKey) return;
    pixelOnce(`checkout:${cartKey}`, () => pixelTrack("InitiateCheckout", { content_ids: cartKey.split(",").map((item) => item.split(":")[0]), content_type: "product", value: toPay }));
    // toPay follows the cart: the key is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cartKey]);
  const set = (name: keyof typeof customer) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setCustomer((current) => ({ ...current, [name]: event.target.value }));
  const change = (index: number, quantity: number) =>
    setCart(cart.flatMap((line, i) => (i !== index ? [line] : quantity <= 0 ? [] : [{ ...line, quantity: Math.min(20, byId.get(line.productId)?.stock ?? 20, quantity) }])));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/shop/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: valid.map(({ line }) => line), customer }) });
      const data = (await response.json().catch(() => null)) as { success?: boolean; order?: { number: number; total: number; discount?: number; shippingFee: number | null }; error?: { message?: string } } | null;
      if (!response.ok || !data?.success || !data.order) {
        setError(data?.error?.message ?? "تعذر إرسال الطلب. يرجى المحاولة مرة أخرى.");
      } else {
        const order = data.order;
        pixelOnce(`lead:${order.number}`, () => pixelTrack("Lead", { content_ids: valid.map(({ line }) => line.productId), content_type: "product", num_items: valid.reduce((sum, { line }) => sum + line.quantity, 0), value: order.total }, `order-${order.number}`));
        setDone(order);
        setCart([]);
      }
    } catch {
      setError("تعذر الاتصال. يرجى التحقق من الإنترنت والمحاولة مرة أخرى.");
    }
    setBusy(false);
  }

  if (done) {
    const wa = settings.whatsapp ? `https://wa.me/2${settings.whatsapp}?text=${encodeURIComponent(`طلب رقم ${done.number}`)}` : null;
    return (
      <section className="sf-card sf-done" role="status">
        <h1>تم استلام الطلب</h1>
        <p>رقم الطلب: <strong>{done.number}</strong></p>
        {Boolean(done.discount) && <p>خصم العروض: <strong>{money(done.discount ?? 0)}</strong></p>}
        <p>الإجمالي: <strong>{money(done.total)}</strong>{done.shippingFee === null && " + التوصيل (يُحدد عند التأكيد)"}</p>
        <p className="neutral-muted">سيتم التواصل معك لتأكيد الطلب.</p>
        <div className="platform-actions">
          {wa && <a className="neutral-button" href={wa} target="_blank" rel="noopener noreferrer">تواصل عبر واتساب</a>}
          <Link className="platform-secondary" href="/">العودة للمتجر</Link>
        </div>
      </section>
    );
  }

  if (!ready) return <p className="neutral-muted sf-empty">جارٍ التحميل…</p>;

  if (valid.length === 0) {
    return (
      <section className="sf-card sf-empty">
        <h1>السلة فارغة</h1>
        <Link className="neutral-button" href="/">تصفح المنتجات</Link>
      </section>
    );
  }

  return (
    <div className="sf-checkout">
      <section className="sf-card">
        <h1>السلة</h1>
        <ul className="sf-lines">
          {cart.map((line, index) => {
            const product = byId.get(line.productId);
            if (!product) return null;
            return (
              <li key={`${line.productId}|${line.size}|${line.color}`}>
                {product.images[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageUrl(product.images[0])} alt="" />
                ) : (
                  <div className="sf-no-photo" />
                )}
                <div>
                  <Link href={`/p/${product.id}`}><strong>{product.name}</strong></Link>
                  <span className="neutral-muted">{[line.size, line.color].filter(Boolean).join(" · ")}</span>
                  {product.soldOut && <span className="neutral-error">نفدت الكمية</span>}
                  <span>{money(product.price * line.quantity)}</span>
                </div>
                <div className="sf-qty" role="group" aria-label={`الكمية: ${product.name}`}>
                  <button type="button" aria-label="إنقاص" onClick={() => change(index, line.quantity - 1)}>−</button>
                  <span>{line.quantity}</span>
                  <button type="button" aria-label="زيادة" onClick={() => change(index, line.quantity + 1)}>+</button>
                </div>
              </li>
            );
          })}
        </ul>
        <dl className="sf-totals">
          <div><dt>المنتجات</dt><dd>{money(subtotal)}</dd></div>
          {deal.applied.map((item) => (
            <div key={item.offerId} className="sf-discount"><dt>{item.name}{item.groups > 1 ? ` (×${item.groups})` : ""}</dt><dd>− {money(item.discount)}</dd></div>
          ))}
          <div><dt>التوصيل</dt><dd>{!customer.governorate ? "حسب المحافظة" : fee === null ? "يُحدد عند التأكيد" : fee === 0 ? "مجاني" : money(fee)}</dd></div>
          <div className="sf-total"><dt>الإجمالي</dt><dd>{money(toPay + (fee ?? 0))}</dd></div>
        </dl>
        {nearly.map(({ offer, missing }) => (
          <p key={offer.id} className="sf-offer-note">ضيفي {missing === 1 ? "قطعة واحدة" : `${missing} قطع`} كمان{offer.productIds.length ? " من منتجات العرض" : ""} وتاخدي <strong>{offer.name}</strong>.</p>
        ))}
        {settings.freeShippingFrom !== null && toPay < settings.freeShippingFrom && <p className="neutral-muted">توصيل مجاني للطلبات من {money(settings.freeShippingFrom)}.</p>}
        {suggested.length > 0 && (
          <div className="sf-suggest">
            <h2>ممكن يعجبك كمان</h2>
            <ul>
              {suggested.map((product) => (
                <li key={product.id}>
                  <Link href={`/p/${product.id}`}>
                    {product.images[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={imageUrl(product.images[0])} alt="" loading="lazy" />
                    ) : (
                      <div className="sf-no-photo" />
                    )}
                    <strong>{product.name}</strong>
                    <span>{money(product.price)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <form className="sf-card neutral-form" onSubmit={submit}>
        <h2>بيانات التوصيل</h2>
        <label>الاسم<input required minLength={3} maxLength={80} autoComplete="name" value={customer.name} onChange={set("name")} /></label>
        <label>رقم الموبايل<input required inputMode="tel" dir="ltr" autoComplete="tel" placeholder="01xxxxxxxxx" value={customer.phone} onChange={set("phone")} /></label>
        <label>
          المحافظة
          <select required value={customer.governorate} onChange={set("governorate")}>
            <option value="">اختر المحافظة</option>
            {governorates.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label>المدينة / المنطقة<input required minLength={2} maxLength={80} autoComplete="address-level2" value={customer.area} onChange={set("area")} /></label>
        <label>العنوان بالتفصيل<textarea required minLength={8} maxLength={300} rows={2} autoComplete="street-address" value={customer.address} onChange={set("address")} /></label>
        <label>ملاحظات (اختياري)<textarea maxLength={500} rows={2} value={customer.notes} onChange={set("notes")} /></label>
        <p className="neutral-muted">الدفع عند الاستلام.</p>
        {error && <p className="neutral-error" role="alert">{error}</p>}
        <button type="submit" className="neutral-button" disabled={busy}>{busy ? "جارٍ الإرسال…" : "تأكيد الطلب"}</button>
      </form>
    </div>
  );
}
