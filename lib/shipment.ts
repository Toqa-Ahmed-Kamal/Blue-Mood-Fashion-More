// Shipping company of an order (pure, tested): which company took it, the extra money the company kept
// (overweight, return shipping…), and what it actually paid over for the order.
//
// Rules (agreed with the store owner)
// - The company collects the order from the customer (shipping included, less any deposit and any piece she gave
//   back) and keeps the shipping fee. What it owes the store for a received order = that collection − the shipping
//   fee − the extra charges on the order. A returned order brings nothing in, so it only owes the store −charges.
// - Extra charges are a real cost: they come off the order's net profit (and the period's), returned order or not.
//   Return shipping entered here must not also be entered as a "شحن المرتجعات" expense.
// - Delivered by the store itself (`self`: own scooter / private courier): no company in between, the whole
//   collection is the store's. The customer's shipping pays the scooter (still not a sale); anything paid on top
//   (a pickup for a return, a dearer trip) is a charge: off the profit, not off what is collected.
// - "Collected" is what the company actually transferred for the order; remaining = owed − collected.
// - "The customer paid me" (`customerPaid`): money the customer paid the store herself for an order that did not
//   go through (cancelled / returned), e.g. towards the shipping the company charged. It is outside the company's
//   account (not "collected", not in what is left) and counts as a gain on the order, against its charges.
// - More collected than owed on a finished order (the company kept less shipping than the customer paid) is the
//   store's gain from the shipping difference (`extra`): it adds to the order's and the period's net profit.
import type { Courier, Deposit, OrderStatus } from "./analytics-report.ts";
import { netReturned, returnDifference, settledDirectly, type PieceReturn } from "./order-returns.ts";
import { governorateShippingFee } from "./shipping-rates.ts";

export const CHARGE_KINDS = [
  { id: "weight", label: "زيادة وزن" },
  { id: "delivery", label: "توصيل زيادة عن الشحن (مندوب / اسكوتر)" },
  { id: "return", label: "شحن مرتجع" },
  { id: "other", label: "مصاريف تانية" },
] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number]["id"];

export type ShipmentCharge = { id: string; kind: ChargeKind; amount: number; note: string; at: string };

export type Shipment = {
  /** Company name as she writes it ("بوسطة", "J&T"…); "" when not chosen yet. */
  company: string;
  /** Waybill / tracking number; "" when none. */
  tracking: string;
  charges: ShipmentCharge[];
  /** What the company transferred for this order; null = nothing collected yet. */
  collected: number | null;
  collectedAt: string | null;
  /** Delivered by the store itself (own scooter / private courier): the shipping and the whole collection are the store's. */
  self?: boolean;
  /** Paid by the customer herself to the store for this order (cancelled / returned): a gain, outside the company's account. */
  customerPaid?: number;
  /**
   * The company already took what this order owed it (a returned / cancelled order's charges) out of a transfer, and
   * she ticked it here instead of entering that transfer's deduction: nothing is left on the order.
   */
  chargesTaken?: boolean;
  /** Later trips on the same order (an exchange: the new piece out, the old one back), each with its own money. */
  trips?: ExchangeTrip[];
};

// ── Exchange trips ───────────────────────────────────────────────────────────
// A trip after the order was delivered: the company (or our scooter) takes the new piece to her and brings the old
// one back. It carries some of the order's piece returns (returnIds): their money difference is collected on this
// trip, not on the first one. Its shipping is paid by her (collected with the difference) or by the store (a cost).
export const TRIP_STAGES = [
  { id: "with-courier", label: "لسه مع الشركة" },
  { id: "delivered", label: "اتبدلت واتسلمت" },
  { id: "returned", label: "رجع (التبديل متمش)" },
] as const;
export type TripStage = (typeof TRIP_STAGES)[number]["id"];
export const TRIP_FEE_BY = [
  { id: "customer", label: "العميلة دفعته (اتحصّل منها)" },
  { id: "me", label: "على حسابي" },
  { id: "split", label: "اتقسم بيني وبينها" },
] as const;
export type TripFeeBy = (typeof TRIP_FEE_BY)[number]["id"];
export type ExchangeTrip = {
  id: string;
  company: string;
  tracking: string;
  /** Our own scooter / courier. */
  self?: boolean;
  stage: TripStage;
  /** The trip's shipping and who paid it. */
  fee: number;
  feeBy: TripFeeBy;
  /** feeBy "split": what she paid of the shipping (the rest is on the store). */
  customerShare?: number;
  /** The order's piece returns this trip carries (their difference is collected on it). */
  returnIds: string[];
  charges: ShipmentCharge[];
  collected: number | null;
  collectedAt: string | null;
  chargesTaken?: boolean;
  note: string;
  at: string;
};
/** What she paid of the trip's shipping (the rest is on the store). */
export const tripCustomerShare = (trip: Pick<ExchangeTrip, "fee" | "feeBy" | "customerShare">) =>
  trip.feeBy === "customer" ? trip.fee : trip.feeBy === "split" ? Math.min(trip.fee, Math.max(0, trip.customerShare ?? 0)) : 0;
export const tripStageLabel = (stage: TripStage) => TRIP_STAGES.find((item) => item.id === stage)?.label ?? stage;
/** The key of a trip in the company ledger (transfers and deductions), next to the orders' own ids. */
export const tripKey = (orderId: string, tripId: string) => `${orderId}--${tripId}`;
/** Returns carried by a trip: they are settled on it, not on the first delivery. */
export const tripReturnIds = (shipment: Shipment | null | undefined) => new Set((shipment?.trips ?? []).flatMap((trip) => trip.returnIds));

export function isChargeKind(value: unknown): value is ChargeKind {
  return CHARGE_KINDS.some((kind) => kind.id === value);
}

export const chargeLabel = (kind: ChargeKind) => CHARGE_KINDS.find((item) => item.id === kind)?.label ?? kind;

const round = (value: number) => Math.round(value * 100) / 100;
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const money = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000 ? round(amount) : undefined;
};

/**
 * The shipping box from the admin (the whole box each time). Existing charges keep their first time; the collected
 * time moves only when the amount changes. `{ shipment: undefined }` when everything was emptied.
 */
export function sanitizeShipment(raw: unknown, current: Shipment | undefined, now = new Date(), makeId: () => string = () => `c${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`): { shipment: Shipment | undefined } | { error: string } {
  if (raw === null) return { shipment: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "بيانات الشحن مش مظبوطة." };
  const input = raw as Record<string, unknown>;
  const company = text(input.company, 60);
  const self = input.self === true;
  const tracking = text(input.tracking, 60);
  const list = input.charges === undefined ? [] : input.charges;
  if (!Array.isArray(list) || list.length > 20) return { error: "الخصومات مش مظبوطة." };
  const before = new Map((current?.charges ?? []).map((charge) => [charge.id, charge]));
  const charges: ShipmentCharge[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) return { error: "الخصومات مش مظبوطة." };
    const row = item as Record<string, unknown>;
    if (!isChargeKind(row.kind)) return { error: "اختاري نوع الخصم." };
    const amount = money(row.amount);
    if (amount === undefined || amount === null || amount <= 0) return { error: "مبلغ الخصم لازم يبقى رقم أكبر من صفر." };
    const old = typeof row.id === "string" ? before.get(row.id) : undefined;
    charges.push({ id: old?.id ?? makeId(), kind: row.kind, amount, note: text(row.note, 200), at: old?.at ?? now.toISOString() });
  }
  const collected = money(input.collected);
  if (collected === undefined) return { error: "المبلغ اللي حصّلتيه لازم يبقى رقم صفر أو أكتر." };
  const collectedAt = collected === null ? null : current?.collected === collected && current.collectedAt ? current.collectedAt : now.toISOString();
  // Not sent (the couriers page saves the box without it): kept as it was.
  const paid = input.customerPaid === undefined ? current?.customerPaid ?? null : money(input.customerPaid);
  if (paid === undefined) return { error: "المبلغ اللي العميلة دفعته لازم يبقى رقم صفر أو أكتر." };
  const customerPaid = paid && paid > 0 ? paid : null;
  // Not sent = kept as it was, like customerPaid.
  const chargesTaken = input.chargesTaken === undefined ? current?.chargesTaken === true : input.chargesTaken === true;
  // Not sent (every window but the trip one) = kept as they were.
  let trips = current?.trips ?? [];
  if (input.trips !== undefined) {
    const checked = sanitizeTrips(input.trips, current?.trips ?? [], now, makeId);
    if ("error" in checked) return checked;
    trips = checked.trips;
  }
  if (!company && !tracking && charges.length === 0 && collected === null && !self && customerPaid === null && trips.length === 0) return { shipment: undefined };
  return { shipment: { company, tracking, charges, collected, collectedAt, ...(self ? { self: true } : {}), ...(customerPaid ? { customerPaid } : {}), ...(chargesTaken ? { chargesTaken: true } : {}), ...(trips.length ? { trips } : {}) } };
}

const TRIP_ID = /^t[\da-z]{4,24}$/;
const RETURN_ID = /^r[\da-z]{4,24}$/;
const newTripId = () => `t${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

/** The trips from the trip window (the whole list each time). A return can ride on one trip only. */
function sanitizeTrips(raw: unknown, current: ExchangeTrip[], now: Date, makeId: () => string): { trips: ExchangeTrip[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > 10) return { error: "مشاوير التبديل مش مظبوطة." };
  const before = new Map(current.map((trip) => [trip.id, trip]));
  const carried = new Set<string>();
  const trips: ExchangeTrip[] = [];
  for (const item of raw) {
    const row = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
    if (!row) return { error: "مشاوير التبديل مش مظبوطة." };
    const old = typeof row.id === "string" && TRIP_ID.test(row.id) ? before.get(row.id) : undefined;
    const stage = TRIP_STAGES.find((entry) => entry.id === row.stage)?.id;
    if (!stage) return { error: "اختاري حالة مشوار التبديل." };
    const feeBy = TRIP_FEE_BY.find((entry) => entry.id === row.feeBy)?.id;
    if (!feeBy) return { error: "مين دفع شحن مشوار التبديل؟" };
    const fee = money(row.fee);
    if (fee === undefined || fee === null) return { error: "شحن مشوار التبديل لازم يبقى رقم صفر أو أكتر." };
    const share = feeBy === "split" ? money(row.customerShare) : null;
    if (feeBy === "split" && (share === undefined || share === null || share > fee)) return { error: "اكتبي العميلة دفعت كام من الشحن (مش أكتر من الشحن كله)." };
    const ids = Array.isArray(row.returnIds) ? row.returnIds : [];
    if (ids.length > 40 || ids.some((id) => typeof id !== "string" || !RETURN_ID.test(id))) return { error: "القطع اللي في المشوار مش مظبوطة." };
    for (const id of ids as string[]) {
      if (carried.has(id)) return { error: "نفس القطعة في مشوارين تبديل." };
      carried.add(id);
    }
    const charges = parseCharges(row.charges, old?.charges ?? [], now, makeId);
    if ("error" in charges) return charges;
    const collected = money(row.collected);
    if (collected === undefined) return { error: "المبلغ اللي حصّلتيه لازم يبقى رقم صفر أو أكتر." };
    const collectedAt = collected === null ? null : old?.collected === collected && old.collectedAt ? old.collectedAt : now.toISOString();
    const chargesTaken = row.chargesTaken === undefined ? old?.chargesTaken === true : row.chargesTaken === true;
    trips.push({
      id: old?.id ?? newTripId(), company: text(row.company, 60), tracking: text(row.tracking, 60), ...(row.self === true ? { self: true } : {}),
      stage, fee, feeBy, ...(feeBy === "split" ? { customerShare: share as number } : {}), returnIds: ids as string[], charges: charges.charges, collected, collectedAt, ...(chargesTaken ? { chargesTaken: true } : {}),
      note: text(row.note, 200), at: old?.at ?? now.toISOString(),
    });
  }
  return { trips };
}

/** Extra money the company kept on a trip (the whole list each time): existing ones keep their id and time. */
function parseCharges(raw: unknown, current: ShipmentCharge[], now: Date, makeId: () => string): { charges: ShipmentCharge[] } | { error: string } {
  const list = raw === undefined ? [] : raw;
  if (!Array.isArray(list) || list.length > 20) return { error: "الخصومات مش مظبوطة." };
  const before = new Map(current.map((charge) => [charge.id, charge]));
  const charges: ShipmentCharge[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) return { error: "الخصومات مش مظبوطة." };
    const row = item as Record<string, unknown>;
    if (!isChargeKind(row.kind)) return { error: "اختاري نوع الخصم." };
    const amount = money(row.amount);
    if (amount === undefined || amount === null || amount <= 0) return { error: "مبلغ الخصم لازم يبقى رقم أكبر من صفر." };
    const old = typeof row.id === "string" ? before.get(row.id) : undefined;
    charges.push({ id: old?.id ?? makeId(), kind: row.kind, amount, note: text(row.note, 200), at: old?.at ?? now.toISOString() });
  }
  return { charges };
}

export const chargesTotal = (shipment: Shipment | null | undefined) => round((shipment?.charges ?? []).reduce((sum, charge) => sum + charge.amount, 0));

export type ShipStage = "not-handed" | "with-courier" | "delivered" | "returned" | "cancelled";
export const SHIP_STAGES: { id: ShipStage; label: string }[] = [
  { id: "not-handed", label: "لسه مراحش للشركة" },
  { id: "with-courier", label: "مع شركة الشحن" },
  { id: "delivered", label: "اتسلم للعميلة" },
  { id: "returned", label: "رجع مرتجع" },
  { id: "cancelled", label: "اتلغى" },
];
export const stageLabel = (stage: ShipStage) => SHIP_STAGES.find((item) => item.id === stage)?.label ?? stage;

type ShipOrder = {
  status: OrderStatus;
  courier: Courier | null;
  total: number | null;
  value: number;
  shippingCost: number | null;
  governorate: string;
  deposit: Deposit | null;
  returns?: PieceReturn[];
  shipment: Shipment | null;
  /** Paid for this order through company transfers (one payment covering several orders), less what the company
   *  deducted for it from a transfer; see CourierTransfer. */
  transferred?: number;
  /** Charges on this order entered as deductions in a transfer (see ledgerChargesByOrder). */
  ledgerCharges?: number;
  /** The same two, per exchange trip (by trip id). */
  tripLedger?: Record<string, TripLedger>;
};
export type TripLedger = { transferred: number; charges: number };

export function shipStage(order: Pick<ShipOrder, "status" | "courier">): ShipStage {
  if (order.status === "cancelled") return "cancelled";
  if (order.status === "returned") return "returned";
  if (order.status === "delivered") return "delivered";
  return order.courier?.handedAt ? "with-courier" : "not-handed";
}

/**
 * Money with the shipping company for one order:
 * - `collection`: what it collects from the customer (shipping included, less deposit and returned pieces);
 * - `fee`: the shipping it keeps; `charges`: the extra it kept;
 * - `owed`: what it should pay over (null while the order is not finished, i.e. not received and not returned);
 * - `expected`: what it will pay over once received (for orders still on the way);
 * - `remaining`: owed − collected (null while not finished);
 * - `extra`: collected above what was owed on a finished order — gain from the shipping difference (0 otherwise);
 * - `customerPaid`: what the customer paid the store herself (outside the company's account; a gain on the order).
 */
export function shipmentMoney(order: ShipOrder) {
  const stage = shipStage(order);
  const self = order.shipment?.self === true;
  const guessed = order.shippingCost === null ? governorateShippingFee(order.governorate) : null;
  const shipping = order.shippingCost ?? guessed ?? 0;
  // Pieces given back come off (pieces taken instead add); value already counts both. Pieces carried by a later
  // exchange trip are settled on that trip, not here (this delivery collected the order as it was).
  const onTrips = tripReturnIds(order.shipment);
  const own = onTrips.size ? (order.returns ?? []).filter((item) => !onTrips.has(item.id)) : order.returns;
  const total = order.total !== null ? order.total - netReturned(own) : order.value + netReturned(order.returns) - netReturned(own) + shipping;
  // A difference settled with the customer directly (not through the company): it collected that much less / more.
  const collection = Math.max(0, round(total - (order.deposit?.amount ?? 0) - settledDirectly(own)));
  const charges = round(chargesTotal(order.shipment) + (order.ledgerCharges ?? 0));
  // Delivered by the store: nobody keeps the shipping or the charges out of the collection.
  const fee = self ? 0 : shipping;
  const expected = round(collection - fee - (self ? 0 : charges));
  // Collected = what was typed on the order itself + its share of company transfers.
  const manualCollected = order.shipment?.collected ?? null;
  const transferred = round(order.transferred ?? 0);
  const collected = manualCollected === null && transferred === 0 ? null : round((manualCollected ?? 0) + transferred);
  // A returned order, or a cancelled one the company charged or already paid for, owes the store nothing: what was
  // paid for it goes back to the company (remaining below zero = due to the company), never counted as gain.
  const backToCompany = stage === "returned" || (stage === "cancelled" && (charges > 0 || (collected ?? 0) > 0));
  const owed = stage === "delivered" ? expected : backToCompany ? (self || charges === 0 ? 0 : round(-charges)) : null;
  // The shipping-difference gain exists only on a received order.
  const extra = stage === "delivered" && owed !== null ? Math.max(0, round((collected ?? 0) - Math.max(owed, 0))) : 0;
  const customerPaid = round(order.shipment?.customerPaid ?? 0);
  const open = owed === null ? null : round(owed - (collected ?? 0));
  // Due to the company on a returned / cancelled order, and she ticked "the company took it": only what is still open
  // (a deduction already entered in a transfer is not taken twice).
  const taken = order.shipment?.chargesTaken === true && backToCompany && open !== null && open < 0 ? round(-open) : 0;
  return { stage, self, collection, fee, charges, expected, owed, collected, manualCollected, transferred, extra, customerPaid, taken, remaining: open === null ? null : round(open + taken) };
}

/**
 * Money of one exchange trip, in the same shape as shipmentMoney (so the company page treats it as a row of its own):
 * - collection: the difference of the pieces it carries (she pays more → collected; less → given back to her) plus
 *   the part of the trip's shipping she paid (all of it, none, or her share when it was split); nothing when the trip came back (the exchange did not happen);
 * - owed = collection − shipping − charges (below zero = the store owes the company);
 * - cost: what the trip costs the order's profit: its charges, plus the part of its shipping the store paid (all of it
 *   when the trip came back, as she paid nothing).
 */
export function tripMoney(order: Pick<ShipOrder, "returns">, trip: ExchangeTrip, ledger: TripLedger = { transferred: 0, charges: 0 }) {
  const stage: ShipStage = trip.stage;
  const carried = (order.returns ?? []).filter((item) => trip.returnIds.includes(item.id) && item.via !== "me");
  const difference = round(carried.reduce((sum, item) => sum + returnDifference(item), 0));
  const fee = trip.fee;
  const charges = round(chargesTotal(trip) + ledger.charges);
  const herShare = tripCustomerShare(trip);
  const collection = stage === "returned" ? 0 : round(difference + herShare);
  const expected = round(collection - fee - charges);
  const manualCollected = trip.collected;
  const transferred = round(ledger.transferred);
  const collected = manualCollected === null && transferred === 0 ? null : round((manualCollected ?? 0) + transferred);
  const owed = stage === "with-courier" ? null : expected;
  const extra = stage === "delivered" && owed !== null ? Math.max(0, round((collected ?? 0) - Math.max(owed, 0))) : 0;
  const open = owed === null ? null : round(owed - (collected ?? 0));
  const taken = trip.chargesTaken === true && owed !== null && owed < 0 && open !== null && open < 0 ? round(-open) : 0;
  const cost = round(charges + (stage === "returned" ? fee : fee - herShare));
  return { stage, self: trip.self === true, collection, fee, charges, expected, owed, collected, manualCollected, transferred, extra, customerPaid: 0, taken, remaining: open === null ? null : round(open + taken), cost, difference };
}

/** One line of a company's account: the order's first delivery, or one of its exchange trips. */
export type ShipEntry = { key: string; company: string; trip: ExchangeTrip | null; value: ReturnType<typeof shipmentMoney> };

/** The order's delivery and its exchange trips, each with its own money (nothing when it has no shipping box). */
export function shipEntries(order: ShipOrder & { orderId?: string }): ShipEntry[] {
  if (!order.shipment) return [];
  const id = order.orderId ?? "";
  return [
    { key: id, company: order.shipment.company, trip: null, value: shipmentMoney(order) },
    ...(order.shipment.trips ?? []).map((trip) => ({ key: tripKey(id, trip.id), company: trip.company, trip, value: tripMoney(order, trip, order.tripLedger?.[trip.id]) })),
  ];
}

/** What the order's exchange trips add to its money: their cost (a charge on the profit) and their shipping gain. */
export function tripsTotals(order: { orderId?: string; returns?: PieceReturn[]; shipment?: Shipment | null }, transferred: Record<string, number> = {}, ledgerCharges: Record<string, number> = {}) {
  let cost = 0;
  let gain = 0;
  for (const trip of order.shipment?.trips ?? []) {
    const key = tripKey(order.orderId ?? "", trip.id);
    const money = tripMoney(order, trip, { transferred: transferred[key] ?? 0, charges: ledgerCharges[key] ?? 0 });
    cost += money.cost;
    gain += money.extra;
  }
  return { cost: round(cost), gain: round(gain) };
}

export type CompanyTotals = {
  company: string;
  orders: number;
  /** Orders per stage. */
  stages: Record<ShipStage, number>;
  /** Still with the company: what it will pay over once they are received. */
  onTheWay: number;
  charges: number;
  /** Charges on the company as a whole (not on one order): they come off what it owes. */
  companyCharges: number;
  /** Finished orders (received or returned): what it owes (less the company charges), what came in, what is left. */
  owed: number;
  collected: number;
  remaining: number;
  /** Finished orders still not (fully) paid. */
  openOrders: number;
  /** Gain from the shipping difference: collected above what was owed, over its orders. */
  extra: number;
};

export const NO_COMPANY = "";

/**
 * Totals per company, over the orders that have a shipping box (older orders, settled before this existed, stay out).
 * A box without a company name counts under "".
 */
export function companyTotals(orders: (ShipOrder & { orderId?: string })[], companyCharges: Pick<CompanyCharge, "company" | "amount">[] = [], settled: Record<string, number> = {}): CompanyTotals[] {
  const map = new Map<string, CompanyTotals>();
  const rowOf = (company: string) => {
    if (!map.has(company)) map.set(company, { company, orders: 0, stages: { "not-handed": 0, "with-courier": 0, delivered: 0, returned: 0, cancelled: 0 }, onTheWay: 0, charges: 0, companyCharges: 0, owed: 0, collected: 0, remaining: 0, openOrders: 0, extra: 0 });
    return map.get(company)!;
  };
  for (const charge of companyCharges) {
    const row = rowOf(charge.company);
    row.companyCharges += charge.amount;
    row.owed -= charge.amount;
    row.remaining -= charge.amount;
  }
  // Company charges the company already took back from a transfer: the transfer came in that much short.
  for (const [company, amount] of Object.entries(settled)) {
    const row = rowOf(company);
    row.collected -= amount;
    row.remaining += amount;
  }
  for (const { company, value } of orders.flatMap(shipEntries)) {
    const row = rowOf(company);
    row.orders += 1;
    row.stages[value.stage] += 1;
    row.charges += value.charges;
    row.extra += value.extra;
    if (value.stage === "with-courier") row.onTheWay += value.expected;
    if (value.owed !== null) {
      row.owed += value.owed;
      // What the company took back for an order counts as money that came back out (like a transfer deduction).
      row.collected += (value.collected ?? 0) - value.taken;
      // The shipping-difference gain is not "left to collect" (it is counted as profit), so it is added back here.
      const left = round((value.remaining ?? 0) + value.extra);
      row.remaining += left;
      if (Math.abs(left) >= 0.01) row.openOrders += 1;
    } else if (value.collected !== null) row.collected += value.collected;
  }
  return [...map.values()]
    .map((row) => ({ ...row, onTheWay: round(row.onTheWay), charges: round(row.charges), companyCharges: round(row.companyCharges), extra: round(row.extra), owed: round(row.owed), collected: round(row.collected), remaining: round(row.remaining) }))
    .toSorted((a, b) => (a.company === NO_COMPANY ? 1 : b.company === NO_COMPANY ? -1 : b.orders - a.orders || a.company.localeCompare(b.company, "ar")));
}

/** Company names used before (for the picker), most used first. */
export function knownCompanies(orders: { shipment: Shipment | null }[]) {
  const counts = new Map<string, number>();
  const add = (name: string) => { if (name) counts.set(name, (counts.get(name) ?? 0) + 1); };
  for (const order of orders) {
    add(order.shipment?.company ?? "");
    for (const trip of order.shipment?.trips ?? []) add(trip.company);
  }
  return [...counts.entries()].toSorted((a, b) => b[1] - a[1]).map(([name]) => name);
}

/** A shipping company saved in the "شركات الشحن" table: offered when an order is given to a company. */
export type CourierCompany = {
  id: string;
  name: string;
  phone: string;
  note: string;
  /** The store's own scooter / private courier: picking it marks the order "delivered by us". */
  self: boolean;
  createdAt: string;
};

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Checks a company from the table form: a name (2+ letters), an optional phone and note. */
export function sanitizeCourierCompany(raw: unknown, id: string, now: Date, createdAt?: string): CourierCompany | { error: string } {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = clean(input.name, 60);
  if (name.length < 2) return { error: "اكتبي اسم الشركة." };
  const phone = clean(input.phone, 30);
  if (phone && !/^[\d+\-\s()]+$/.test(phone)) return { error: "رقم التليفون أرقام بس." };
  return { id, name, phone, note: clean(input.note, 200), self: input.self === true, createdAt: createdAt ?? now.toISOString() };
}

/** Same name, ignoring extra spaces and letter case. */
export const sameCompany = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

// ── The company's own ledger (not stored on the orders) ─────────────────────
// - A transfer: one payment from the company that covers several orders. She enters the amount and splits it over
//   the orders it pays for; each order's "collected" = what she typed on the order + its shares of transfers.
//   Deleting a transfer removes exactly its shares, nothing else.
// - A company charge: money the company kept that belongs to no single order (a fee, a pickup, a fine). It comes off
//   what the company owes and off the period's net profit, on its date.

// - A deduction: money the company kept out of a transfer. Orders − deductions = what actually came in. Each kind:
//   · "due": money the store owed the company on one order (a returned / cancelled order already paid or charged, or a
//     charge added after the order was paid) — it only comes off that order's collected, closing what is due;
//   · "charge": a company charge already recorded (chargeId) — it closes it (comes off the company's collected);
//   · a new one (return shipping, weight, fine, fee, other): on an order it is that order's charge (a cost) and comes
//     off its collected; with no order it is a company charge on the transfer's day and closes at once.
//   Deleting the transfer removes its deductions with it: everything goes back to how it was.
export type TransferAllocation = { orderId: string; amount: number };
export const DEDUCTION_KINDS = [
  { id: "due", label: "مستحق للشركة على أوردر" },
  { id: "charge", label: "مصاريف على الشركة متسجلة" },
  { id: "return", label: "شحن مرتجع" },
  { id: "weight", label: "زيادة وزن" },
  { id: "penalty", label: "غرامة" },
  { id: "fee", label: "رسوم" },
  { id: "other", label: "أخرى" },
] as const;
export type DeductionKind = (typeof DEDUCTION_KINDS)[number]["id"];
/** The kinds typed as a new deduction (the other two close something already there). */
export const NEW_DEDUCTION_KINDS = DEDUCTION_KINDS.filter((kind) => kind.id !== "due" && kind.id !== "charge");
export const deductionLabel = (kind: DeductionKind) => DEDUCTION_KINDS.find((item) => item.id === kind)?.label ?? kind;
const isNewDeduction = (kind: DeductionKind) => kind !== "due" && kind !== "charge";
export type TransferDeduction = { id: string; kind: DeductionKind; amount: number; orderId: string | null; chargeId: string | null; note: string };
export type CourierTransfer = { id: string; company: string; amount: number; date: string; note: string; allocations: TransferAllocation[]; deductions?: TransferDeduction[]; createdAt: string };

export const COMPANY_CHARGE_KINDS = [
  { id: "fee", label: "رسوم / اشتراك" },
  { id: "pickup", label: "بيك أب" },
  { id: "penalty", label: "غرامة" },
  { id: "other", label: "مصاريف تانية" },
] as const;
export type CompanyChargeKind = (typeof COMPANY_CHARGE_KINDS)[number]["id"];
export type CompanyCharge = { id: string; company: string; kind: CompanyChargeKind; amount: number; date: string; note: string; createdAt: string };
export const companyChargeLabel = (kind: CompanyChargeKind) => COMPANY_CHARGE_KINDS.find((item) => item.id === kind)?.label ?? kind;

const ORDER_ID = /^[A-Za-z0-9_-]{3,64}$/;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const positive = (value: unknown) => {
  const amount = money(value);
  return amount !== undefined && amount !== null && amount > 0 ? amount : null;
};

/** A transfer from the form: company, amount, day, and how it splits over the orders (the shares must add up to it). */
export function sanitizeTransfer(raw: unknown, id: string, now: Date): CourierTransfer | { error: string } {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const company = clean(input.company, 60);
  if (company.length < 2) return { error: "شركة الشحن مطلوبة." };
  const amount = positive(input.amount);
  if (amount === null) return { error: "مبلغ التحويل لازم يبقى رقم أكبر من صفر." };
  if (!isDay(input.date)) return { error: "تاريخ التحويل مطلوب." };
  const list = Array.isArray(input.allocations) ? input.allocations : [];
  if (list.length === 0) return { error: "مطلوب تحديد الأوردرات اللي التحويل بيغطيها." };
  if (list.length > 500) return { error: "أوردرات كتير أوي في تحويل واحد." };
  const seen = new Set<string>();
  const allocations: TransferAllocation[] = [];
  for (const item of list) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const orderId = typeof row.orderId === "string" ? row.orderId : "";
    if (!ORDER_ID.test(orderId) || seen.has(orderId)) return { error: "في أوردر مش مظبوط في التحويل." };
    const share = positive(row.amount);
    if (share === null) return { error: `مطلوب المبلغ المحوّل للأوردر ${orderId}.` };
    seen.add(orderId);
    allocations.push({ orderId, amount: share });
  }
  const rawDeductions = input.deductions === undefined || input.deductions === null ? [] : input.deductions;
  if (!Array.isArray(rawDeductions) || rawDeductions.length > 100) return { error: "الخصومات مش مظبوطة." };
  const deductions: TransferDeduction[] = [];
  const dueOrders = new Set<string>();
  const closedCharges = new Set<string>();
  for (const item of rawDeductions) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const kind = DEDUCTION_KINDS.find((entry) => entry.id === row.kind)?.id;
    if (!kind) return { error: "اختاري نوع الخصم." };
    const share = positive(row.amount);
    if (share === null) return { error: "مبلغ كل خصم لازم يبقى رقم أكبر من صفر." };
    const orderId = typeof row.orderId === "string" && row.orderId !== "" ? row.orderId : null;
    if (orderId !== null && !ORDER_ID.test(orderId)) return { error: "في أوردر مش مظبوط في الخصومات." };
    const chargeId = typeof row.chargeId === "string" && row.chargeId !== "" ? row.chargeId : null;
    if (kind === "due") {
      if (orderId === null) return { error: "الخصم المستحق للشركة لازم يكون على أوردر." };
      if (dueOrders.has(orderId)) return { error: `الأوردر ${orderId} متكرر في الخصومات.` };
      dueOrders.add(orderId);
    }
    if (kind === "charge") {
      if (chargeId === null || !ORDER_ID.test(chargeId) || orderId !== null) return { error: "اختاري المصاريف المتسجلة على الشركة." };
      if (closedCharges.has(chargeId)) return { error: "نفس المصاريف متكررة في الخصومات." };
      closedCharges.add(chargeId);
    } else if (chargeId !== null) return { error: "الخصومات مش مظبوطة." };
    deductions.push({ id: `d${deductions.length + 1}`, kind, amount: share, orderId, chargeId, note: clean(row.note, 200) });
  }
  const sum = round(allocations.reduce((total, row) => total + row.amount, 0));
  const kept = round(deductions.reduce((total, row) => total + row.amount, 0));
  if (Math.abs(round(sum - kept) - amount) >= 0.01) {
    return { error: kept > 0 ? `الأوردرات (${sum}) ناقص الخصومات (${kept}) لازم يساوي المبلغ اللي وصل (${amount}).` : `مجموع الأوردرات (${sum}) لازم يساوي مبلغ التحويل (${amount}).` };
  }
  return { id, company, amount, date: input.date, note: clean(input.note, 200), allocations, ...(deductions.length > 0 ? { deductions } : {}), createdAt: now.toISOString() };
}

export function sanitizeCompanyCharge(raw: unknown, id: string, now: Date): CompanyCharge | { error: string } {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const company = clean(input.company, 60);
  if (company.length < 2) return { error: "شركة الشحن مطلوبة." };
  if (!COMPANY_CHARGE_KINDS.some((kind) => kind.id === input.kind)) return { error: "نوع المصاريف مطلوب." };
  const amount = positive(input.amount);
  if (amount === null) return { error: "المبلغ لازم يبقى رقم أكبر من صفر." };
  if (!isDay(input.date)) return { error: "التاريخ مطلوب." };
  return { id, company, kind: input.kind as CompanyChargeKind, amount, date: input.date, note: clean(input.note, 200), createdAt: now.toISOString() };
}

/** orderId → paid through transfers, less what the company deducted for that order. */
export function transferredByOrder(transfers: Pick<CourierTransfer, "allocations" | "deductions">[]): Record<string, number> {
  const result: Record<string, number> = {};
  const add = (orderId: string, amount: number) => { result[orderId] = round((result[orderId] ?? 0) + amount); };
  for (const transfer of transfers) {
    for (const row of transfer.allocations) add(row.orderId, row.amount);
    for (const row of transfer.deductions ?? []) if (row.orderId) add(row.orderId, -row.amount);
  }
  return result;
}

/** orderId → charges entered as new deductions in a transfer (a cost on that order, like its own charges). */
export function ledgerChargesByOrder(transfers: Pick<CourierTransfer, "deductions">[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const transfer of transfers) for (const row of transfer.deductions ?? []) if (row.orderId && isNewDeduction(row.kind)) result[row.orderId] = round((result[row.orderId] ?? 0) + row.amount);
  return result;
}

/** New deductions on no order: charges on the company, dated on their transfer's day. */
export const transferCompanyCharges = (transfers: Pick<CourierTransfer, "id" | "company" | "date" | "deductions">[]) =>
  transfers.flatMap((transfer) => (transfer.deductions ?? []).filter((row) => !row.orderId && isNewDeduction(row.kind)).map((row) => ({ id: `${transfer.id}:${row.id}`, transferId: transfer.id, company: transfer.company, kind: row.kind, amount: row.amount, date: transfer.date, note: row.note })));

/** company → company charges the company already took out of a transfer (recorded ones closed + new ones). */
export function settledByCompany(transfers: Pick<CourierTransfer, "company" | "deductions">[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const transfer of transfers) for (const row of transfer.deductions ?? []) if (!row.orderId) result[transfer.company] = round((result[transfer.company] ?? 0) + row.amount);
  return result;
}

/** Recorded company charges already closed by a transfer (each closes once). */
export const closedChargeIds = (transfers: Pick<CourierTransfer, "deductions">[]) => new Set(transfers.flatMap((transfer) => (transfer.deductions ?? []).flatMap((row) => (row.kind === "charge" && row.chargeId ? [row.chargeId] : []))));

/** Everything the ledger changes, in one place: what each page needs from transfers and company charges. */
export function ledgerEffects(ledger: { transfers: CourierTransfer[]; charges: CompanyCharge[] }) {
  return {
    transferred: transferredByOrder(ledger.transfers),
    orderCharges: ledgerChargesByOrder(ledger.transfers),
    /** Recorded company charges + new deductions on no order. */
    companyCharges: [...ledger.charges.map((charge) => ({ company: charge.company, amount: charge.amount, date: charge.date })), ...transferCompanyCharges(ledger.transfers)],
    settled: settledByCompany(ledger.transfers),
    closed: closedChargeIds(ledger.transfers),
  };
}

/** Company charges whose day falls in the range (inclusive; open ends allowed). */
export const companyChargesIn = (charges: Pick<CompanyCharge, "date" | "amount">[], from: string | null, to: string | null) =>
  round(charges.filter((charge) => (!from || charge.date >= from) && (!to || charge.date <= to)).reduce((sum, charge) => sum + charge.amount, 0));
