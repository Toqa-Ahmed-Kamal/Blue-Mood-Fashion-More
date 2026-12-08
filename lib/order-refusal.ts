// "راح للعميلة ورفضت الاستلام": the order reached the customer and she would not take it (not a cancellation:
// it went out and comes back). Pure, tested.
//
// Each refusal has a reason. Two reasons are about pieces (she did not like a piece / its size was small): the pieces
// are chosen, and she either sent the whole order back (`whole`) or kept the rest and sent only those back.
//   - whole:   the order becomes "returned" (all of it comes back, as the old "مرتجع" button did);
//   - partial: the order becomes "delivered", and the pieces are recorded as piece returns ("قطع رجعت").
// The refusal is kept only while the order stays in the status it set (see keepRefusal).

import type { OrderStatus } from "./analytics-report.ts";

export const REFUSAL_REASONS = [
  { id: "whole-order", label: "الأوردر كله معجبهاش", pieces: false },
  { id: "disliked-piece", label: "قطعة معجبتهاش", pieces: true },
  { id: "small-size", label: "المقاس صغير", pieces: true },
  { id: "changed-mind", label: "العميلة رجعت في كلامها", pieces: false },
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number]["id"];

export type RefusedPiece = { modelId: string; quantity: number };
export type Refusal = {
  reason: RefusalReason;
  /** The pieces the reason is about (piece reasons only). */
  pieces: RefusedPiece[];
  /** true = the whole order came back; false = only `pieces` came back, she kept the rest. */
  whole: boolean;
  at: string;
};

export const isRefusalReason = (value: unknown): value is RefusalReason => REFUSAL_REASONS.some((item) => item.id === value);
export const refusalReasonLabel = (reason: RefusalReason) => REFUSAL_REASONS.find((item) => item.id === reason)?.label ?? reason;
export const isPieceReason = (reason: RefusalReason) => REFUSAL_REASONS.find((item) => item.id === reason)?.pieces === true;

/** The status a refusal puts the order in. */
export const refusalStatus = (refusal: Pick<Refusal, "whole">): OrderStatus => (refusal.whole ? "returned" : "delivered");

/** A refusal can be recorded on an order that went out (confirmed / delivered) or already came back (to set its reason). */
export const canRefuse = (status: OrderStatus) => status === "confirmed" || status === "delivered" || status === "returned";

/** Kept while the order stays in the status the refusal set; any other status change clears it. */
export function keepRefusal(refusal: Refusal | undefined, status: OrderStatus): Refusal | undefined {
  return refusal && refusalStatus(refusal) === status ? refusal : undefined;
}

/** Checks { reason, pieces: [{ modelId, quantity }], whole } from the admin against the order's pieces. */
export function sanitizeRefusal(raw: unknown, products: { modelId: string; quantity: number }[], now: Date): { refusal: Refusal } | { error: string } {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!input || !isRefusalReason(input.reason)) return { error: "اختاري سبب رفض الاستلام." };
  const reason = input.reason;
  if (!isPieceReason(reason)) return { refusal: { reason, pieces: [], whole: true, at: now.toISOString() } };
  const ordered = new Map<string, number>();
  for (const line of products) ordered.set(line.modelId, (ordered.get(line.modelId) ?? 0) + line.quantity);
  const list = Array.isArray(input.pieces) ? input.pieces : [];
  if (list.length === 0) return { error: "اختاري القطعة." };
  if (list.length > 40) return { error: "القطع مش مظبوطة." };
  const chosen = new Map<string, number>();
  for (const item of list) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const modelId = typeof row.modelId === "string" ? row.modelId : "";
    const quantity = Number(row.quantity);
    if (!ordered.has(modelId)) return { error: "القطعة دي مش في الأوردر." };
    if (!Number.isInteger(quantity) || quantity < 1) return { error: "عدد القطع لازم يبقى ١ أو أكتر." };
    chosen.set(modelId, (chosen.get(modelId) ?? 0) + quantity);
  }
  for (const [modelId, quantity] of chosen) if (quantity > (ordered.get(modelId) ?? 0)) return { error: "عدد القطع أكتر من اللي في الأوردر." };
  if (typeof input.whole !== "boolean") return { error: "رجّعت الأوردر كله ولا القطعة دي بس؟" };
  const total = [...ordered.values()].reduce((sum, count) => sum + count, 0);
  const picked = [...chosen.values()].reduce((sum, count) => sum + count, 0);
  // Sending back every piece "only" is the whole order.
  const whole = input.whole || picked >= total;
  return { refusal: { reason, pieces: [...chosen].map(([modelId, quantity]) => ({ modelId, quantity })), whole, at: now.toISOString() } };
}
