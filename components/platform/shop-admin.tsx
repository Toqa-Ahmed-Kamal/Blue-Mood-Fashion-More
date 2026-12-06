"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { photoToBase64 } from "@/lib/photo-resize";
import { isSoldOut, type ShopCategory, type ShopProduct, type ShopSettings } from "@/lib/shop";
import { ORDER_STATUSES, STATUS_LABELS, canAwaitReply, type OrderLine, type ShopCustomer, type ShopOrderStatus } from "@/lib/shop-orders";

// Dashboard screens of a store other than Blue Mood: products, sections and the store's settings.
// Texts are neutral (no store name, no gender).
const T = {
  tabs: { orders: "الطلبات", products: "المنتجات", categories: "الأقسام", money: "الحسابات", team: "الفريق", settings: "إعدادات المتجر" },
  loading: "جارٍ التحميل…",
  loadFailed: "تعذر تحميل بيانات المتجر.",
  retry: "إعادة المحاولة",
  save: "حفظ",
  saving: "جارٍ الحفظ…",
  saved: "تم الحفظ.",
  cancel: "إلغاء",
  close: "إغلاق",
  addProduct: "منتج جديد",
  editProduct: "تعديل المنتج",
  search: "بحث باسم المنتج",
  allCategories: "كل الأقسام",
  noCategory: "بدون قسم",
  noProducts: "لا توجد منتجات بعد. يمكن إضافة أول منتج من زر \"منتج جديد\".",
  noMatch: "لا توجد منتجات مطابقة.",
  productsCount: "{count} منتج",
  hidden: "مخفي",
  soldOut: "نفدت الكمية",
  noPhoto: "بدون صورة",
  edit: "تعديل",
  delete: "حذف",
  confirmDelete: "حذف المنتج \"{name}\"؟ لا يمكن التراجع.",
  name: "اسم المنتج",
  category: "القسم",
  price: "السعر (ج.م)",
  wasPrice: "السعر قبل الخصم (اختياري)",
  description: "الوصف",
  sizes: "المقاسات",
  sizesHint: "افصل بين المقاسات بفاصلة، مثل: S, M, L, XL",
  colors: "الألوان",
  colorsHint: "افصل بين الألوان بفاصلة، مثل: أسود, كحلي",
  photos: "الصور",
  photosHint: "حتى 8 صور. الصورة الأولى هي الصورة الرئيسية.",
  addPhotos: "إضافة صور",
  uploading: "جارٍ رفع الصور…",
  makeMain: "جعلها الرئيسية",
  removePhoto: "حذف الصورة",
  main: "الرئيسية",
  hideProduct: "إخفاء المنتج من المتجر",
  markSoldOut: "نفدت الكمية",
  photoFailed: "تعذر تجهيز الصورة. يرجى اختيار صورة أخرى.",
  tooManyPhotos: "الحد الأقصى 8 صور للمنتج.",
  categoriesIntro: "الأقسام تظهر في المتجر بنفس الترتيب هنا. حذف قسم لا يحذف منتجاته، بل تصبح بدون قسم.",
  categoryName: "اسم القسم",
  addCategory: "إضافة قسم",
  moveUp: "تحريك لأعلى",
  moveDown: "تحريك لأسفل",
  removeCategory: "حذف القسم",
  noCategories: "لا توجد أقسام بعد.",
  inCategory: "{count} منتج",
  saveCategories: "حفظ الأقسام",
  identity: "هوية المتجر",
  logo: "الشعار",
  uploadLogo: "رفع شعار",
  removeLogo: "حذف الشعار",
  tagline: "جملة تعريفية قصيرة",
  about: "نبذة عن المتجر",
  contact: "التواصل",
  whatsapp: "رقم الواتساب",
  phone: "رقم الهاتف",
  instagram: "رابط إنستجرام",
  facebook: "رابط فيسبوك",
  tiktok: "رابط تيك توك",
  shipping: "التوصيل",
  defaultFee: "سعر التوصيل العام (ج.م)",
  defaultFeeHint: "يُطبق على كل محافظة ليس لها سعر خاص. اتركه فارغًا إذا كان السعر يُحدد مع العميل.",
  freeFrom: "توصيل مجاني للطلبات من (ج.م)",
  freeFromHint: "اتركه فارغًا إذا لم يكن هناك توصيل مجاني.",
  governorateFees: "أسعار خاصة لبعض المحافظات",
  governorateFeesHint: "اترك الخانة فارغة لاستخدام السعر العام.",
  policy: "سياسة الاستبدال والاسترجاع",
  saveSettings: "حفظ الإعدادات",
  noPermission: "لا توجد صلاحية لهذا القسم.",
  staffOnly: "الشاشات المتاحة لهذه الصلاحية قيد التجهيز.",
  signedOut: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.",
} as const;

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
const imageUrl = (id: string) => `/api/product-images/${id}`;
const money = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

type ShopData = { settings: ShopSettings; categories: ShopCategory[]; products: ShopProduct[]; governorates: string[] };
type Tab = "orders" | "products" | "categories" | "money" | "team" | "settings";

async function send<T>(url: string, method: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await response.json().catch(() => null)) as (T & { success?: boolean; error?: { message?: string } }) | null;
    if (response.status === 401) return { ok: false, message: T.signedOut };
    if (!response.ok || !data?.success) return { ok: false, message: data?.error?.message ?? (response.status === 403 ? T.noPermission : "تعذر تنفيذ الطلب. يرجى المحاولة مرة أخرى.") };
    return { ok: true, data };
  } catch {
    return { ok: false, message: "تعذر الاتصال. يرجى التحقق من الإنترنت والمحاولة مرة أخرى." };
  }
}

/** Resizes a chosen photo in the browser and uploads it; returns its ID. */
async function uploadPhoto(file: File): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  let data: string;
  try {
    data = await photoToBase64(file);
  } catch {
    return { ok: false, message: T.photoFailed };
  }
  const result = await send<{ imageId: string }>("/api/admin/shop/images", "POST", { data });
  return result.ok ? { ok: true, id: result.data.imageId } : result;
}

type Can = { orders: boolean; catalog: boolean; money: boolean; team: boolean; settings: boolean };

export function ShopAdmin({ can }: { can: Can }) {
  const { orders: canOrders, catalog: canCatalog, settings: canSettings } = can;
  const tabs = useMemo(
    () =>
      [
        ...(can.orders ? (["orders"] as const) : []),
        ...(can.catalog ? (["products", "categories"] as const) : []),
        ...(can.money ? (["money"] as const) : []),
        ...(can.team ? (["team"] as const) : []),
        ...(can.settings ? (["settings"] as const) : []),
      ] as Tab[],
    [can.orders, can.catalog, can.money, can.team, can.settings],
  );
  const needsShop = canCatalog || canSettings;
  const [tab, setTab] = useState<Tab>(tabs[0] ?? "products");
  const [data, setData] = useState<ShopData | null>(null);
  const [error, setError] = useState("");
  const [newCount, setNewCount] = useState(0);

  useEffect(() => {
    if (!canOrders) return;
    let stopped = false;
    const check = async () => {
      const result = await send<{ newCount: number }>("/api/admin/shop/orders?only=count", "GET");
      if (!stopped && result.ok) setNewCount(result.data.newCount);
    };
    void check();
    const timer = window.setInterval(check, 60_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [canOrders]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = newCount > 0 ? `(${newCount}) ${base}` : base;
  }, [newCount]);

  const load = useCallback(async () => {
    setError("");
    const result = await send<ShopData>("/api/admin/shop", "GET");
    if (result.ok) setData(result.data);
    else setError(result.message || T.loadFailed);
  }, []);

  useEffect(() => {
    if (!needsShop) return;
    // Loads once when the screen opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, needsShop]);

  if (tabs.length === 0) return <p className="neutral-muted shop-empty">{T.staffOnly}</p>;

  return (
    <div className="shop-admin">
      <nav className="shop-tabs" role="tablist">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              setTab(id);
              // Orders change the stock: show the products as they are now.
              if (needsShop && (id === "products" || id === "categories" || id === "settings") && id !== tab) void load();
            }}
          >
            {T.tabs[id]}
            {id === "orders" && newCount > 0 && <span className="shop-tab-count" aria-label={`${newCount} طلب جديد`}>{newCount}</span>}
          </button>
        ))}
      </nav>
      {tab === "orders" && <OrdersTab onCount={setNewCount} />}
      {tab === "money" && <MoneyTab />}
      {tab === "team" && <TeamTab />}
      {(tab === "products" || tab === "categories" || tab === "settings") && error && !data && (
        <div className="platform-notice">
          <p className="neutral-error">{error}</p>
          <button type="button" className="platform-secondary" onClick={() => void load()}>{T.retry}</button>
        </div>
      )}
      {(tab === "products" || tab === "categories" || tab === "settings") && !data && !error && <p className="neutral-muted shop-empty">{T.loading}</p>}
      {data && tab === "products" && <ProductsTab data={data} setData={setData} />}
      {data && tab === "categories" && <CategoriesTab data={data} setData={setData} />}
      {data && tab === "settings" && <SettingsTab data={data} setData={setData} />}
    </div>
  );
}

type TabProps = { data: ShopData; setData: (update: (data: ShopData | null) => ShopData | null) => void };

// ── Products ─────────────────────────────────────────────────────────────────

function ProductsTab({ data, setData }: TabProps) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("");
  const [editing, setEditing] = useState<ShopProduct | "new" | null>(null);
  const [error, setError] = useState("");
  const categoryName = (id: string | null) => data.categories.find((category) => category.id === id)?.name ?? null;

  const shown = data.products.filter((product) => {
    if (section === "none" ? categoryName(product.categoryId) !== null : section && product.categoryId !== section) return false;
    return !query.trim() || product.name.toLowerCase().includes(query.trim().toLowerCase());
  });

  async function remove(product: ShopProduct) {
    if (!window.confirm(fill(T.confirmDelete, { name: product.name }))) return;
    setError("");
    const result = await send("/api/admin/shop/products/" + product.id, "DELETE");
    if (!result.ok) return setError(result.message);
    setData((current) => current && { ...current, products: current.products.filter((item) => item.id !== product.id) });
  }

  function saved(product: ShopProduct) {
    setData((current) => {
      if (!current) return current;
      const exists = current.products.some((item) => item.id === product.id);
      return { ...current, products: exists ? current.products.map((item) => (item.id === product.id ? product : item)) : [product, ...current.products] };
    });
    setEditing(null);
  }

  return (
    <section className="shop-section">
      <div className="platform-toolbar">
        <input type="search" placeholder={T.search} aria-label={T.search} value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label={T.category} value={section} onChange={(event) => setSection(event.target.value)}>
          <option value="">{T.allCategories}</option>
          {data.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          <option value="none">{T.noCategory}</option>
        </select>
        <button type="button" className="neutral-button" onClick={() => setEditing("new")}>{T.addProduct}</button>
      </div>
      <p className="neutral-muted">{fill(T.productsCount, { count: data.products.length })}</p>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {data.products.length === 0 ? (
        <p className="platform-empty">{T.noProducts}</p>
      ) : shown.length === 0 ? (
        <p className="platform-empty">{T.noMatch}</p>
      ) : (
        <ul className="shop-products">
          {shown.map((product) => (
            <li key={product.id} className="shop-product">
              {product.images[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl(product.images[0])} alt={product.name} loading="lazy" />
              ) : (
                <div className="shop-no-photo">{T.noPhoto}</div>
              )}
              <div className="shop-product-body">
                <strong>{product.name}</strong>
                <span className="shop-price">
                  {money(product.price)}
                  {product.wasPrice !== null && <s>{money(product.wasPrice)}</s>}
                </span>
                <span className="neutral-muted">{categoryName(product.categoryId) ?? T.noCategory}</span>
                <span className="shop-badges">
                  {product.hidden && <span className="platform-badge">{T.hidden}</span>}
                  {isSoldOut(product) && <span className="platform-badge platform-badge-suspended">{T.soldOut}</span>}
                  {product.stock !== null && <span className="platform-badge">المخزون: {product.stock}</span>}
                </span>
              </div>
              <div className="platform-actions">
                <button type="button" className="platform-secondary" onClick={() => setEditing(product)}>{T.edit}</button>
                <button type="button" className="platform-danger" onClick={() => void remove(product)}>{T.delete}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <ProductDialog product={editing === "new" ? null : editing} categories={data.categories} onClose={() => setEditing(null)} onSaved={saved} />}
    </section>
  );
}

function ProductDialog({ product, categories, onClose, onSaved }: { product: ShopProduct | null; categories: ShopCategory[]; onClose: () => void; onSaved: (product: ShopProduct) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(() => ({
    name: product?.name ?? "",
    categoryId: product?.categoryId && categories.some((category) => category.id === product.categoryId) ? product.categoryId : "",
    price: product ? String(product.price) : "",
    wasPrice: product?.wasPrice ? String(product.wasPrice) : "",
    description: product?.description ?? "",
    sizes: product?.sizes.join(", ") ?? "",
    colors: product?.colors.join(", ") ?? "",
    hidden: product?.hidden ?? false,
    soldOut: product?.soldOut ?? false,
    stock: product?.stock === null || product?.stock === undefined ? "" : String(product.stock),
    cost: product?.cost ? String(product.cost) : "",
  }));
  const initialStock = useRef(product?.stock === null || product?.stock === undefined ? "" : String(product.stock));
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [busy, setBusy] = useState<"" | "upload" | "save">("");
  const [error, setError] = useState("");

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const target = event.target;
    setForm((current) => ({ ...current, [name]: target instanceof HTMLInputElement && target.type === "checkbox" ? target.checked : target.value }));
  };

  async function addPhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    if (images.length + files.length > 8) return setError(T.tooManyPhotos);
    setError("");
    setBusy("upload");
    for (const file of Array.from(files)) {
      const result = await uploadPhoto(file);
      if (!result.ok) {
        setError(result.message);
        break;
      }
      setImages((current) => [...current, result.id]);
    }
    setBusy("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy("save");
    const body = { ...form, categoryId: form.categoryId || null, images, stockChanged: form.stock !== initialStock.current };
    const result = await send<{ product: ShopProduct }>(product ? `/api/admin/shop/products/${product.id}` : "/api/admin/shop/products", product ? "PUT" : "POST", body);
    setBusy("");
    if (!result.ok) return setError(result.message);
    onSaved(result.data.product);
  }

  return (
    <dialog ref={ref} className="shop-dialog" onClose={(event) => event.target === event.currentTarget && onClose()} aria-labelledby="shop-product-title">
      <form className="neutral-form" onSubmit={submit}>
        <h2 id="shop-product-title">{product ? T.editProduct : T.addProduct}</h2>
        <label>
          {T.name}
          <input required minLength={2} maxLength={120} value={form.name} onChange={set("name")} />
        </label>
        <div className="shop-row">
          <label>
            {T.price}
            <input required type="number" inputMode="numeric" min={1} step={1} value={form.price} onChange={set("price")} />
          </label>
          <label>
            {T.wasPrice}
            <input type="number" inputMode="numeric" min={1} step={1} value={form.wasPrice} onChange={set("wasPrice")} />
          </label>
        </div>
        <div className="shop-row">
          <label>
            الكمية المتاحة (اختياري)
            <input type="number" inputMode="numeric" min={0} step={1} value={form.stock} onChange={set("stock")} />
            <small className="neutral-muted">اتركها فارغة إذا كانت الكمية غير محدودة. تقل تلقائيًا مع كل طلب.</small>
          </label>
          <label>
            التكلفة للقطعة (اختياري)
            <input type="number" inputMode="numeric" min={1} step={1} value={form.cost} onChange={set("cost")} />
            <small className="neutral-muted">لحساب المكسب. لا تظهر للعملاء.</small>
          </label>
        </div>
        <label>
          {T.category}
          <select value={form.categoryId} onChange={set("categoryId")}>
            <option value="">{T.noCategory}</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <fieldset className="shop-photos">
          <legend>{T.photos}</legend>
          <small className="neutral-muted">{T.photosHint}</small>
          <ul>
            {images.map((id, index) => (
              <li key={id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl(id)} alt="" />
                {index === 0 ? (
                  <span className="shop-main-tag">{T.main}</span>
                ) : (
                  <button type="button" className="neutral-link" onClick={() => setImages((current) => [id, ...current.filter((item) => item !== id)])}>{T.makeMain}</button>
                )}
                <button type="button" className="neutral-link shop-remove" aria-label={T.removePhoto} onClick={() => setImages((current) => current.filter((item) => item !== id))}>{T.removePhoto}</button>
              </li>
            ))}
          </ul>
          {images.length < 8 && (
            <label className="platform-secondary shop-upload">
              {busy === "upload" ? T.uploading : T.addPhotos}
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={busy !== ""} onChange={(event) => { void addPhotos(event.target.files); event.target.value = ""; }} />
            </label>
          )}
        </fieldset>
        <label>
          {T.description}
          <textarea rows={4} maxLength={2000} value={form.description} onChange={set("description")} />
        </label>
        <label>
          {T.sizes}
          <input value={form.sizes} onChange={set("sizes")} />
          <small className="neutral-muted">{T.sizesHint}</small>
        </label>
        <label>
          {T.colors}
          <input value={form.colors} onChange={set("colors")} />
          <small className="neutral-muted">{T.colorsHint}</small>
        </label>
        <label className="shop-check">
          <input type="checkbox" checked={form.soldOut} onChange={set("soldOut")} />
          {T.markSoldOut}
        </label>
        <label className="shop-check">
          <input type="checkbox" checked={form.hidden} onChange={set("hidden")} />
          {T.hideProduct}
        </label>
        {error && <p className="neutral-error" role="alert">{error}</p>}
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy !== ""}>{busy === "save" ? T.saving : T.save}</button>
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>{T.cancel}</button>
        </div>
      </form>
    </dialog>
  );
}

// ── Sections ─────────────────────────────────────────────────────────────────

function CategoriesTab({ data, setData }: TabProps) {
  const [list, setList] = useState<{ key: string; id?: string; name: string }[]>(() => data.categories.map((category) => ({ key: category.id, id: category.id, name: category.name })));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of data.products) if (product.categoryId) map.set(product.categoryId, (map.get(product.categoryId) ?? 0) + 1);
    return map;
  }, [data.products]);

  const move = (index: number, by: number) =>
    setList((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      return next;
    });

  async function save() {
    setBusy(true);
    setMessage(null);
    const result = await send<{ categories: ShopCategory[] }>("/api/admin/shop/categories", "PUT", { categories: list.map(({ id, name }) => ({ id, name })) });
    setBusy(false);
    if (!result.ok) return setMessage({ error: true, text: result.message });
    setData((current) => current && { ...current, categories: result.data.categories });
    setList(result.data.categories.map((category) => ({ key: category.id, id: category.id, name: category.name })));
    setMessage({ error: false, text: T.saved });
  }

  return (
    <section className="shop-section platform-card">
      <p className="neutral-muted">{T.categoriesIntro}</p>
      {list.length === 0 && <p className="platform-empty">{T.noCategories}</p>}
      <ol className="shop-categories">
        {list.map((item, index) => (
          <li key={item.key}>
            <input aria-label={T.categoryName} maxLength={40} value={item.name} onChange={(event) => setList((current) => current.map((row) => (row.key === item.key ? { ...row, name: event.target.value } : row)))} />
            {item.id && <small className="neutral-muted">{fill(T.inCategory, { count: counts.get(item.id) ?? 0 })}</small>}
            <button type="button" className="platform-secondary" aria-label={T.moveUp} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="platform-secondary" aria-label={T.moveDown} disabled={index === list.length - 1} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="platform-danger" onClick={() => setList((current) => current.filter((row) => row.key !== item.key))}>{T.removeCategory}</button>
          </li>
        ))}
      </ol>
      <div className="platform-actions">
        <button type="button" className="platform-secondary" disabled={list.length >= 30} onClick={() => setList((current) => [...current, { key: `new-${Date.now()}-${current.length}`, name: "" }])}>{T.addCategory}</button>
        <button type="button" className="neutral-button" disabled={busy} onClick={() => void save()}>{busy ? T.saving : T.saveCategories}</button>
      </div>
      {message && <p className={message.error ? "neutral-error" : "shop-ok"} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </section>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────

function SettingsTab({ data, setData }: TabProps) {
  const initial = data.settings;
  const [form, setForm] = useState(() => ({
    tagline: initial.tagline,
    about: initial.about,
    whatsapp: initial.whatsapp,
    phone: initial.phone,
    instagram: initial.instagram,
    facebook: initial.facebook,
    tiktok: initial.tiktok,
    defaultShippingFee: initial.defaultShippingFee === null ? "" : String(initial.defaultShippingFee),
    freeShippingFrom: initial.freeShippingFrom === null ? "" : String(initial.freeShippingFrom),
    policy: initial.policy,
  }));
  const [fees, setFees] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial.shippingFees).map(([name, fee]) => [name, String(fee)])));
  const [logo, setLogo] = useState<string | null>(initial.logoImageId);
  const [busy, setBusy] = useState<"" | "upload" | "save">("");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [name]: event.target.value }));

  async function chooseLogo(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setBusy("upload");
    setMessage(null);
    const result = await uploadPhoto(file);
    setBusy("");
    if (!result.ok) return setMessage({ error: true, text: result.message });
    setLogo(result.id);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy("save");
    setMessage(null);
    const shippingFees = Object.fromEntries(Object.entries(fees).filter(([, fee]) => fee.trim() !== ""));
    const result = await send<{ settings: ShopSettings }>("/api/admin/shop/settings", "PUT", { ...form, shippingFees, logoImageId: logo });
    setBusy("");
    if (!result.ok) return setMessage({ error: true, text: result.message });
    const saved = result.data.settings;
    setData((current) => current && { ...current, settings: saved });
    // Show the values as they were stored (numbers and links cleaned).
    setForm((current) => ({ ...current, whatsapp: saved.whatsapp, phone: saved.phone, instagram: saved.instagram, facebook: saved.facebook, tiktok: saved.tiktok }));
    setMessage({ error: false, text: T.saved });
  }

  return (
    <form className="neutral-form shop-settings" onSubmit={submit}>
      <section className="platform-card">
        <h2>{T.identity}</h2>
        <div className="shop-logo">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl(logo)} alt={T.logo} />
          ) : (
            <div className="shop-no-photo">{T.logo}</div>
          )}
          <div className="platform-actions">
            <label className="platform-secondary shop-upload">
              {busy === "upload" ? T.uploading : T.uploadLogo}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy !== ""} onChange={(event) => { void chooseLogo(event.target.files); event.target.value = ""; }} />
            </label>
            {logo && <button type="button" className="platform-danger" onClick={() => setLogo(null)}>{T.removeLogo}</button>}
          </div>
        </div>
        <label>
          {T.tagline}
          <input maxLength={160} value={form.tagline} onChange={set("tagline")} />
        </label>
        <label>
          {T.about}
          <textarea rows={3} maxLength={1500} value={form.about} onChange={set("about")} />
        </label>
      </section>
      <section className="platform-card">
        <h2>{T.contact}</h2>
        <div className="platform-grid">
          <label>
            {T.whatsapp}
            <input inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" value={form.whatsapp} onChange={set("whatsapp")} />
          </label>
          <label>
            {T.phone}
            <input inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" value={form.phone} onChange={set("phone")} />
          </label>
          <label>
            {T.instagram}
            <input dir="ltr" inputMode="url" value={form.instagram} onChange={set("instagram")} />
          </label>
          <label>
            {T.facebook}
            <input dir="ltr" inputMode="url" value={form.facebook} onChange={set("facebook")} />
          </label>
          <label>
            {T.tiktok}
            <input dir="ltr" inputMode="url" value={form.tiktok} onChange={set("tiktok")} />
          </label>
        </div>
      </section>
      <section className="platform-card">
        <h2>{T.shipping}</h2>
        <div className="platform-grid">
          <label>
            {T.defaultFee}
            <input type="number" inputMode="numeric" min={0} step={1} value={form.defaultShippingFee} onChange={set("defaultShippingFee")} />
            <small className="neutral-muted">{T.defaultFeeHint}</small>
          </label>
          <label>
            {T.freeFrom}
            <input type="number" inputMode="numeric" min={1} step={1} value={form.freeShippingFrom} onChange={set("freeShippingFrom")} />
            <small className="neutral-muted">{T.freeFromHint}</small>
          </label>
        </div>
        <details className="shop-fees">
          <summary>{T.governorateFees}</summary>
          <small className="neutral-muted">{T.governorateFeesHint}</small>
          <div className="shop-fee-grid">
            {data.governorates.map((name) => (
              <label key={name}>
                {name}
                <input type="number" inputMode="numeric" min={0} step={1} placeholder={form.defaultShippingFee || "—"} value={fees[name] ?? ""} onChange={(event) => setFees((current) => ({ ...current, [name]: event.target.value }))} />
              </label>
            ))}
          </div>
        </details>
      </section>
      <section className="platform-card">
        <h2>{T.policy}</h2>
        <label>
          <span className="sr-only">{T.policy}</span>
          <textarea rows={5} maxLength={3000} value={form.policy} onChange={set("policy")} />
        </label>
      </section>
      {message && <p className={message.error ? "neutral-error" : "shop-ok"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      <div className="platform-actions">
        <button type="submit" className="neutral-button" disabled={busy !== ""}>{busy === "save" ? T.saving : T.saveSettings}</button>
      </div>
    </form>
  );
}

// ── Orders ───────────────────────────────────────────────────────────────────

type AdminOrder = { number: number; createdAt: string; updatedAt: string; status: ShopOrderStatus; lines: OrderLine[]; subtotal: number; shippingFee: number | null; total: number; governorate: string; note?: string; awaitingReplyAt?: string; customer: ShopCustomer | null };
const orderDate = (iso: string) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

type ProductChoice = { id: string; name: string; price: number; sizes: string[]; colors: string[]; stock: number | null; soldOut: boolean };

function OrdersTab({ onCount }: { onCount: (count: number) => void }) {
  const [orders, setOrders] = useState<AdminOrder[] | null>(null);
  const [choices, setChoices] = useState<{ products: ProductChoice[]; governorates: string[] }>({ products: [], governorates: [] });
  const [editing, setEditing] = useState<AdminOrder | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<ShopOrderStatus | "" | "awaiting">("");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setError("");
    const result = await send<{ orders: AdminOrder[]; newCount: number; products: ProductChoice[]; governorates: string[] }>("/api/admin/shop/orders", "GET");
    if (result.ok) {
      setOrders(result.data.orders);
      setChoices({ products: result.data.products, governorates: result.data.governorates });
      onCount(result.data.newCount);
    } else setError(result.message);
  }, [onCount]);

  useEffect(() => {
    // Loads once when the tab opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function change(order: AdminOrder, next: ShopOrderStatus) {
    setError("");
    const result = await send<{ order: AdminOrder }>(`/api/admin/shop/orders/${order.number}`, "PATCH", { status: next });
    if (!result.ok) return setError(result.message);
    replace(result.data.order);
    // Stock changed (cancel / undo): refresh the product list the edit window uses, and the count.
    void load();
  }

  async function awaiting(order: AdminOrder, on: boolean) {
    setError("");
    const result = await send<{ order: AdminOrder }>(`/api/admin/shop/orders/${order.number}`, "PATCH", { awaitingReply: on });
    if (!result.ok) return setError(result.message);
    // Keep the lines' costs already shown (this answer leaves them out).
    setOrders((current) => current && current.map((item) => (item.number === order.number ? { ...item, awaitingReplyAt: result.data.order.awaitingReplyAt } : item)));
  }

  function replace(order: AdminOrder) {
    setOrders((current) => current && current.map((item) => (item.number === order.number ? order : item)));
  }

  if (!orders) {
    return error ? (
      <div className="platform-notice">
        <p className="neutral-error">{error}</p>
        <button type="button" className="platform-secondary" onClick={() => void load()}>{T.retry}</button>
      </div>
    ) : (
      <p className="neutral-muted shop-empty">{T.loading}</p>
    );
  }

  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
  const needle = query.trim().toLowerCase();
  const waitingReply = orders.filter((order) => order.awaitingReplyAt && canAwaitReply(order.status)).length;
  const shown = orders.filter((order) => (!status || (status === "awaiting" ? Boolean(order.awaitingReplyAt) && canAwaitReply(order.status) : order.status === status)) && (!needle || String(order.number).includes(needle) || order.customer?.name.toLowerCase().includes(needle) || order.customer?.phone.includes(needle)));

  return (
    <section className="shop-section">
      <div className="platform-toolbar">
        <input type="search" placeholder="بحث برقم الطلب أو الاسم أو الموبايل" aria-label="بحث في الطلبات" value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="platform-secondary" onClick={() => void load()}>تحديث</button>
      </div>
      <div className="shop-status-filter" role="group" aria-label="حالة الطلب">
        <button type="button" aria-pressed={status === ""} onClick={() => setStatus("")}>الكل ({orders.length})</button>
        {ORDER_STATUSES.map((item) => (
          <button key={item} type="button" aria-pressed={status === item} onClick={() => setStatus(item)}>{STATUS_LABELS[item]} ({counts.get(item) ?? 0})</button>
        ))}
        <button type="button" aria-pressed={status === "awaiting"} onClick={() => setStatus("awaiting")}>بانتظار رد العميل ({waitingReply})</button>
      </div>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {orders.length === 0 ? (
        <p className="platform-empty">لا توجد طلبات بعد. تظهر هنا الطلبات التي يرسلها العملاء من صفحة المتجر.</p>
      ) : shown.length === 0 ? (
        <p className="platform-empty">لا توجد طلبات مطابقة.</p>
      ) : (
        <ul className="shop-orders">
          {shown.map((order) => {
            const customer = order.customer;
            const wa = customer ? `https://wa.me/2${customer.phone}?text=${encodeURIComponent(`بخصوص الطلب رقم ${order.number}`)}` : null;
            const options = (line: OrderLine) => [line.size, line.color].filter(Boolean).join(" · ");
            return (
              <li key={order.number} className={`shop-order shop-order-${order.status}`}>
                <div className="shop-order-head">
                  <strong>طلب رقم {order.number}</strong>
                  <span className="neutral-muted">{orderDate(order.createdAt)}</span>
                  {order.awaitingReplyAt && canAwaitReply(order.status) && <span className="shop-awaiting" title={orderDate(order.awaitingReplyAt)}>تم الاتصال، بانتظار الرد</span>}
                  {canAwaitReply(order.status) && (
                    <button type="button" className="platform-secondary" aria-pressed={Boolean(order.awaitingReplyAt)} onClick={() => void awaiting(order, !order.awaitingReplyAt)} title="تُزال العلامة تلقائيًا عند تغيير حالة الطلب.">
                      {order.awaitingReplyAt ? "إزالة علامة الانتظار" : "تم الاتصال، بانتظار الرد"}
                    </button>
                  )}
                  <button type="button" className="platform-secondary" onClick={() => setEditing(order)}>تعديل</button>
                  <select aria-label={`حالة الطلب ${order.number}`} value={order.status} onChange={(event) => void change(order, event.target.value as ShopOrderStatus)}>
                    {ORDER_STATUSES.map((item) => <option key={item} value={item}>{STATUS_LABELS[item]}</option>)}
                  </select>
                </div>
                {customer ? (
                  <div className="shop-order-customer">
                    <strong>{customer.name}</strong>
                    <span>
                      <a href={`tel:${customer.phone}`} dir="ltr">{customer.phone}</a>
                      {wa && <> · <a href={wa} target="_blank" rel="noopener noreferrer">واتساب</a></>}
                    </span>
                    <span>{customer.governorate} – {customer.area}</span>
                    <span>{customer.address}</span>
                    {customer.notes && <span className="neutral-muted">ملاحظات: {customer.notes}</span>}
                  </div>
                ) : (
                  <p className="neutral-error">تعذر فتح بيانات العميل.</p>
                )}
                <ul className="shop-order-lines">
                  {order.lines.map((line) => (
                    <li key={`${line.productId}|${line.size}|${line.color}`}>
                      <span>{line.name}{options(line) && ` (${options(line)})`}</span>
                      <span>{line.quantity} × {money(line.price)}</span>
                    </li>
                  ))}
                </ul>
                {order.note && <p className="shop-order-note">ملاحظة داخلية: {order.note}</p>}
                <div className="shop-order-total">
                  <span>التوصيل: {order.shippingFee === null ? "يُحدد مع العميل" : order.shippingFee === 0 ? "مجاني" : money(order.shippingFee)}</span>
                  <strong>الإجمالي: {money(order.total)}</strong>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <OrderEditDialog
          order={editing}
          products={choices.products}
          governorates={choices.governorates}
          onClose={() => setEditing(null)}
          onSaved={(order) => {
            replace(order);
            setEditing(null);
            void load();
          }}
        />
      )}
    </section>
  );
}

type EditLine = { productId: string; size: string; color: string; quantity: number; name: string; price: number };

function OrderEditDialog({ order, products, governorates, onClose, onSaved }: { order: AdminOrder; products: ProductChoice[]; governorates: string[]; onClose: () => void; onSaved: (order: AdminOrder) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [lines, setLines] = useState<EditLine[]>(() => order.lines.map((line) => ({ productId: line.productId, size: line.size, color: line.color, quantity: line.quantity, name: line.name, price: line.price })));
  const [customer, setCustomer] = useState<ShopCustomer>(() => order.customer ?? { name: "", phone: "", governorate: order.governorate, area: "", address: "", notes: "" });
  const [fee, setFee] = useState(order.shippingFee === null ? "" : String(order.shippingFee));
  const [note, setNote] = useState(order.note ?? "");
  const [adding, setAdding] = useState({ productId: "", size: "", color: "", quantity: "1" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const picked = products.find((product) => product.id === adding.productId);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const setField = (name: keyof ShopCustomer) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setCustomer((current) => ({ ...current, [name]: event.target.value }));

  function add() {
    if (!picked) return;
    if (picked.sizes.length && !adding.size) return setError("يرجى اختيار المقاس.");
    if (picked.colors.length && !adding.color) return setError("يرجى اختيار اللون.");
    const quantity = Math.max(1, Math.min(20, Math.floor(Number(adding.quantity)) || 1));
    setError("");
    setLines((current) => {
      const same = current.find((line) => line.productId === picked.id && line.size === adding.size && line.color === adding.color);
      if (same) return current.map((line) => (line === same ? { ...line, quantity: Math.min(20, line.quantity + quantity) } : line));
      return [...current, { productId: picked.id, size: adding.size, color: adding.color, quantity, name: picked.name, price: picked.price }];
    });
    setAdding({ productId: "", size: "", color: "", quantity: "1" });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await send<{ order: AdminOrder }>(`/api/admin/shop/orders/${order.number}`, "PUT", { lines: lines.map(({ productId, size, color, quantity }) => ({ productId, size, color, quantity })), customer, shippingFee: fee, note });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(result.data.order);
  }

  return (
    <dialog ref={ref} className="shop-dialog" onClose={(event) => event.target === event.currentTarget && onClose()} aria-labelledby="shop-order-edit-title">
      <form className="neutral-form" onSubmit={submit}>
        <h2 id="shop-order-edit-title">تعديل الطلب رقم {order.number}</h2>
        <fieldset className="shop-photos">
          <legend>المنتجات</legend>
          <ul className="shop-edit-lines">
            {lines.map((line, index) => (
              <li key={`${line.productId}|${line.size}|${line.color}`}>
                <span>{line.name}{(line.size || line.color) && ` (${[line.size, line.color].filter(Boolean).join(" · ")})`} · {money(line.price)}</span>
                <span className="sf-qty" role="group" aria-label={`الكمية: ${line.name}`}>
                  <button type="button" aria-label="إنقاص" onClick={() => setLines((current) => current.map((item, i) => (i === index ? { ...item, quantity: Math.max(1, item.quantity - 1) } : item)))}>−</button>
                  <span>{line.quantity}</span>
                  <button type="button" aria-label="زيادة" onClick={() => setLines((current) => current.map((item, i) => (i === index ? { ...item, quantity: Math.min(20, item.quantity + 1) } : item)))}>+</button>
                </span>
                <button type="button" className="neutral-link shop-remove" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>حذف</button>
              </li>
            ))}
          </ul>
          <div className="shop-add-line">
            <select aria-label="إضافة منتج" value={adding.productId} onChange={(event) => setAdding({ productId: event.target.value, size: "", color: "", quantity: "1" })}>
              <option value="">إضافة منتج…</option>
              {products.map((product) => (
                <option key={product.id} value={product.id} disabled={product.soldOut}>{product.name} · {money(product.price)}{product.soldOut ? " (نفدت الكمية)" : product.stock !== null ? ` (المتاح ${product.stock})` : ""}</option>
              ))}
            </select>
            {picked && picked.sizes.length > 0 && (
              <select aria-label="المقاس" value={adding.size} onChange={(event) => setAdding((current) => ({ ...current, size: event.target.value }))}>
                <option value="">المقاس</option>
                {picked.sizes.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            )}
            {picked && picked.colors.length > 0 && (
              <select aria-label="اللون" value={adding.color} onChange={(event) => setAdding((current) => ({ ...current, color: event.target.value }))}>
                <option value="">اللون</option>
                {picked.colors.map((color) => <option key={color} value={color}>{color}</option>)}
              </select>
            )}
            {picked && <input aria-label="الكمية" type="number" min={1} max={20} value={adding.quantity} onChange={(event) => setAdding((current) => ({ ...current, quantity: event.target.value }))} />}
            {picked && <button type="button" className="platform-secondary" onClick={add}>إضافة</button>}
          </div>
        </fieldset>
        <div className="shop-row">
          <label>الاسم<input required value={customer.name} onChange={setField("name")} /></label>
          <label>رقم الموبايل<input required dir="ltr" inputMode="tel" value={customer.phone} onChange={setField("phone")} /></label>
          <label>
            المحافظة
            <select required value={customer.governorate} onChange={setField("governorate")}>
              <option value="">اختر المحافظة</option>
              {governorates.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>المدينة / المنطقة<input required value={customer.area} onChange={setField("area")} /></label>
        </div>
        <label>العنوان بالتفصيل<textarea required rows={2} value={customer.address} onChange={setField("address")} /></label>
        <label>ملاحظات العميل<input value={customer.notes} onChange={setField("notes")} /></label>
        <div className="shop-row">
          <label>
            سعر التوصيل (ج.م)
            <input type="number" min={0} step={1} value={fee} onChange={(event) => setFee(event.target.value)} />
            <small className="neutral-muted">اتركه فارغًا إذا لم يُحدد بعد.</small>
          </label>
          <label>
            ملاحظة داخلية
            <input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
            <small className="neutral-muted">لا تظهر للعميل.</small>
          </label>
        </div>
        <p className="shop-order-total"><span>المنتجات: {money(subtotal)}</span><strong>الإجمالي: {money(subtotal + (Number(fee) || 0))}</strong></p>
        {error && <p className="neutral-error" role="alert">{error}</p>}
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy}>{busy ? T.saving : "حفظ التعديل"}</button>
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>{T.cancel}</button>
        </div>
      </form>
    </dialog>
  );
}

// ── Money ────────────────────────────────────────────────────────────────────

type MoneyReportView = {
  from: string;
  to: string;
  orders: Record<ShopOrderStatus, number>;
  sold: { orders: number; pieces: number; revenue: number; delivery: number };
  waiting: { orders: number; revenue: number };
  cost: number;
  linesWithoutCost: number;
  gross: number;
  expenses: number;
  net: number;
  topProducts: { productId: string; name: string; pieces: number; revenue: number }[];
};
type Expense = { id: string; date: string; name: string; amount: number };

const todayCairo = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
function presetRange(preset: "this" | "last" | "30"): { from: string; to: string } {
  const today = todayCairo();
  const [year, month] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (preset === "this") return { from: `${year}-${pad(month)}-01`, to: today };
  if (preset === "last") {
    const y = month === 1 ? year - 1 : year;
    const m = month === 1 ? 12 : month - 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
  }
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from: start, to: today };
}

function MoneyTab() {
  const [range, setRange] = useState(() => presetRange("this"));
  const [report, setReport] = useState<MoneyReportView | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", amount: "", date: todayCairo() });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (from: string, to: string) => {
    setError("");
    const result = await send<{ report: MoneyReportView; expenses: Expense[] }>(`/api/admin/shop/money?from=${from}&to=${to}`, "GET");
    if (!result.ok) return setError(result.message);
    setReport(result.data.report);
    setExpenses(result.data.expenses);
  }, []);

  useEffect(() => {
    // Loads when the period changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(range.from, range.to);
  }, [load, range.from, range.to]);

  async function addExpense(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await send("/api/admin/shop/money/expenses", "POST", form);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setForm((current) => ({ ...current, name: "", amount: "" }));
    void load(range.from, range.to);
  }

  async function removeExpense(expense: Expense) {
    if (!window.confirm(`حذف المصروف "${expense.name}"؟`)) return;
    const result = await send(`/api/admin/shop/money/expenses/${expense.id}`, "DELETE");
    if (!result.ok) return setError(result.message);
    void load(range.from, range.to);
  }

  return (
    <section className="shop-section">
      <div className="platform-toolbar shop-range">
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("this"))}>هذا الشهر</button>
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("last"))}>الشهر الماضي</button>
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("30"))}>آخر 30 يومًا</button>
        <label>من<input type="date" value={range.from} onChange={(event) => event.target.value && setRange((current) => ({ ...current, from: event.target.value }))} /></label>
        <label>إلى<input type="date" value={range.to} onChange={(event) => event.target.value && setRange((current) => ({ ...current, to: event.target.value }))} /></label>
      </div>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {!report ? (
        !error && <p className="neutral-muted shop-empty">{T.loading}</p>
      ) : (
        <>
          <div className="shop-kpis">
            <div><span>المبيعات</span><strong>{money(report.sold.revenue)}</strong><small>{report.sold.orders} طلب · {report.sold.pieces} قطعة</small></div>
            <div><span>تكلفة المنتجات</span><strong>{money(report.cost)}</strong>{report.linesWithoutCost > 0 && <small className="neutral-error">{report.linesWithoutCost} سطر بدون تكلفة</small>}</div>
            <div><span>المصروفات</span><strong>{money(report.expenses)}</strong></div>
            <div className={report.net < 0 ? "shop-kpi-loss" : "shop-kpi-gain"}><span>صافي المكسب</span><strong>{money(report.net)}</strong><small>قبل المصروفات: {money(report.gross)}</small></div>
          </div>
          <p className="neutral-muted shop-money-note">
            المبيعات = الطلبات المؤكدة والمشحونة والمُسلّمة. طلبات جديدة لم تُؤكد بعد: {report.waiting.orders} ({money(report.waiting.revenue)}).
            رسوم التوصيل المحصلة: {money(report.sold.delivery)} (غير محسوبة في المكسب). الملغي: {report.orders.cancelled}.
          </p>
          {report.topProducts.length > 0 && (
            <div className="platform-card">
              <h2>الأكثر مبيعًا في الفترة</h2>
              <table className="shop-table">
                <thead><tr><th>المنتج</th><th>القطع</th><th>المبيعات</th></tr></thead>
                <tbody>
                  {report.topProducts.map((item) => <tr key={item.productId}><td>{item.name}</td><td>{item.pieces}</td><td>{money(item.revenue)}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
          <div className="platform-card">
            <h2>المصروفات</h2>
            <form className="shop-expense-form" onSubmit={addExpense}>
              <input required aria-label="اسم المصروف" placeholder="اسم المصروف (إعلانات، تغليف…)" maxLength={80} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
              <input required aria-label="المبلغ" type="number" min={1} step={1} placeholder="المبلغ" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} />
              <input required aria-label="التاريخ" type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} />
              <button type="submit" className="neutral-button" disabled={busy}>{busy ? T.saving : "إضافة"}</button>
            </form>
            {expenses.length === 0 ? (
              <p className="neutral-muted">لا توجد مصروفات في هذه الفترة.</p>
            ) : (
              <table className="shop-table">
                <thead><tr><th>التاريخ</th><th>المصروف</th><th>المبلغ</th><th><span className="sr-only">حذف</span></th></tr></thead>
                <tbody>
                  {expenses.map((expense) => (
                    <tr key={expense.id}>
                      <td>{expense.date}</td>
                      <td>{expense.name}</td>
                      <td>{money(expense.amount)}</td>
                      <td><button type="button" className="neutral-link shop-remove" onClick={() => void removeExpense(expense)}>حذف</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </section>
  );
}

// ── Team ─────────────────────────────────────────────────────────────────────

type Member = { userId: string; name: string; email: string; role: "owner" | "admin" | "staff"; you: boolean };
const ROLE_LABELS = { owner: "مالك", admin: "مدير", staff: "موظف" } as const;

function TeamTab() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [seats, setSeats] = useState<{ used: number; limit: number | null }>({ used: 0, limit: null });
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", role: "staff" });
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string | null; email: string } | null>(null);

  const load = useCallback(async () => {
    const result = await send<{ members: Member[]; seats: { used: number; limit: number | null } }>("/api/admin/shop/team", "GET");
    if (!result.ok) return setError(result.message);
    setMembers(result.data.members);
    setSeats(result.data.seats);
  }, []);

  useEffect(() => {
    // Loads once when the tab opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setLink(null);
    const result = await send<{ setPasswordUrl: string | null }>("/api/admin/shop/team", "POST", form);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setLink({ url: result.data.setPasswordUrl, email: form.email });
    setForm({ name: "", email: "", role: "staff" });
    void load();
  }

  async function changeRole(member: Member, role: string) {
    setError("");
    const result = await send(`/api/admin/shop/team/${member.userId}`, "PATCH", { role });
    if (!result.ok) return setError(result.message);
    void load();
  }

  async function remove(member: Member) {
    if (!window.confirm(`إزالة ${member.name} من المتجر؟`)) return;
    setError("");
    const result = await send(`/api/admin/shop/team/${member.userId}`, "DELETE");
    if (!result.ok) return setError(result.message);
    void load();
  }

  return (
    <section className="shop-section">
      <div className="platform-card">
        <h2>إضافة عضو</h2>
        <p className="neutral-muted">المدير: كل الشاشات ما عدا الاشتراك. الموظف: الطلبات فقط.{seats.limit !== null && ` المستخدم ${seats.used} من ${seats.limit} حسب الباقة.`}</p>
        <form className="shop-expense-form" onSubmit={add}>
          <input required aria-label="الاسم" placeholder="الاسم" minLength={2} maxLength={80} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
          <input required aria-label="البريد الإلكتروني" type="email" dir="ltr" placeholder="البريد الإلكتروني" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} />
          <select aria-label="الصلاحية" value={form.role} onChange={(event) => setForm((current) => ({ ...current, role: event.target.value }))}>
            <option value="staff">موظف</option>
            <option value="admin">مدير</option>
          </select>
          <button type="submit" className="neutral-button" disabled={busy}>{busy ? T.saving : "إضافة"}</button>
        </form>
        {link && (
          <div className="platform-notice shop-link">
            {link.url ? (
              <>
                <p>تمت الإضافة. يرجى إرسال هذا الرابط إلى {link.email} لتعيين كلمة المرور. <strong>الرابط يظهر مرة واحدة فقط</strong> ويعمل لمدة 48 ساعة.</p>
                <input readOnly dir="ltr" value={link.url} onFocus={(event) => event.target.select()} aria-label="رابط تعيين كلمة المرور" />
                <button type="button" className="platform-secondary" onClick={() => void navigator.clipboard?.writeText(link.url ?? "")}>نسخ الرابط</button>
              </>
            ) : (
              <p>تمت الإضافة. {link.email} لديه حساب بالفعل، ويمكنه الدخول بنفس كلمة المرور.</p>
            )}
          </div>
        )}
      </div>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {!members ? (
        !error && <p className="neutral-muted shop-empty">{T.loading}</p>
      ) : (
        <table className="shop-table platform-card">
          <thead><tr><th>الاسم</th><th>البريد</th><th>الصلاحية</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.userId}>
                <td>{member.name}{member.you && " (أنت)"}</td>
                <td dir="ltr">{member.email}</td>
                <td>
                  {member.role === "owner" || member.you ? (
                    ROLE_LABELS[member.role]
                  ) : (
                    <select aria-label={`صلاحية ${member.name}`} value={member.role} onChange={(event) => void changeRole(member, event.target.value)}>
                      <option value="staff">موظف</option>
                      <option value="admin">مدير</option>
                    </select>
                  )}
                </td>
                <td>{member.role !== "owner" && !member.you && <button type="button" className="neutral-link shop-remove" onClick={() => void remove(member)}>إزالة</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
