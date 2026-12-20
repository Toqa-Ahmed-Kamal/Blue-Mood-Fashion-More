// Search and filters of the store's home page (pure functions, also used by the tests).
import { categoryInfo, hasWeightFit, isBigSize, isSoldOut, priceOf, type CatalogCategory, type CatalogProduct } from "./site-data.ts";

/** Same letters whatever the spelling: no tashkeel, one alef, ة = ه, ى = ي. */
export function normalizeArabic(text: string) {
  return text
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function words(text: string) {
  return normalizeArabic(text).split(" ").filter(Boolean);
}

/** A word without the "و" / "ب" / "ال" stuck before it ("ورمادي" → "رمادي", "بالأسود" → "اسود"). */
function stems(word: string) {
  const out = new Set([word]);
  for (const prefix of ["وال", "بال", "ال", "و", "ب"]) {
    if (word.startsWith(prefix) && word.length - prefix.length >= 3) out.add(word.slice(prefix.length));
  }
  return [...out];
}

// ── Colours: read from the piece's name (and description), whole words only ("لبني" is not "بني") ──
export const COLOURS = [
  { id: "black", label: "أسود", swatch: "#1d1d1f", words: ["اسود", "سوداء", "سودا", "سوده"] },
  { id: "white", label: "أبيض", swatch: "#ffffff", words: ["ابيض", "بيضاء", "بيضا", "بيضه"] },
  { id: "beige", label: "بيج وكريمي", swatch: "#e8d6bd", words: ["بيج", "كريمي", "كاميل", "سيمون"] },
  { id: "brown", label: "بني", swatch: "#7a4b2a", words: ["بني", "شوكولاته", "بنيه"] },
  { id: "grey", label: "رمادي", swatch: "#9a9ca3", words: ["رمادي", "رماديه", "فضي"] },
  { id: "pink", label: "وردي وبينك", swatch: "#f2a7c3", words: ["وردي", "ورديه", "بينك", "بمبي", "فوشيا", "روز"] },
  { id: "red", label: "أحمر ونبيتي", swatch: "#a3203a", words: ["احمر", "حمراء", "حمرا", "نبيتي"] },
  { id: "purple", label: "موف وبنفسجي", swatch: "#9a7bc0", words: ["موف", "بنفسجي", "ليلكي"] },
  { id: "blue", label: "أزرق وكحلي", swatch: "#2f4f86", words: ["ازرق", "زرقاء", "زرقا", "كحلي", "ملكي", "بترولي"] },
  { id: "light-blue", label: "لبني وسماوي", swatch: "#a9cdeb", words: ["لبني", "سماوي", "تركواز", "تركوازي"] },
  { id: "green", label: "أخضر وزيتي", swatch: "#4c6b3c", words: ["اخضر", "خضراء", "خضرا", "زيتي", "زمردي"] },
  { id: "yellow", label: "أصفر وبرتقالي", swatch: "#f1b43c", words: ["اصفر", "صفراء", "برتقالي", "مسطردة", "مسطرده"] },
] as const;
export type ColourId = (typeof COLOURS)[number]["id"];

function coloursIn(text: string): ColourId[] {
  const found = new Set(words(text).flatMap(stems));
  return COLOURS.filter((colour) => colour.words.some((word) => found.has(word))).map((colour) => colour.id);
}

/** The colours in the piece's name; when the name has none, the ones its description names. */
export function coloursOf(product: Pick<CatalogProduct, "name" | "imageAlt">): ColourId[] {
  const fromName = coloursIn(product.name);
  return fromName.length > 0 ? fromName : coloursIn(product.imageAlt ?? "");
}

// ── Size ──
/** Pieces sold One Size with a weight note: up to how many kilos (85–90 when the piece has no own number). */
export function maxWeightOf(product: Pick<CatalogProduct, "category" | "maxWeightKg">) {
  if (!hasWeightFit(product.category)) return null;
  return product.maxWeightKg ?? 90;
}

export const SIZES = [
  { id: "big", label: "بيج سايز" },
  { id: "over-90", label: "تلبس فوق ٩٠ كيلو" },
  { id: "small", label: "مقاس صغير (لحد ٧٥ كيلو)" },
] as const;
export type SizeId = (typeof SIZES)[number]["id"];

export function fitsSize(product: CatalogProduct, size: SizeId) {
  const max = maxWeightOf(product);
  if (size === "big") return isBigSize(product.id);
  if (size === "over-90") return isBigSize(product.id) || (max !== null && max > 90);
  return max !== null && max <= 75;
}

// ── Price ──
export const PRICES = [
  { id: "under-300", label: "أقل من ٣٠٠", min: 0, max: 299 },
  { id: "300-400", label: "من ٣٠٠ لـ ٤٠٠", min: 300, max: 400 },
  { id: "over-400", label: "أكتر من ٤٠٠", min: 401, max: Infinity },
] as const;
export type PriceId = (typeof PRICES)[number]["id"];

export const SORTS = [
  { id: "", label: "ترتيب المتجر" },
  { id: "price-asc", label: "السعر: الأقل الأول" },
  { id: "price-desc", label: "السعر: الأعلى الأول" },
] as const;
export type SortId = (typeof SORTS)[number]["id"];

export type CatalogFilter = {
  q: string;
  categories: CatalogCategory[];
  colours: ColourId[];
  sizes: SizeId[];
  prices: PriceId[];
  inStock: boolean;
  sort: SortId;
};

export const EMPTY_FILTER: CatalogFilter = { q: "", categories: [], colours: [], sizes: [], prices: [], inStock: false, sort: "" };

export function isFiltering(filter: CatalogFilter) {
  return filter.q.trim() !== "" || filter.categories.length > 0 || filter.colours.length > 0 || filter.sizes.length > 0 || filter.prices.length > 0 || filter.inStock;
}

export function activeCount(filter: CatalogFilter) {
  return filter.categories.length + filter.colours.length + filter.sizes.length + filter.prices.length + (filter.inStock ? 1 : 0);
}

/** Every word typed must be found in the name, the section or the description ("بيجاما رمادي" finds grey pajamas). */
export function matchesSearch(product: CatalogProduct, query: string) {
  const typed = words(query);
  if (typed.length === 0) return true;
  const info = categoryInfo[product.category];
  const haystack = normalizeArabic(`${product.name} ${info.label} ${info.singular} ${product.imageAlt} ${isBigSize(product.id) ? "بيج سايز big size" : ""}`);
  const haystackWords = new Set(haystack.split(" ").flatMap(stems));
  return typed.every((word) => haystack.includes(word) || stems(word).some((stem) => haystackWords.has(stem)));
}

export function matchesFilter(product: CatalogProduct, filter: CatalogFilter) {
  if (!matchesSearch(product, filter.q)) return false;
  if (filter.categories.length > 0 && !filter.categories.includes(product.category)) return false;
  if (filter.colours.length > 0) {
    const colours = coloursOf(product);
    if (!filter.colours.some((colour) => colours.includes(colour))) return false;
  }
  if (filter.sizes.length > 0 && !filter.sizes.some((size) => fitsSize(product, size))) return false;
  if (filter.prices.length > 0) {
    const price = priceOf(product);
    if (price === null || !filter.prices.some((id) => {
      const range = PRICES.find((item) => item.id === id);
      return range !== undefined && price >= range.min && price <= range.max;
    })) return false;
  }
  if (filter.inStock && isSoldOut(product.id)) return false;
  return true;
}

/** The pieces that match, in the store's order (or by price), sold-out ones always last. */
export function filterCatalog(products: readonly CatalogProduct[], filter: CatalogFilter) {
  const found = products.filter((product) => matchesFilter(product, filter));
  if (filter.sort === "") return found;
  const direction = filter.sort === "price-asc" ? 1 : -1;
  const keyed = found.map((product, index) => ({ product, index, price: priceOf(product) }));
  keyed.sort((a, b) => {
    const soldOut = Number(isSoldOut(a.product.id)) - Number(isSoldOut(b.product.id));
    if (soldOut !== 0) return soldOut;
    if (a.price === null || b.price === null) return (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || a.index - b.index;
    return (a.price - b.price) * direction || a.index - b.index;
  });
  return keyed.map((entry) => entry.product);
}

// ── In the address (?q=…&cat=…&colour=…&size=…&price=…&stock=1&sort=…), so a search can be shared or put in an ad ──
const listParam = <T extends string>(value: string | null, allowed: readonly T[]) =>
  (value ?? "").split(",").filter((item): item is T => (allowed as readonly string[]).includes(item));

export function filterFromParams(params: URLSearchParams, categories: readonly CatalogCategory[]): CatalogFilter {
  const sort = params.get("sort") ?? "";
  return {
    q: (params.get("q") ?? "").slice(0, 80),
    categories: listParam(params.get("cat"), categories),
    colours: listParam(params.get("colour"), COLOURS.map((colour) => colour.id)),
    sizes: listParam(params.get("size"), SIZES.map((size) => size.id)),
    prices: listParam(params.get("price"), PRICES.map((price) => price.id)),
    inStock: params.get("stock") === "1",
    sort: (SORTS.some((item) => item.id === sort) ? sort : "") as SortId,
  };
}

export function filterToParams(filter: CatalogFilter) {
  const params = new URLSearchParams();
  if (filter.q.trim()) params.set("q", filter.q.trim());
  if (filter.categories.length) params.set("cat", filter.categories.join(","));
  if (filter.colours.length) params.set("colour", filter.colours.join(","));
  if (filter.sizes.length) params.set("size", filter.sizes.join(","));
  if (filter.prices.length) params.set("price", filter.prices.join(","));
  if (filter.inStock) params.set("stock", "1");
  if (filter.sort) params.set("sort", filter.sort);
  return params;
}
