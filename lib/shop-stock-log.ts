// The stock log of a store other than Blue Mood (pure, tested): every change to a counted product's pieces,
// with why it moved. Written by lib/shop-store.ts (takeStock / giveStock / saveProduct), shown in the admin.
import { PRODUCT_ID } from "./shop.ts";

/** Lines kept per store (newest first). */
export const STOCK_LOG_KEEP = 1000;

export const STOCK_REASONS = {
  order: "أوردر جديد",
  cancel: "أوردر اتلغى ورجعت قطعه",
  reorder: "أوردر ملغي رجع تاني",
  edit: "تعديل أوردر",
  return: "مرتجع",
  "return-undo": "إلغاء مرتجع",
  "order-failed": "أوردر ماتسجلش ورجعت قطعه",
  count: "تعديل العدد بإيدك",
  start: "أول عدّ للمنتج",
  untracked: "وقفتي عدّ المنتج",
  other: "تغيير تاني",
} as const;
export type StockReason = keyof typeof STOCK_REASONS;

export type StockMove = {
  at: string;
  productId: string;
  /** Pieces added (+) or taken (−). */
  change: number;
  /** Pieces left after the move; null = the product is no longer counted. */
  after: number | null;
  reason: StockReason;
  /** The order number it came from, as text ("" = none). */
  ref: string;
  /** Who made it, from the admin ("" = the store / a customer). */
  by: string;
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const REF = /^\d{1,9}$/;

const isReason = (value: unknown): value is StockReason => typeof value === "string" && Object.prototype.hasOwnProperty.call(STOCK_REASONS, value);

/** A name safe to put in the log line: no quotes, backslashes or control characters, at most 60. */
export const cleanBy = (value: unknown) => (typeof value === "string" ? value.replace(/["\\\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "");

const whole = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 10_000_000 ? value : null);

export function parseStockMove(raw: unknown): StockMove | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.at !== "string" || !ISO.test(value.at)) return null;
  if (typeof value.productId !== "string" || !PRODUCT_ID.test(value.productId)) return null;
  const change = whole(value.change);
  if (change === null) return null;
  const after = value.after === null ? null : whole(value.after);
  if (after === null && value.after !== null) return null;
  return {
    at: value.at,
    productId: value.productId,
    change,
    after,
    reason: isReason(value.reason) ? value.reason : "other",
    ref: typeof value.ref === "string" && REF.test(value.ref) ? value.ref : "",
    by: cleanBy(value.by),
  };
}

export const stockMoveJson = (move: StockMove) => JSON.stringify(move);

export type StockLogRow = StockMove & { name: string; label: string };

/** Rows for the admin: product names added, optionally one product only, newest first. */
export function stockLogRows(moves: readonly StockMove[], names: ReadonlyMap<string, string>, productId = ""): StockLogRow[] {
  return moves
    .filter((move) => !productId || move.productId === productId)
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .map((move) => ({ ...move, name: names.get(move.productId) ?? "منتج اتمسح", label: STOCK_REASONS[move.reason] }));
}
