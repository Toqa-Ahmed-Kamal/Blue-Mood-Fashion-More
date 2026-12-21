// Checks for the shipping prices the admin sets ("أسعار الشحن"). Pure (no I/O) and tested.
import { isShippingGovernorate, originalShippingFee, type ShippingFees } from "./shipping-rates.ts";

export const MAX_SHIPPING_FEE = 1000;
/** Stored for "no price: confirmed with the customer". */
const NO_FEE = "none";

const isFee = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_SHIPPING_FEE;

/** HGETALL result → the prices (bad entries skipped, so those governorates keep the original price). */
export function parseShippingFees(flat: unknown): ShippingFees {
  const list = Array.isArray(flat) ? flat : [];
  const fees: ShippingFees = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const governorate = String(list[index]);
    const raw = String(list[index + 1]).trim();
    if (!isShippingGovernorate(governorate)) continue;
    if (raw === NO_FEE) fees[governorate] = null;
    else if (raw !== "" && isFee(Number(raw))) fees[governorate] = Number(raw);
  }
  return fees;
}

/** The changed prices from the admin's request: { fees: { governorate: number | null } }. */
export function sanitizeShippingFees(body: unknown): { fees: ShippingFees } | { error: string } {
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>).fees : null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { error: "طلب مش مفهوم." };
  const entries = Object.entries(value);
  if (entries.length === 0) return { error: "مفيش أسعار متغيرة." };
  const fees: ShippingFees = {};
  for (const [governorate, fee] of entries) {
    if (!isShippingGovernorate(governorate)) return { error: `المحافظة دي مش في القايمة: ${governorate.slice(0, 40)}` };
    if (fee !== null && !isFee(fee)) return { error: `سعر شحن ${governorate} لازم يبقى رقم صحيح من 0 لـ ${MAX_SHIPPING_FEE}.` };
    fees[governorate] = fee;
  }
  return { fees };
}

/** What to store: a price equal to the original one is removed, so the governorate follows the code again. */
export function shippingFeeWrites(fees: ShippingFees): { set: string[]; remove: string[] } {
  const set: string[] = [];
  const remove: string[] = [];
  for (const [governorate, fee] of Object.entries(fees)) {
    if (fee === originalShippingFee(governorate)) remove.push(governorate);
    else set.push(governorate, fee === null ? NO_FEE : String(fee));
  }
  return { set, remove };
}
