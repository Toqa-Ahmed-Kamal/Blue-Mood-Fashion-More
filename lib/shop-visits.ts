// Visits of a store other than Blue Mood (pure, tested). Storage is lib/shop-visits-store.ts.
//
// Counted per Cairo day, anonymously: one visit per browsing session (with where it came from), unique visitors
// (a random ID kept in the browser), product page views, and sessions that opened the cart. No IP, name or phone.
import { touchFromVisit } from "./attribution.ts";
import { trafficSourceOf, TRAFFIC_SOURCES, type TrafficSource } from "./traffic-source.ts";

export const VISIT_PAGES = ["home", "product", "checkout", "other"] as const;
export type VisitPage = (typeof VISIT_PAGES)[number];

/** What the browser sends for one page view (checked by parseVisit). */
export type VisitInput = { sessionId: string; visitorId: string; page: VisitPage; productId: string | null; url: string; referrer: string };

const BROWSER_ID = /^[A-Za-z\d_-]{12,40}$/;
const PRODUCT_ID = /^p-[a-z\d-]{4,40}$/;

export function parseVisit(raw: unknown): VisitInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.sessionId !== "string" || !BROWSER_ID.test(value.sessionId)) return null;
  if (typeof value.visitorId !== "string" || !BROWSER_ID.test(value.visitorId)) return null;
  const page = (VISIT_PAGES as readonly unknown[]).includes(value.page) ? (value.page as VisitPage) : "other";
  const productId = page === "product" && typeof value.productId === "string" && PRODUCT_ID.test(value.productId) ? value.productId : null;
  const url = typeof value.url === "string" ? value.url.slice(0, 2000) : "";
  const referrer = typeof value.referrer === "string" ? value.referrer.slice(0, 2000) : "";
  return { sessionId: value.sessionId, visitorId: value.visitorId, page, productId, url, referrer };
}

/** Where a visit came from (Facebook ads, Instagram, WhatsApp, Google, direct…), from its address and referrer. */
export function visitSource(url: string, referrer: string, at = new Date().toISOString()): TrafficSource {
  try {
    return trafficSourceOf(touchFromVisit(url, referrer, at));
  } catch {
    return "Unknown";
  }
}

export const SOURCE_LABELS: Record<TrafficSource, string> = {
  "Facebook Ads": "إعلانات فيسبوك",
  "Instagram Ads": "إعلانات إنستجرام",
  "Other Paid": "إعلانات تانية",
  "Facebook Organic": "فيسبوك",
  "Instagram Organic": "إنستجرام",
  "Other Social": "سوشيال تاني",
  WhatsApp: "واتساب",
  Google: "جوجل",
  Referral: "مواقع تانية",
  Direct: "دخول مباشر",
  Manual: "أوردر يدوي",
  Unknown: "غير معروف",
};

/** One day as stored: the counters hash and the unique visitors count. */
export type StoredDay = { day: string; counters: Record<string, number>; visitors: number };

export type VisitsDay = { day: string; visits: number; visitors: number; productViews: number; carts: number; orders: number; sales: number };
export type VisitsReport = {
  days: VisitsDay[];
  totals: { visits: number; visitors: number; productViews: number; carts: number; orders: number; sales: number; conversion: number };
  sources: { source: TrafficSource; label: string; visits: number }[];
  products: { productId: string; views: number }[];
};

/** HGETALL → counters. */
export function parseCounters(flat: unknown): Record<string, number> {
  const list = Array.isArray(flat) ? flat : [];
  const counters: Record<string, number> = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const value = Number(list[index + 1]);
    if (Number.isFinite(value)) counters[String(list[index])] = value;
  }
  return counters;
}

/** The days from `from` to `to` (YYYY-MM-DD), at most `max`. */
export function daysBetween(from: string, to: string, max = 366): string[] {
  const days: string[] = [];
  const start = Date.parse(`${from}T12:00:00Z`);
  const end = Date.parse(`${to}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return days;
  for (let at = start; at <= end && days.length < max; at += 24 * 60 * 60 * 1000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

type OrderPoint = { day: string; value: number; sold: boolean };

/**
 * Daily visits next to the day's orders and sales (orders not cancelled; sales = value of those orders without
 * delivery). Conversion = orders ÷ visits.
 */
export function visitsReport(stored: readonly StoredDay[], orders: readonly OrderPoint[] = []): VisitsReport {
  const sources = new Map<TrafficSource, number>();
  const products = new Map<string, number>();
  const days: VisitsDay[] = stored.map(({ day, counters, visitors }) => {
    for (const [name, count] of Object.entries(counters)) {
      if (name.startsWith("s:")) {
        const source = name.slice(2) as TrafficSource;
        if ((TRAFFIC_SOURCES as readonly string[]).includes(source)) sources.set(source, (sources.get(source) ?? 0) + count);
      } else if (name.startsWith("p:")) products.set(name.slice(2), (products.get(name.slice(2)) ?? 0) + count);
    }
    const dayOrders = orders.filter((order) => order.day === day && order.sold);
    return {
      day,
      visits: counters.all ?? 0,
      visitors,
      productViews: counters.views ?? 0,
      carts: counters.cart ?? 0,
      orders: dayOrders.length,
      sales: Math.round(dayOrders.reduce((sum, order) => sum + order.value, 0)),
    };
  });
  const sum = (pick: (day: VisitsDay) => number) => days.reduce((total, day) => total + pick(day), 0);
  const totals = { visits: sum((day) => day.visits), visitors: sum((day) => day.visitors), productViews: sum((day) => day.productViews), carts: sum((day) => day.carts), orders: sum((day) => day.orders), sales: sum((day) => day.sales), conversion: 0 };
  totals.conversion = totals.visits ? Math.round((totals.orders / totals.visits) * 1000) / 10 : 0;
  return {
    days,
    totals,
    sources: [...sources].sort((a, b) => b[1] - a[1]).map(([source, visits]) => ({ source, label: SOURCE_LABELS[source], visits })),
    products: [...products].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([productId, views]) => ({ productId, views })),
  };
}
