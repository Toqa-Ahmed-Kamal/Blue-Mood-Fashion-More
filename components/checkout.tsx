"use client";

import Image from "next/image";
import { isStoredPhoto } from "@/lib/custom-products";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Minus, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";

import { cartSuggestions } from "@/lib/cart-suggestions";
import { addCartItem, emptyCart, MAX_CART_OFFERS, MAX_ITEM_QUANTITY, removeCartBundle, removeCartOffer, resolveCart, setCartItemQuantity, type ResolvedCart } from "@/lib/cart";
import { readSavedCartRaw, updateCart, useCart } from "@/lib/cart-store";
import { formatEGP } from "@/lib/format";
import { currentVisitIds, readAttribution } from "@/lib/attribution-store";
import { takePendingJourney, trackCartRemove } from "@/lib/journey-tracker";
import { trackAddToCart, trackInitiateCheckout, trackLead } from "@/lib/meta-pixel";
import {
  buildWhatsAppOrderText,
  calculateOrderTotals,
  createWhatsAppUrl,
  egyptianMobile,
  normalizePhoneDigits,
  productLink,
} from "@/lib/order-flow";
import { UNSERVED_AREA_NOTE, findShippingRate, governorateShippingFee, isValidShippingArea, shippingAreasFor, shippingGovernorates, unservedAreasIn } from "@/lib/shipping-rates";
import { findProduct, isSoldOut, offerPrice, optionName, priceOf } from "@/lib/site-data";
import { SiteHeader } from "@/components/store-chrome";
import { MANUAL_CHANNELS, type ManualChannel } from "@/lib/manual-order";

type CustomerDetails = {
  name: string;
  phone: string;
  alternatePhone: string;
  governorate: string;
  area: string;
  address: string;
  notes: string;
};

type FieldErrors = Partial<Record<keyof CustomerDetails, string>>;

type OrderApiResponse = {
  success?: boolean;
  order?: { orderId: string; createdAt: string; subtotal: number; shippingCost: number | null; total: number | null };
  error?: { message?: string };
};

type PlacedOrder = { orderId: string; whatsAppUrl: string | null; total: number | null; manual?: boolean };

const emptyCustomer: CustomerDetails = {
  name: "",
  phone: "",
  alternatePhone: "",
  governorate: "",
  area: "",
  address: "",
  notes: "",
};


function validate(customer: CustomerDetails): FieldErrors {
  const errors: FieldErrors = {};
  const phone = normalizePhoneDigits(customer.phone);
  const alternate = normalizePhoneDigits(customer.alternatePhone);
  if (customer.name.trim().length < 2) errors.name = "اكتبي الاسم بالكامل.";
  if (!egyptianMobile(customer.phone)) errors.phone = phone.length === 0 ? "اكتبي رقم الموبايل." : "رقم الموبايل لازم يكون ١١ رقم ويبدأ بـ 01، زي 01012345678.";
  if (customer.alternatePhone.trim() && (alternate.length < 8 || alternate.length > 15)) errors.alternatePhone = "راجعي الرقم البديل أو سيبيه فاضي.";
  if (!customer.governorate) errors.governorate = "اختاري المحافظة.";
  if (customer.governorate && !isValidShippingArea(customer.governorate, customer.area)) {
    errors.area = shippingAreasFor(customer.governorate).length > 0 ? "اختاري المنطقة." : "اكتبي المدينة أو المنطقة.";
  }
  if (customer.address.trim().length < 5) errors.address = "اكتبي العنوان بالتفصيل (الشارع، رقم العمارة، الدور).";
  return errors;
}

export function Checkout() {
  const cart = useCart();
  const [customer, setCustomer] = useState<CustomerDetails>(emptyCustomer);
  const [showErrors, setShowErrors] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  // Direct WhatsApp link offered when the order could not be saved, so the sale is not lost.
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const attemptRef = useRef<{ submissionId: string; fingerprint: string } | null>(null);
  const checkoutTrackedRef = useRef(false);
  const cartKey = JSON.stringify(cart);
  const [soldOutNotice, setSoldOutNotice] = useState("");
  // "أوردر يدوي": offered only when this browser is signed in to the dashboard (orders section).
  const [admin, setAdmin] = useState<{ name: string } | null>(null);
  const [manual, setManual] = useState(true);
  const [channel, setChannel] = useState<ManualChannel | "">("");
  const [channelError, setChannelError] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/manual-order", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((result: { allowed?: boolean; name?: string } | null) => { if (live && result?.allowed) setAdmin({ name: result.name ?? "" }); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const isManual = Boolean(admin && manual);

  // A piece that sold out after it was put in the cart is taken out (the cart drops it on load), and
  // the customer is told which — read from the cart as it was saved, before that cleanup.
  useEffect(() => {
    const saved = readSavedCartRaw();
    const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
    // Each offer as saved (carts saved before held one `offer`).
    const savedOffers = Array.isArray(saved?.offers) ? saved.offers : saved?.offer ? [saved.offer] : [];
    const offerIds = savedOffers.flatMap((offer) => ids(offer?.productIds));
    const itemIds = ids(saved?.items?.map((item) => item?.productId));
    const offerGone = offerIds.some(isSoldOut);
    const goneItems = itemIds.filter(isSoldOut);
    if (!offerGone && goneItems.length === 0) return;
    const names = [...offerIds.filter(isSoldOut), ...goneItems].map((id) => findProduct(id)?.name ?? id);
    // Saves the cleaned cart, so the notice is shown once.
    updateCart((current) => ({
      offers: (current.offers ?? []).filter((offer) => !offer.productIds.some(isSoldOut)),
      items: current.items.filter((item) => !isSoldOut(item.productId)),
      bundles: current.bundles ?? [],
    }));
    // Telling the customer is the purpose of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSoldOutNotice(`للأسف نفدت الكمية من: ${names.join("، ")}، فاتشالت من السلة${offerGone ? " (ومعاها اختيارات العرض — اختاري موديل تاني من صفحة العرض)" : ""}.`);
  }, [cartKey]);

  // Meta Pixel InitiateCheckout: once per checkout visit, as soon as the saved cart has loaded.
  useEffect(() => {
    if (checkoutTrackedRef.current) return;
    const current = resolveCart(JSON.parse(cartKey));
    if ("error" in current) return;
    checkoutTrackedRef.current = true;
    trackInitiateCheckout(current.cart, cartKey);
  }, [cartKey]);

  if (placed) return <OrderPlaced order={placed} />;

  const resolved = resolveCart(cart);
  const errors = validate(customer);
  // The fee is known as soon as the governorate is picked (one price per governorate).
  const shippingRate = findShippingRate(customer.governorate, customer.area || "*");
  const shippingFee = shippingRate?.fee ?? null;
  const unservedArea = shippingRate?.unserved ?? null;

  function update(field: keyof CustomerDetails, value: string) {
    setCustomer((current) => ({ ...current, [field]: value, ...(field === "governorate" ? { area: "" } : {}) }));
    setSubmitError("");
    setFallbackUrl(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || "error" in resolved) return;
    if (isManual && !channel) {
      setChannelError(true);
      event.currentTarget.ownerDocument.getElementById("manual-channel")?.focus();
      return;
    }
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      const firstInvalid = event.currentTarget.querySelector<HTMLElement>("[aria-invalid='true']");
      firstInvalid?.focus();
      return;
    }

    // The courier and WhatsApp get the number in one clean form (01xxxxxxxxx).
    const snapshot = { ...customer, phone: egyptianMobile(customer.phone) ?? customer.phone };
    const requestBody = { cart, customer: snapshot, ...(isManual ? { manual: { channel } } : {}) };
    const fingerprint = JSON.stringify(requestBody);
    // Reuse the submission ID on retries of the same order so the server keeps the same order number.
    if (!attemptRef.current || attemptRef.current.fingerprint !== fingerprint) {
      attemptRef.current = { submissionId: newSubmissionId(), fingerprint };
    }

    const cartSnapshot = resolved.cart;
    const whatsAppUrlFor = (order: { reference: string; createdAt: string; subtotal: number; shipping: number | null; total: number | null }) => {
      try {
        return createWhatsAppUrl(buildWhatsAppOrderText({
          ...order,
          customer: snapshot,
          offers: cartSnapshot.offers.map((offer) => ({
            label: optionName(offer.option),
            price: offer.price,
            items: offer.products.map((product) => ({ name: product.name, category: product.category, maxWeightKg: product.maxWeightKg, link: productLink(window.location.origin, product.image) })),
          })),
          items: [
            ...cartSnapshot.items.map((line) => ({ name: line.product.name, quantity: line.quantity, unitPrice: line.unitPrice, link: productLink(window.location.origin, line.product.image) })),
            ...cartSnapshot.bundles.flatMap((entry) => entry.products.map((product, index) => ({ name: `${product.name} · ${entry.bundle.name}`, quantity: 1, unitPrice: entry.unitPrices[index], link: productLink(window.location.origin, product.image) }))),
          ],
        }));
      } catch {
        return null;
      }
    };
    const offerDirectWhatsApp = () => {
      const totalsNow = calculateOrderTotals(cartSnapshot.subtotal, shippingFee);
      setFallbackUrl(whatsAppUrlFor({
        reference: "لم يُسجل على الموقع",
        createdAt: new Date().toISOString(),
        subtotal: totalsNow.subtotal,
        shipping: totalsNow.shipping,
        total: totalsNow.total,
      }));
    };

    setIsSubmitting(true);
    setSubmitError("");
    setFallbackUrl(null);
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Journey steps not sent yet travel with the order, so its journey is complete.
        // A manual order carries none of the admin's own visit data.
        body: JSON.stringify(isManual ? { ...requestBody, submissionId: attemptRef.current.submissionId } : { ...requestBody, submissionId: attemptRef.current.submissionId, attribution: readAttribution(), visit: currentVisitIds(), journey: takePendingJourney() }),
      });
      const result = await response.json().catch(() => null) as OrderApiResponse | null;
      if (!response.ok || result?.success !== true || !result.order) {
        setSubmitError(result?.error?.message || "معرفناش نسجل الطلب دلوقتي. ابعتيه لنا على واتساب مباشرة، أو جربي تاني.");
        if (!isManual && (response.status >= 500 || !result)) offerDirectWhatsApp();
        return;
      }

      const order = result.order;
      const whatsAppUrl = whatsAppUrlFor({
        reference: order.orderId,
        createdAt: order.createdAt,
        subtotal: order.subtotal,
        shipping: order.shippingCost,
        total: order.total,
      });

      // A saved order is a Lead (not yet a sale): Purchase is reserved for orders confirmed with the customer.
      // A manual order is not one: the ads did not bring it.
      if (!isManual) trackLead(cartSnapshot, order);
      attemptRef.current = null;
      updateCart(() => emptyCart);
      setPlaced({ orderId: order.orderId, whatsAppUrl, total: order.total, manual: isManual });
      window.scrollTo({ top: 0 });
    } catch {
      setSubmitError("مفيش اتصال بالإنترنت أو السيرفر مش بيرد. جربي تاني، أو ابعتي الطلب على واتساب مباشرة.");
      offerDirectWhatsApp();
    } finally {
      setIsSubmitting(false);
    }
  }

  if ("error" in resolved) {
    return (
      <div className="store" dir="rtl">
        <SiteHeader />
        <main className="container empty-cart">
          <h1>السلة فاضية</h1>
          {soldOutNotice && <p className="sold-out-notice" role="status">{soldOutNotice}</p>}
          <p>ابدئي بعرض الشتاء أو اختاري بيجاما أو بلانكيت أو روب.</p>
          <div className="hero-actions">
            <Link href="/#offer" className="btn btn-primary btn-lg">عرض الشتاء <ArrowLeft size={18} /></Link>
            <Link href="/#pajamas" className="btn btn-outline btn-lg">كل المنتجات</Link>
          </div>
        </main>
      </div>
    );
  }

  const totals = calculateOrderTotals(resolved.cart.subtotal, shippingFee);
  const areaOptions = shippingAreasFor(customer.governorate);
  const fieldError = (field: keyof CustomerDetails) => showErrors ? errors[field] : undefined;
  // A few picks from the sections of what she chose, best sellers first (computed on render: products added from the
  // admin join the catalog when the page loads).
  const missingUpsells = "cart" in resolved ? cartSuggestions(resolved.cart) : cartSuggestions({ offers: [], items: [], bundles: [] });

  return (
    <div className="store" dir="rtl">
      <SiteHeader />
      <main className="container checkout">
        <Link href="/" className="back-link"><ChevronRight size={18} /> كمّلي تسوق</Link>
        <h1 className="checkout-title">إتمام الطلب</h1>

        <div className="checkout-grid">
          <div className="checkout-main">
            {soldOutNotice && <p className="sold-out-notice" role="status">{soldOutNotice}</p>}
            <CartLines cart={resolved.cart} disabled={isSubmitting} />

            {missingUpsells.length > 0 && (
              <section className="checkout-card upsell" aria-labelledby="upsell-title">
                <h2 id="upsell-title">ضيفي معاهم</h2>
                <div className="upsell-row">
                  {missingUpsells.map((product) => (
                    <div className="upsell-item" key={product.id}>
                      <div className="upsell-media"><Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt={product.imageAlt} fill sizes="120px" /></div>
                      <span className="upsell-name">{product.name}</span>
                      <button type="button" className="btn btn-outline btn-sm" disabled={isSubmitting} onClick={() => { updateCart((current) => addCartItem(current, product.id)); trackAddToCart(product); }}>
                        <Plus size={14} /> {formatEGP(priceOf(product)!)}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <form id="checkout-form" className="checkout-card" onSubmit={submit} noValidate>
              {admin && (
                <div className={`manual-order${manual ? " on" : ""}`}>
                  <label className="manual-order-toggle">
                    <input type="checkbox" checked={manual} onChange={(e) => { setManual(e.target.checked); setSubmitError(""); }} />
                    <span><strong>أوردر يدوي</strong> — بسجله لعميلة كلمتني{admin.name ? ` (داخلة باسم ${admin.name})` : ""}</span>
                  </label>
                  {manual && (
                    <label className="field manual-order-channel">
                      <span className="field-label">العميلة كلمتك منين؟</span>
                      <select id="manual-channel" value={channel} aria-invalid={channelError && !channel} onChange={(e) => { setChannel(e.target.value as ManualChannel | ""); setChannelError(false); }}>
                        <option value="">اختاري…</option>
                        {MANUAL_CHANNELS.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                      {channelError && !channel ? <span className="field-error">اختاري العميلة كلمتك منين.</span> : <span className="field-hint">الأوردر هيتسجل &quot;أوردر يدوي&quot; ومش هيتحسب على الإعلانات.</span>}
                    </label>
                  )}
                </div>
              )}
              <h2>{isManual ? "بيانات العميلة" : "بيانات التوصيل"}</h2>
              <div className="fields">
                <Field label="الاسم بالكامل" error={fieldError("name")}>
                  <input autoComplete="name" maxLength={120} value={customer.name} onChange={(e) => update("name", e.target.value)} aria-invalid={!!fieldError("name")} />
                </Field>
                <Field label="رقم الموبايل" error={fieldError("phone")} hint="هنكلمك عليه لتأكيد الطلب">
                  <input type="tel" dir="ltr" inputMode="tel" autoComplete="tel" maxLength={30} placeholder="01xxxxxxxxx" value={customer.phone} onChange={(e) => update("phone", e.target.value)} aria-invalid={!!fieldError("phone")} />
                </Field>
                <Field label="رقم تاني" optional error={fieldError("alternatePhone")}>
                  <input type="tel" dir="ltr" inputMode="tel" maxLength={30} value={customer.alternatePhone} onChange={(e) => update("alternatePhone", e.target.value)} aria-invalid={!!fieldError("alternatePhone")} />
                </Field>
                <Field label="المحافظة" error={fieldError("governorate")}>
                  <select value={customer.governorate} onChange={(e) => update("governorate", e.target.value)} aria-invalid={!!fieldError("governorate")}>
                    <option value="">اختاري المحافظة</option>
                    {shippingGovernorates.map((governorate) => {
                      const fee = governorateShippingFee(governorate);
                      return <option key={governorate} value={governorate}>{governorate}{fee !== null ? ` — شحن ${fee} ج.م` : " — الشحن بيتأكد من خدمة العملاء"}</option>;
                    })}
                  </select>
                </Field>
                <Field label={areaOptions.length > 0 ? "المنطقة" : "المدينة / المنطقة"} error={fieldError("area")} wide>
                  {!customer.governorate ? (
                    <select disabled defaultValue=""><option value="">اختاري المحافظة الأول</option></select>
                  ) : areaOptions.length > 0 ? (
                    <select value={customer.area} onChange={(e) => update("area", e.target.value)} aria-invalid={!!fieldError("area")}>
                      <option value="">اختاري المنطقة</option>
                      {areaOptions.map((area) => {
                        const fee = findShippingRate(customer.governorate, area)?.fee;
                        return <option key={area} value={area}>{area}{fee != null ? ` — شحن ${fee} ج.م` : ""}</option>;
                      })}
                    </select>
                  ) : (
                    <input autoComplete="address-level2" maxLength={120} placeholder="مثلاً: المنصورة، طنطا، سموحة" value={customer.area} onChange={(e) => update("area", e.target.value)} aria-invalid={!!fieldError("area")} />
                  )}
                  {unservedArea ? (
                    <span className="shipping-unserved" role="status">{unservedArea}: {UNSERVED_AREA_NOTE}</span>
                  ) : customer.governorate && unservedAreasIn(customer.governorate).length > 0 && shippingFee !== null ? (
                    <span className="field-hint">مناطق غير مخدومة بالشحن العادي في المحافظة دي ({unservedAreasIn(customer.governorate).join("، ")}): سعر شحنها بيتأكد من خدمة العملاء.</span>
                  ) : null}
                </Field>
                <Field label="العنوان بالتفصيل" error={fieldError("address")} wide>
                  <textarea rows={3} maxLength={500} autoComplete="street-address" placeholder="الشارع، رقم العمارة، الدور، علامة مميزة" value={customer.address} onChange={(e) => update("address", e.target.value)} aria-invalid={!!fieldError("address")} />
                </Field>
                <Field label="ملاحظات" optional wide>
                  <textarea rows={2} maxLength={500} placeholder="مثلاً: ميعاد مناسب للتوصيل" value={customer.notes} onChange={(e) => update("notes", e.target.value)} />
                </Field>
              </div>
            </form>
          </div>

          <aside className="checkout-summary" aria-label="ملخص الحساب">
            <div className="checkout-card summary-card">
              <h2>الحساب</h2>
              <dl className="totals">
                {resolved.cart.offers.map((offer, index) => <div key={index}><dt>{optionName(offer.option)}</dt><dd>{formatEGP(offer.price)}</dd></div>)}
                {resolved.cart.bundles.length > 0 && <div><dt>العروض</dt><dd>{formatEGP(resolved.cart.bundlesTotal)}</dd></div>}
                {resolved.cart.items.length > 0 && <div><dt>القطع المنفردة</dt><dd>{formatEGP(resolved.cart.itemsTotal)}</dd></div>}
                <div>
                  <dt>الشحن</dt>
                  <dd>{!customer.governorate ? "اختاري المحافظة" : shippingFee === null ? (unservedArea ? "غير محدد · هيتأكد من خدمة العملاء" : "هيتأكد من خدمة العملاء") : formatEGP(shippingFee)}</dd>
                </div>
                <div className="grand-total">
                  <dt>الإجمالي</dt>
                  <dd>{formatEGP(totals.total ?? totals.subtotal)}{totals.total === null && <small> + الشحن</small>}</dd>
                </div>
              </dl>
              <p className="fine-print">سعر الشحن حسب المحافظة وبيظهر جنب اسمها. المناطق غير المخدومة بالشحن العادي (سيناء، الوادي الجديد، العين السخنة، المتايف العالي، حلايب وشلاتين، السلوم، صحراء القاهرة، هليوبوليس الجديدة، مرسى علم، العاصمة الإدارية، الواحات) سعر شحنها غير محدد وبيتأكد من خدمة العملاء. الدفع عند الاستلام.</p>
              {submitError && <p className="form-error" role="alert">{submitError}</p>}
              {fallbackUrl && (
                <a href={fallbackUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp btn-lg btn-block fallback-whatsapp">
                  ابعتي الطلب على واتساب مباشرة <ArrowLeft size={18} />
                </a>
              )}
              <button type="submit" form="checkout-form" className="btn btn-primary btn-lg btn-block" disabled={isSubmitting} aria-busy={isSubmitting}>
                {isSubmitting ? "بنسجل طلبك…" : <>{isManual ? "سجّلي الأوردر اليدوي" : "تأكيد الطلب"} <ArrowLeft size={18} /></>}
              </button>
              {!isManual && <p className="trust-note"><ShieldCheck size={16} /> بنسجل الطلب الأول، وبعدها بيفتحلك واتساب برسالة جاهزة تبعتيها.</p>}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}

function Field({ label, error, hint, optional, wide, children }: {
  label: string;
  error?: string;
  hint?: string;
  optional?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`field${wide ? " wide" : ""}${error ? " has-error" : ""}`}>
      <span className="field-label">{label}{optional && <small> (اختياري)</small>}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

function CartLines({ cart, disabled }: { cart: ResolvedCart; disabled: boolean }) {
  return (
    <section className="checkout-card" aria-labelledby="cart-title">
      <h2 id="cart-title">السلة</h2>

      {cart.offers.map((offer, index) => (
        <div className="cart-offer" key={index}>
          <div className="cart-offer-head">
            <div>
              <strong>{cart.offers.length > 1 && <>العرض {index + 1}: </>}{optionName(offer.option)}</strong>
              <span>{formatEGP(offer.price)}</span>
            </div>
            <div className="cart-offer-actions">
              <Link href={`/offer/${offer.option.id}?edit=${index}`} className="icon-text-btn"><Pencil size={15} /> تعديل</Link>
              <button type="button" className="icon-text-btn danger" disabled={disabled} onClick={() => { offer.products.forEach((product) => trackCartRemove(product.id)); updateCart((current) => removeCartOffer(current, index)); }}><Trash2 size={15} /> حذف</button>
            </div>
          </div>
          <ul className="cart-offer-items">
            {offer.products.map((product) => (
              <li key={product.id}>
                <span className="thumb"><Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt="" fill sizes="64px" /></span>
                <span>{product.name}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {cart.bundles.map((entry) => (
        <div className="cart-offer" key={entry.bundle.id}>
          <div className="cart-offer-head">
            <div>
              <strong>{entry.bundle.name}</strong>
              <span>{formatEGP(entry.bundle.price)}</span>
            </div>
            <div className="cart-offer-actions">
              {entry.bundle.kind === "pick" && <Link href={`/bundle/${entry.bundle.id}`} className="icon-text-btn"><Pencil size={15} /> تعديل</Link>}
              <button type="button" className="icon-text-btn danger" disabled={disabled} onClick={() => { entry.products.forEach((product) => trackCartRemove(product.id)); updateCart((current) => removeCartBundle(current, entry.bundle.id)); }}><Trash2 size={15} /> حذف</button>
            </div>
          </div>
          <ul className="cart-offer-items">
            {entry.products.map((product) => (
              <li key={product.id}>
                <span className="thumb"><Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt="" fill sizes="64px" /></span>
                <span>{product.name}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {cart.items.length > 0 && (
        <ul className="cart-lines">
          {cart.items.map((line) => (
            <li key={line.product.id}>
              <span className="thumb thumb-lg"><Image unoptimized={isStoredPhoto(line.product.image)} src={line.product.image} alt="" fill sizes="80px" /></span>
              <span className="line-info">
                <strong>{line.product.name}</strong>
                <small>{formatEGP(line.unitPrice)} للقطعة</small>
              </span>
              <span className="line-qty" role="group" aria-label={`كمية ${line.product.name}`}>
                <button type="button" disabled={disabled || line.quantity >= MAX_ITEM_QUANTITY} onClick={() => { updateCart((current) => setCartItemQuantity(current, line.product.id, line.quantity + 1)); trackAddToCart(line.product); }} aria-label="زيادة"><Plus size={14} /></button>
                <span>{line.quantity}</span>
                <button type="button" disabled={disabled} onClick={() => { updateCart((current) => setCartItemQuantity(current, line.product.id, line.quantity - 1)); trackCartRemove(line.product.id); }} aria-label={line.quantity === 1 ? "حذف" : "تقليل"}>
                  {line.quantity === 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                </button>
              </span>
              <strong className="line-total">{formatEGP(line.lineTotal)}</strong>
            </li>
          ))}
        </ul>
      )}

      {cart.offers.length === 0 ? (
        <Link href="/#offer" className="cart-offer-promo">
          ضيفي عرض الشتاء: ٤ قطع بـ {formatEGP(offerPrice())} <ArrowLeft size={16} />
        </Link>
      ) : cart.offers.length < MAX_CART_OFFERS && (
        <Link href="/#offer" className="cart-offer-promo">
          ضيفي عرض تاني <ArrowLeft size={16} />
        </Link>
      )}
    </section>
  );
}

function OrderPlaced({ order }: { order: PlacedOrder }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(order.orderId);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="store" dir="rtl">
      <SiteHeader />
      <main className="container placed">
        <span className="placed-icon"><Check size={34} strokeWidth={3} /></span>
        {order.manual ? <ManualPlaced orderId={order.orderId} copied={copied} onCopy={() => void copy()} /> : <>
        <h1>طلبك اتسجل!</h1>
        <p>فاضل خطوة أخيرة: افتحي واتساب ودوسي <strong>إرسال</strong> على الرسالة الجاهزة عشان نأكد معاكي.</p>

        <div className="order-number">
          <span>رقم الطلب</span>
          <strong dir="ltr">{order.orderId}</strong>
          <button type="button" className="icon-text-btn" onClick={() => void copy()}>
            {copied ? <><Check size={15} /> اتنسخ</> : <><Copy size={15} /> نسخ</>}
          </button>
        </div>

        {order.whatsAppUrl ? (
          <a href={order.whatsAppUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp btn-lg">
            افتحي واتساب وابعتي الطلب <ArrowLeft size={18} />
          </a>
        ) : (
          <p className="form-error">معرفناش نجهز رسالة واتساب. طلبك متسجل، ابعتيلنا رقم الطلب على واتساب.</p>
        )}
        <p className="fine-print">لو واتساب مفتحش، دوسي على الزرار تاني. الطلب مش هيتسجل مرتين.</p>
        <Link href="/" className="btn btn-outline">رجوع للمتجر</Link>
        </>}
      </main>
    </div>
  );
}

/** A UUID for the order attempt; works on older phones too (no crypto.randomUUID there). */
function newSubmissionId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let index = 0; index < 16; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** After a manual order: its number, and the way to the dashboard (no WhatsApp message to send). */
function ManualPlaced({ orderId, copied, onCopy }: { orderId: string; copied: boolean; onCopy: () => void }) {
  return (
    <>
      <h1>الأوردر اليدوي اتسجل</h1>
      <p>هتلاقيه في &quot;كل الأوردرات&quot; مستني تأكيد، ومكتوب عليه &quot;أوردر يدوي&quot;.</p>
      <div className="order-number">
        <span>رقم الطلب</span>
        <strong dir="ltr">{orderId}</strong>
        <button type="button" className="icon-text-btn" onClick={onCopy}>
          {copied ? <><Check size={15} /> اتنسخ</> : <><Copy size={15} /> نسخ</>}
        </button>
      </div>
      <a href="/admin" className="btn btn-primary btn-lg">افتحي الداشبورد <ArrowLeft size={18} /></a>
      <Link href="/" className="btn btn-outline">أوردر يدوي تاني</Link>
    </>
  );
}
