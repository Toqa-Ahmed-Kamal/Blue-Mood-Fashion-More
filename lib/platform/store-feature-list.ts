// The features the super admin can switch on or off per store, and how a stored choice is read (pure, tested).
// Kept apart from the Redis side so the screens can import the names.

export const STORE_FEATURES = {
  shipping: { label: "شركات الشحن", hint: "تبويب شركات الشحن وزرار الشحن في الأوردرات" },
  alerts: { label: "تنبيهات الأوردرات", hint: "تيليجرام والصوت لما يوصل أوردر جديد" },
  marketing: { label: "العروض والتقييمات", hint: "العروض واقتراحات السلة وآراء العملاء في المتجر" },
  stats: { label: "الإحصائيات وبيكسل فيسبوك", hint: "عدّ الزيارات وتبويب الإحصائيات وبيكسل المتجر" },
  productTools: { label: "أدوات المنتجات", hint: "سجل المخزون وترتيب المنتجات وحاسبة التسعير" },
} as const;
export type StoreFeature = keyof typeof STORE_FEATURES;
export type StoreFeatures = Record<StoreFeature, boolean>;

export const FEATURE_IDS = Object.keys(STORE_FEATURES) as StoreFeature[];
export const ALL_ON: StoreFeatures = Object.fromEntries(FEATURE_IDS.map((id) => [id, true])) as StoreFeatures;

const isFeature = (value: string): value is StoreFeature => Object.prototype.hasOwnProperty.call(STORE_FEATURES, value);

/** Stored JSON → every feature on, except those stored as false. Anything unreadable leaves them on. */
export function parseFeatures(raw: unknown): StoreFeatures {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const features = { ...ALL_ON };
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    for (const [id, on] of Object.entries(value)) if (isFeature(id) && on === false) features[id] = false;
  }
  return features;
}

/** A change from the super admin: { feature: true|false, … } (only known features). */
export function sanitizeFeatures(raw: unknown, current: StoreFeatures): { features: StoreFeatures } | { error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { error: "INVALID_INPUT" };
  const next = { ...current };
  for (const [id, on] of Object.entries(raw)) {
    if (!isFeature(id) || typeof on !== "boolean") return { error: "INVALID_INPUT" };
    next[id] = on;
  }
  return { features: next };
}
