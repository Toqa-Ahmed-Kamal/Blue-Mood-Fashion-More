import { hasWeightFit } from "./site-data.ts";
import type { CatalogCategory } from "./site-data.ts";

export type OfferModelCategory = "winter-pajamas" | "wearable-blankets";

export type BundleEntry = {
  modelId: string;
  name: string;
  category: OfferModelCategory;
  image: string;
};

export const pajamaFitLabel = "One Size – مقاس واحد يناسب لحد 85–90 كيلو";

const weightLimit = (maxWeightKg?: number) => (maxWeightKg ? `${maxWeightKg}` : "85–90");

/** Short size note for product cards, or null when the category has no size claim. */
export function fitNoteFor(category: CatalogCategory, maxWeightKg?: number) {
  return hasWeightFit(category) ? `One Size · لحد ${weightLimit(maxWeightKg)} كيلو` : null;
}

/** maxWeightKg: per-product override of the default pajama weight note. */
export function categoryDetailLabel(category: CatalogCategory, maxWeightKg?: number) {
  switch (category) {
    case "winter-pajamas": return maxWeightKg ? `One Size – مقاس واحد يناسب لحد ${maxWeightKg} كيلو` : pajamaFitLabel;
    case "wearable-blankets": return "بلانكيت شتوي قابل للارتداء";
    case "abayas": return "عباية";
    case "robes": return "روب";
    case "onesies": return maxWeightKg ? `سالوبيت One Size – يناسب لحد ${maxWeightKg} كيلو` : "سالوبيت One Size";
    case "casual": return "كاجوال";
    case "prayer-gowns": return maxWeightKg ? `إسدال One Size – يناسب لحد ${maxWeightKg} كيلو` : "إسدال One Size";
  }
}

export function normalizePhoneDigits(value: string) {
  return value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\D/g, "");
}

/**
 * An Egyptian mobile number as 01xxxxxxxxx (11 digits: 010, 011, 012 or 015), or null.
 * Accepts Arabic digits, spaces and dashes, and the country code (+20 / 0020 / 20).
 */
export function egyptianMobile(value: string) {
  let digits = normalizePhoneDigits(value);
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith("1")) digits = `0${digits}`;
  return /^01[0125]\d{8}$/.test(digits) ? digits : null;
}

export type OfferRequirements = {
  pajamaCount: number;
  wearableBlanketCount: number;
};

export type BundleCounts = {
  pajamas: number;
  wearableBlankets: number;
};

export function countBundleEntries(bundle: BundleEntry[]): BundleCounts {
  return bundle.reduce(
    (counts, entry) => {
      if (entry.category === "winter-pajamas") counts.pajamas += 1;
      else counts.wearableBlankets += 1;
      return counts;
    },
    { pajamas: 0, wearableBlankets: 0 },
  );
}

export function addUniqueModel(
  bundle: BundleEntry[],
  entry: BundleEntry,
  requirements: OfferRequirements,
) {
  if (bundle.some((item) => item.modelId === entry.modelId)) {
    return { bundle, added: false, reason: "duplicate" as const };
  }

  const counts = countBundleEntries(bundle);
  const categoryCount = entry.category === "winter-pajamas" ? counts.pajamas : counts.wearableBlankets;
  const categoryLimit = entry.category === "winter-pajamas"
    ? requirements.pajamaCount
    : requirements.wearableBlanketCount;

  if (categoryCount >= categoryLimit) {
    return { bundle, added: false, reason: "category-full" as const };
  }

  return { bundle: [...bundle, entry], added: true, reason: null };
}

export function removeBundleModel(bundle: BundleEntry[], modelId: string) {
  return bundle.filter((entry) => entry.modelId !== modelId);
}

export function isBundleComplete(bundle: BundleEntry[], requirements: OfferRequirements) {
  const counts = countBundleEntries(bundle);
  return new Set(bundle.map((entry) => entry.modelId)).size === bundle.length &&
    counts.pajamas === requirements.pajamaCount &&
    counts.wearableBlankets === requirements.wearableBlanketCount;
}

/**
 * Absolute link to a product's photo, added next to its name in the Telegram
 * and WhatsApp order messages so the store can see exactly which piece it is.
 */
export function productLink(origin: string, image: string) {
  try {
    return new URL(encodeURI(image), origin).toString();
  } catch {
    return null;
  }
}

export const blueMoodWhatsAppNumber = "201022590557";

export type WhatsAppOrderMessage = {
  reference: string;
  createdAt: string;
  customer: {
    name: string;
    phone: string;
    alternatePhone: string;
    governorate: string;
    area: string;
    address: string;
    notes: string;
  };
  /** Each offer she took; `label` is the full package name, e.g. "عرض الشتاء: ٤ بيجامات شتوية". */
  offers: { label: string; price: number; items: { name: string; category: CatalogCategory; maxWeightKg?: number; link?: string | null }[] }[];
  items: { name: string; quantity: number; unitPrice: number; link?: string | null }[];
  subtotal: number;
  shipping: number | null;
  total: number | null;
};

export function calculateOrderTotals(subtotal: number, shipping: number | null) {
  return {
    subtotal,
    shipping,
    total: shipping === null ? null : subtotal + shipping,
  };
}

export function createOrderReference(createdAt: Date, uuid: string) {
  const datePart = createdAt.toISOString().slice(0, 10).replaceAll("-", "");
  const uniquePart = uuid.replaceAll("-", "").slice(0, 8).toUpperCase();
  return `BM-${datePart}-${uniquePart}`;
}

const linkLine = (link?: string | null) => (link ? `\n  🔗 ${link}` : "");

export function buildWhatsAppOrderText(order: WhatsAppOrderMessage) {
  const offerLines = order.offers.flatMap((offer, index) => [
    `${order.offers.length > 1 ? `العرض ${index + 1}: ` : ""}${offer.label} — ${offer.price} جنيه`,
    ...offer.items.map((item) => `• ${item.name}\n  ${categoryDetailLabel(item.category, item.maxWeightKg)}${linkLine(item.link)}`),
    "",
  ]);
  const singleLines = order.items.length > 0
    ? [
        "قطع منفردة:",
        ...order.items.map((item) => `• ${item.name} × ${item.quantity} — ${item.unitPrice * item.quantity} جنيه${linkLine(item.link)}`),
        "",
      ]
    : [];

  return [
    "طلب جديد إلى Blue Mood",
    `مرجع الطلب: ${order.reference}`,
    `التاريخ: ${new Date(order.createdAt).toLocaleString("ar-EG")}`,
    "",
    "بيانات العميل:",
    `الاسم: ${order.customer.name}`,
    `رقم الموبايل: ${order.customer.phone}`,
    `رقم بديل: ${order.customer.alternatePhone || "غير متوفر"}`,
    `المحافظة: ${order.customer.governorate}`,
    `المنطقة: ${order.customer.area}`,
    `العنوان: ${order.customer.address}`,
    `ملاحظات: ${order.customer.notes || "لا توجد"}`,
    "",
    ...offerLines,
    ...singleLines,
    `المجموع قبل الشحن: ${order.subtotal} جنيه`,
    order.shipping === null
      ? "الشحن: غير مؤكد — تكلفة الشحن تحتاج إلى تأكيد لاحقًا."
      : `الشحن التقديري (الأسعار الحالية مبدئية وقابلة للتعديل): ${order.shipping} جنيه`,
    order.total === null
      ? `الإجمالي النهائي غير متاح حتى تأكيد الشحن (المجموع قبل الشحن: ${order.subtotal} جنيه).`
      : `الإجمالي التقديري (وفق سعر الشحن المبدئي): ${order.total} جنيه`,
  ].join("\n");
}

export function createWhatsAppUrl(message: string) {
  return `https://wa.me/${blueMoodWhatsAppNumber}?text=${encodeURIComponent(message)}`;
}
