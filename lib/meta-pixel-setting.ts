// Blue Mood's Meta (Facebook) Pixel as set from the dashboard ("بكسل فيسبوك"). Pure (no I/O) and tested.
//
// The admin pastes either the pixel's ID or the whole pixel code Meta gives (the <script> with fbq('init', …)).
// Only the numeric ID is kept: the site always loads its own copy of Meta's base code, so nothing pasted here
// can ever run on the store.

/**
 * Blue Mood's pixel when nothing is saved from the dashboard (set by the owner on Dec 24, 2026; it replaced
 * the one in NEXT_PUBLIC_META_PIXEL_ID). The dashboard's "رجوع للبكسل الأساسي" comes back to this one.
 */
export const BM_DEFAULT_PIXEL_ID = "1111037631995062";

/** Pixel IDs are digits only. */
export const PIXEL_ID_PATTERN = /^\d{5,20}$/;

export const isPixelId = (value: unknown): value is string => typeof value === "string" && PIXEL_ID_PATTERN.test(value);

/**
 * The pixel ID in what the admin pasted: the ID itself, or Meta's code (fbq('init', 'ID') or the noscript
 * image's ?id=ID). "" = cleared (the site goes back to its original pixel).
 */
export function pixelIdFromInput(input: unknown): { pixelId: string } | { error: string } {
  if (typeof input !== "string" && typeof input !== "number") return { error: "طلب مش مفهوم." };
  const text = String(input).trim();
  if (text === "") return { pixelId: "" };
  if (text.length > 20000) return { error: "الكود طويل أوي. الصقي كود البكسل بس أو رقم الـ ID." };
  const bare = text.replace(/[\s\u200e\u200f]+/g, "");
  if (PIXEL_ID_PATTERN.test(bare)) return { pixelId: bare };
  const inits = [...text.matchAll(/fbq\(\s*['"]init['"]\s*,\s*['"]?(\d{5,20})['"]?/g)].map((match) => match[1]);
  const images = [...text.matchAll(/facebook\.com\/tr\/?\?(?:[^"'\s>]*?&(?:amp;)?)?id=(\d{5,20})\b/g)].map((match) => match[1]);
  const found = [...new Set([...inits, ...images])];
  if (found.length === 1) return { pixelId: found[0] };
  if (found.length > 1) return { error: `الكود فيه أكتر من بكسل (${found.join("، ")}). الصقي رقم الـ ID اللي عايزاه بس.` };
  return { error: "مش لاقية رقم بكسل هنا. الـ ID أرقام بس (من 5 لـ 20 رقم)، أو الصقي كود البكسل زي ما فيسبوك بيدّيهولك." };
}

/** What is stored → the saved ID, or "" when nothing valid is saved. */
export function parseStoredPixelId(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  return isPixelId(text) ? text : "";
}

/** The pixel the store loads: the one saved from the dashboard, else the original one from the site's settings. */
export function activePixelId(saved: string, original: string | undefined): string | null {
  if (isPixelId(saved)) return saved;
  const fallback = original?.trim() ?? "";
  return isPixelId(fallback) ? fallback : null;
}
