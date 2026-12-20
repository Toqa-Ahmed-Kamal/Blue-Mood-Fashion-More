// The catalog and settings of a store other than Blue Mood (pure, tested). Blue Mood keeps its own catalog
// (lib/site-data.ts + custom-products); nothing here reads or changes it. Storage: lib/shop-store.ts.
//
//   settings     tagline, about, logo, contact numbers and links, delivery fees per governorate, policy
//   categories   the store's own sections (free names), in the order the owner puts them
//   products     name, description, section, price (and the price before a discount), photos, sizes, colours,
//                hidden / sold out
import { shippingGovernorates } from "./shipping-rates.ts";

export const IMAGE_ID = /^img-[a-z\d]{8,40}$/;
export const PRODUCT_ID = /^p-[a-z\d]{8,32}$/;
export const CATEGORY_ID = /^c-[a-z\d]{6,32}$/;

export const MAX_PRODUCTS = 500;
export const MAX_CATEGORIES = 30;
export const MAX_PRODUCT_IMAGES = 8;
export const MAX_OPTIONS = 20;
export const MAX_PRICE = 1_000_000;
/** Photos kept per store (≈ 600 KB each in Redis). */
export const MAX_STORE_IMAGES = 1_200;
export const MAX_IMAGE_BASE64 = 900_000;

/** A section of the shop; `description` is a short line shown under its title (absent when empty). */
export type ShopCategory = { id: string; name: string; description?: string };

export type ShopProduct = {
  id: string;
  name: string;
  description: string;
  categoryId: string | null;
  price: number;
  /** Price before the discount (shown crossed out); always above price, or null. */
  wasPrice: number | null;
  images: string[];
  sizes: string[];
  colors: string[];
  hidden: boolean;
  /** Marked by hand; a product whose stock reached 0 counts as sold out too (isSoldOut). */
  soldOut: boolean;
  /** Pieces left; null = not counted. Kept apart from the product (shop:stock) so orders can take from it safely. */
  stock: number | null;
  /** What one piece costs the store (never shown to customers); null = not entered. */
  cost: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ShopSettings = {
  tagline: string;
  about: string;
  logoImageId: string | null;
  whatsapp: string;
  phone: string;
  instagram: string;
  facebook: string;
  tiktok: string;
  /** Delivery fee for any governorate without its own fee; null = not set (confirmed with the customer). */
  defaultShippingFee: number | null;
  /** Governorate → its own fee (overrides the default). */
  shippingFees: Record<string, number>;
  /** Orders at or above this total ship free; null = never. */
  freeShippingFrom: number | null;
  policy: string;
  /** The store's own Meta (Facebook) Pixel ID: digits only; "" = none. */
  metaPixelId: string;
};

export const EMPTY_SETTINGS: ShopSettings = {
  tagline: "",
  about: "",
  logoImageId: null,
  whatsapp: "",
  phone: "",
  instagram: "",
  facebook: "",
  tiktok: "",
  defaultShippingFee: null,
  shippingFees: {},
  freeShippingFrom: null,
  policy: "",
  metaPixelId: "",
};

export const SHOP_GOVERNORATES: readonly string[] = shippingGovernorates;

type Fail = { error: string };
const fail = (error: string): Fail => ({ error });

const oneLine = (value: unknown, limit: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");
/** Keeps line breaks (at most two in a row), trims each line. */
const multiLine = (value: unknown, limit: number) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit) : "";

const randomPart = (now: number, random: number, digits: number) => `${now.toString(36)}${Math.floor(random * 36 ** digits).toString(36).padStart(digits, "0")}`;
export const newShopProductId = (now = Date.now(), random = Math.random()) => `p-${randomPart(now, random, 5)}`;
export const newShopCategoryId = (now = Date.now(), random = Math.random()) => `c-${randomPart(now, random, 4)}`;
export const newShopImageId = (now = Date.now(), random = Math.random()) => `img-${randomPart(now, random, 6)}`;
export const shopImagePath = (imageId: string) => `/api/product-images/${imageId}`;

/** Empty → null; otherwise a whole number of pounds within the limits, or an error. */
function money(value: unknown, label: string, { allowZero = false } = {}): { value: number | null } | Fail {
  if (value === null || value === undefined || value === "") return { value: null };
  const number = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(number) || number < 0 || (!allowZero && number === 0) || number > MAX_PRICE) return fail(`${label}: يلزم رقم صحيح${allowZero ? "" : " أكبر من صفر"}.`);
  return { value: Math.round(number) };
}

export const MAX_STOCK = 100_000;

/** Pieces in stock: empty → null (not counted), else a whole number from 0. */
function count(value: unknown): { value: number | null } | Fail {
  if (value === null || value === undefined || value === "") return { value: null };
  const number = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(number) || number < 0 || number > MAX_STOCK) return fail("الكمية المتاحة: يلزم رقم صحيح من 0 فأكثر.");
  return { value: number };
}

/** Sold out by hand, or nothing left in stock. */
export const isSoldOut = (product: Pick<ShopProduct, "soldOut" | "stock">) => product.soldOut || product.stock === 0;

/** Egyptian mobile (01xxxxxxxxx), Arabic or English digits, spaces / dashes / +20 allowed. "" stays "". */
export function cleanEgyptPhone(value: unknown): string | null {
  if (value === null || value === undefined) return "";
  const digits = String(value)
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[\s\-()]/g, "");
  if (!digits) return "";
  const local = digits.replace(/^(\+20|0020|20)(?=1)/, "0");
  return /^01[0125]\d{8}$/.test(local) ? local : null;
}

/** An https link, or "" (a bare address gets https:// added). */
export function cleanLink(value: unknown): string | null {
  const text = oneLine(value, 300);
  if (!text) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}

/** Sizes / colours: trimmed, no duplicates (case-insensitive), at most MAX_OPTIONS of 20 characters. */
export function cleanOptions(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,،\n]/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const text = oneLine(item, 20);
    const folded = text.toLowerCase();
    if (!text || seen.has(folded)) continue;
    seen.add(folded);
    out.push(text);
    if (out.length === MAX_OPTIONS) break;
  }
  return out;
}

export function sanitizeShopSettings(raw: unknown): { settings: ShopSettings } | Fail {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("بيانات الإعدادات ناقصة.");
  const value = raw as Record<string, unknown>;
  const whatsapp = cleanEgyptPhone(value.whatsapp);
  if (whatsapp === null) return fail("رقم الواتساب غير صحيح. يلزم رقم موبايل مصري من 11 رقمًا يبدأ بـ 01.");
  const phone = cleanEgyptPhone(value.phone);
  if (phone === null) return fail("رقم الهاتف غير صحيح. يلزم رقم موبايل مصري من 11 رقمًا يبدأ بـ 01.");
  const links: Record<"instagram" | "facebook" | "tiktok", string> = { instagram: "", facebook: "", tiktok: "" };
  for (const name of ["instagram", "facebook", "tiktok"] as const) {
    const link = cleanLink(value[name]);
    if (link === null) return fail("أحد روابط التواصل غير صحيح.");
    links[name] = link;
  }
  const logo = value.logoImageId === null || value.logoImageId === undefined || value.logoImageId === "" ? null : String(value.logoImageId);
  if (logo !== null && !IMAGE_ID.test(logo)) return fail("صورة الشعار غير صالحة.");
  const pixel = typeof value.metaPixelId === "string" || typeof value.metaPixelId === "number" ? String(value.metaPixelId).replace(/\s+/g, "") : "";
  if (pixel && !/^\d{5,20}$/.test(pixel)) return fail("رقم بيكسل فيسبوك أرقام بس (من 5 لـ 20 رقم).");
  const fee = money(value.defaultShippingFee, "سعر التوصيل", { allowZero: true });
  if ("error" in fee) return fee;
  const free = money(value.freeShippingFrom, "الشحن المجاني");
  if ("error" in free) return free;
  const shippingFees: Record<string, number> = {};
  const rawFees = typeof value.shippingFees === "object" && value.shippingFees !== null && !Array.isArray(value.shippingFees) ? (value.shippingFees as Record<string, unknown>) : {};
  for (const [governorate, rawFee] of Object.entries(rawFees)) {
    if (!SHOP_GOVERNORATES.includes(governorate)) continue;
    const checked = money(rawFee, `سعر التوصيل (${governorate})`, { allowZero: true });
    if ("error" in checked) return checked;
    if (checked.value !== null) shippingFees[governorate] = checked.value;
  }
  return {
    settings: {
      tagline: oneLine(value.tagline, 160),
      about: multiLine(value.about, 1500),
      logoImageId: logo,
      whatsapp,
      phone,
      ...links,
      defaultShippingFee: fee.value,
      shippingFees,
      freeShippingFrom: free.value,
      policy: multiLine(value.policy, 3000),
      metaPixelId: pixel,
    },
  };
}

/** Stored settings (trusted shape, but checked again; anything broken falls back to empty). */
export function parseShopSettings(raw: unknown): ShopSettings {
  const checked = sanitizeShopSettings(raw);
  return "settings" in checked ? checked.settings : { ...EMPTY_SETTINGS };
}

/** The whole list of sections, as the owner arranged it. New ones come without an ID and get one here. */
export function sanitizeCategories(raw: unknown, makeId: () => string = newShopCategoryId): { categories: ShopCategory[] } | Fail {
  if (!Array.isArray(raw)) return fail("قائمة الأقسام غير صالحة.");
  if (raw.length > MAX_CATEGORIES) return fail(`الحد الأقصى ${MAX_CATEGORIES} قسمًا.`);
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const categories: ShopCategory[] = [];
  for (const item of raw) {
    const value = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
    const name = oneLine(value.name, 40);
    if (name.length < 2) return fail("اسم القسم يلزم أن يكون حرفين على الأقل.");
    const folded = name.toLowerCase();
    if (seenNames.has(folded)) return fail(`القسم "${name}" مكرر.`);
    seenNames.add(folded);
    let id = typeof value.id === "string" && CATEGORY_ID.test(value.id) ? value.id : makeId();
    while (seenIds.has(id)) id = makeId();
    seenIds.add(id);
    const description = oneLine(value.description, 160);
    categories.push(description ? { id, name, description } : { id, name });
  }
  return { categories };
}

export function parseCategories(raw: unknown): ShopCategory[] {
  const checked = sanitizeCategories(raw, () => "");
  return "categories" in checked ? checked.categories.filter((category) => category.id) : [];
}

export type ShopProductInput = Omit<ShopProduct, "id" | "createdAt" | "updatedAt">;

/**
 * Product fields from the dashboard form. Category IDs not in the list become "no section".
 * Photo IDs are only checked for their form here; the route checks they were uploaded to this store.
 */
export function sanitizeShopProduct(raw: unknown, categories: readonly ShopCategory[]): { input: ShopProductInput } | Fail {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("بيانات المنتج ناقصة.");
  const value = raw as Record<string, unknown>;
  const name = oneLine(value.name, 120);
  if (name.length < 2) return fail("اسم المنتج يلزم أن يكون حرفين على الأقل.");
  const price = money(value.price, "السعر");
  if ("error" in price) return price;
  if (price.value === null) return fail("يلزم كتابة سعر المنتج.");
  const was = money(value.wasPrice, "السعر قبل الخصم");
  if ("error" in was) return was;
  if (was.value !== null && was.value <= price.value) return fail("السعر قبل الخصم يلزم أن يكون أكبر من السعر الحالي.");
  const rawImages = Array.isArray(value.images) ? value.images : [];
  const images = [...new Set(rawImages.map(String))];
  if (images.some((id) => !IMAGE_ID.test(id))) return fail("إحدى الصور غير صالحة.");
  if (images.length > MAX_PRODUCT_IMAGES) return fail(`الحد الأقصى ${MAX_PRODUCT_IMAGES} صور للمنتج.`);
  const stock = count(value.stock);
  if ("error" in stock) return stock;
  const cost = money(value.cost, "التكلفة");
  if ("error" in cost) return cost;
  const categoryId = typeof value.categoryId === "string" && categories.some((category) => category.id === value.categoryId) ? value.categoryId : null;
  return {
    input: {
      name,
      description: multiLine(value.description, 2000),
      categoryId,
      price: price.value,
      wasPrice: was.value,
      images,
      sizes: cleanOptions(value.sizes),
      colors: cleanOptions(value.colors),
      hidden: value.hidden === true,
      soldOut: value.soldOut === true,
      stock: stock.value,
      cost: cost.value,
    },
  };
}

/** A stored product, or null when it is not one. */
export function parseShopProduct(raw: unknown): ShopProduct | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || !PRODUCT_ID.test(value.id)) return null;
  // Categories are not known here: keep the stored ID as it is (an unknown one shows as "no section").
  const checked = sanitizeShopProduct({ ...value, categoryId: null }, []);
  if ("error" in checked) return null;
  const categoryId = typeof value.categoryId === "string" && CATEGORY_ID.test(value.categoryId) ? value.categoryId : null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : new Date(0).toISOString();
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : createdAt;
  return { id: value.id, ...checked.input, categoryId, createdAt, updatedAt };
}

/** Newest first. */
export const sortProducts = (products: ShopProduct[]) => [...products].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

/** Every photo a store still uses (its products' photos and its logo). */
export function usedImages(products: readonly ShopProduct[], settings: ShopSettings): Set<string> {
  const used = new Set<string>();
  for (const product of products) for (const id of product.images) used.add(id);
  if (settings.logoImageId) used.add(settings.logoImageId);
  return used;
}

/** Delivery fee for a governorate: its own fee, else the default, else null (to be confirmed). Free above the limit. */
export function shippingFeeFor(settings: ShopSettings, governorate: string, subtotal = 0): number | null {
  if (settings.freeShippingFrom !== null && subtotal >= settings.freeShippingFrom) return 0;
  return settings.shippingFees[governorate] ?? settings.defaultShippingFee;
}

/** JPEG / PNG / WebP from base64, by the file's first bytes (the declared type is not trusted). */
export function shopImageType(base64: unknown): "image/jpeg" | "image/png" | "image/webp" | null {
  if (typeof base64 !== "string" || base64.length < 100 || base64.length > MAX_IMAGE_BASE64 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) return null;
  const head = Buffer.from(base64.slice(0, 32), "base64");
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
