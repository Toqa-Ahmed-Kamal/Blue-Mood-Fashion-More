// "الجرد": a page where a person counts the pieces of every product and saves the number. Each save is a
// count move (lib/inventory.ts: "جرد (العدد الفعلي)"), so the stock is that number from now on, plus arrivals
// and minus what sells after it. Pure (no I/O) and tested (tests/stock-count.test.mjs).
import { MAX_QUANTITY, type StockMove } from "./inventory.ts";

/** The note saved with a count, so the stock history shows who counted. */
export const countNote = (name: string) => `جرد من صفحة الجرد${name.trim() ? ` · ${name.trim().slice(0, 60)}` : ""}`;

/** The body of a count: { productId, quantity } with a whole number from 0. */
export function parseCount(raw: unknown): { productId: string; quantity: number } | { error: string } {
  if (typeof raw !== "object" || raw === null) return { error: "البيانات مش مفهومة." };
  const value = raw as Record<string, unknown>;
  const productId = typeof value.productId === "string" ? value.productId.trim() : "";
  if (!productId) return { error: "المنتج مش موجود." };
  const text = typeof value.quantity === "string" ? value.quantity.trim() : value.quantity;
  if (text === "" || text === null || text === undefined) return { error: "اكتب عدد القطع." };
  const quantity = Number(text);
  if (!Number.isInteger(quantity) || quantity < 0) return { error: "العدد لازم يبقى رقم صحيح، صفر أو أكتر." };
  if (quantity > MAX_QUANTITY) return { error: `العدد كبير أوي (أقصى حاجة ${MAX_QUANTITY}).` };
  return { productId, quantity };
}

export type LastCount = { quantity: number; at: string };

/** The latest count of each product (what the page shows as "آخر جرد"); arrivals and adjustments are left out. */
export function lastCounts(moves: readonly StockMove[]): Record<string, LastCount> {
  const out: Record<string, LastCount> = {};
  for (const move of moves) {
    if (move.kind !== "count") continue;
    const current = out[move.productId];
    if (!current || move.at > current.at) out[move.productId] = { quantity: move.quantity, at: move.at };
  }
  return out;
}
