"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { ArrowDownToLine, Check, Plus, Receipt, RefreshCw, Trash2, Truck, X } from "lucide-react";

import type { UnifiedOrder } from "@/lib/all-orders";
import { formatEGP } from "@/lib/format";
import { returnDifference } from "@/lib/order-returns";
import { findProduct } from "@/lib/site-data";
import { CHARGE_KINDS, COMPANY_CHARGE_KINDS, NEW_DEDUCTION_KINDS, SHIP_STAGES, chargeLabel, closedChargeIds, companyChargeLabel, companyTotals, deductionLabel, isChargeKind, knownCompanies, ledgerEffects, sameCompany, shipEntries, shipmentMoney, stageLabel, tripCustomerShare, tripMoney, tripStageLabel, TRIP_FEE_BY, TRIP_STAGES, type ChargeKind, type CompanyCharge, type ExchangeTrip, type ShipmentCharge, type TripFeeBy, type TripStage, type CompanyChargeKind, type CourierCompany, type CourierTransfer, type DeductionKind, type Shipment, type ShipStage } from "@/lib/shipment";

const cairoTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" }) : "—");
const companyName = (company: string) => company || "من غير شركة";
/** Below zero the company takes it back from a coming transfer (a returned order's charges): said in words, not with a minus sign. */
const owedText = (amount: number) => (amount < -0.005 ? `الشركة تخصم ${formatEGP(-amount)}` : formatEGP(amount));
const takenText = (amount: number) => `الشركة خصمت ${formatEGP(amount)} ✓`;
/**
 * What is left: positive = still to come in; below zero = either the store owes the company (nothing owed to it,
 * a returned order's charges) or more came in than owed — the gain from the shipping difference, counted as profit.
 */
const leftText = (value: { owed: number | null; remaining: number | null; extra?: number }) => {
  const left = value.remaining ?? 0;
  if (left >= -0.005) return formatEGP(left);
  if ((value.extra ?? 0) > 0) return `مكسب من فرق الشحن ${formatEGP(-left)}`;
  // A returned / cancelled order's charges (old wording), or money paid for it that goes back to the company.
  return (value.owed ?? 0) < 0 ? `الشركة هتخصم ${formatEGP(-left)}` : `مستحق للشركة ${formatEGP(-left)}`;
};
/**
 * A company's total left (gains already taken out, see companyTotals): below zero means its own charges, or a returned
 * order's, are still to come off a coming transfer — the store owes it, never a gain.
 */
const companyLeftText = (left: number) => (left >= -0.005 ? formatEGP(left) : `مستحق للشركة ${formatEGP(-left)}`);
const gainText = (extra: number) => `+ ${formatEGP(extra)} مكسب من فرق الشحن`;
const urlOf = (order: Pick<UnifiedOrder, "source" | "orderId">) => (order.source === "site" ? `/api/admin/orders/${order.orderId}` : `/api/admin/old-orders/${order.orderId}`);

async function saveShipment(order: Pick<UnifiedOrder, "source" | "orderId">, shipment: object | null) {
  const response = await fetch(urlOf(order), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shipment }) });
  if (response.status === 401) return { unauthorized: true as const };
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) return { error: (result?.error?.message as string | undefined) ?? "مقدرناش نحفظ." };
  return { shipment: (result.order?.shipment ?? null) as Shipment | null };
}

/**
 * Saves one line of a company's account with some fields changed: the order's own box, or one of its exchange trips
 * (the box is sent whole each time; customerPaid and chargesTaken of the box are kept when not sent).
 */
async function saveEntry(row: { order: UnifiedOrder; trip: ExchangeTrip | null }, change: { collected?: number | null; charges?: (ShipmentCharge | { kind: ChargeKind; amount: number; note: string })[]; chargesTaken?: boolean }) {
  const shipment = row.order.shipment ?? { company: "", tracking: "", charges: [], collected: null, collectedAt: null };
  const base = { company: shipment.company, tracking: shipment.tracking, charges: shipment.charges, collected: shipment.collected, self: shipment.self === true };
  if (!row.trip) return saveShipment(row.order, { ...base, ...change });
  const id = row.trip.id;
  return saveShipment(row.order, { ...base, trips: (shipment.trips ?? []).map((trip) => (trip.id === id ? { ...trip, ...change } : trip)) });
}

/** On the order card: the company, where the order is, what it kept and what it paid over. */
/** `showMoney`: what the company owes / paid / the gain ("الفلوس" permission); tracking is shown to everyone with "الأوردرات". */
export function ShipmentBox({ order, showMoney = true }: { order: UnifiedOrder; showMoney?: boolean }) {
  if (!order.shipment) return null;
  const value = shipmentMoney(order);
  const { shipment } = order;
  return (
    <section className="order-shipment" aria-label="شركة الشحن">
      <h4><Truck size={15} aria-hidden="true" /> {companyName(shipment.company)}{shipment.self && <small className="admin-muted">(وصّلناه بنفسنا)</small>} <span className={`ship-stage ${value.stage}`}>{stageLabel(value.stage)}</span>{shipment.tracking && <small className="mono" dir="ltr">#{shipment.tracking}</small>}</h4>
      {shipment.charges.length > 0 && (
        <ul>
          {shipment.charges.map((charge) => <li key={charge.id}><span>{chargeLabel(charge.kind)}{charge.note && <small className="admin-muted"> · {charge.note}</small>}</span><span className="price">− {formatEGP(charge.amount)}</span></li>)}
        </ul>
      )}
      {showMoney && <ShipmentMoneyLine value={value} collectedAt={shipment.collectedAt} />}
      {showMoney && <p className="order-shipment-money"><CustomerPaidNote value={value} /></p>}
      <TripLines order={order} showMoney={showMoney} />
    </section>
  );
}

/** Each exchange trip of the order: company, where it is, its shipping and who paid it, and its money. */
function TripLines({ order, showMoney }: { order: UnifiedOrder; showMoney: boolean }) {
  const trips = order.shipment?.trips ?? [];
  if (trips.length === 0) return null;
  return (
    <ul className="order-trips">
      {trips.map((trip, index) => {
        const value = tripMoney(order, trip, order.tripLedger?.[trip.id]);
        const left = value.remaining;
        return (
          <li key={trip.id}>
            <p><strong>مشوار تبديل {trips.length > 1 ? index + 1 : ""}</strong> · {companyName(trip.company)}{trip.self && <small className="admin-muted"> (بتاعنا)</small>} <span className={`ship-stage ${trip.stage}`}>{tripStageLabel(trip.stage)}</span>{trip.tracking && <small className="mono" dir="ltr"> #{trip.tracking}</small>}</p>
            <p className="admin-muted small">شحن المشوار {formatEGP(trip.fee)} ({feeByText(trip)}){trip.charges.length > 0 && <> · خصومات − {formatEGP(value.charges)}</>}{trip.note && <> · {trip.note}</>}</p>
            {showMoney && (
              <p className={`order-shipment-money${left !== null && Math.abs(left) < 0.01 ? " done" : " open"}`}>
                {value.collection < 0 ? <>بيرجّع للعميلة {formatEGP(-value.collection)}</> : <>بيتحصّل {formatEGP(value.collection)}</>}
                {" · "}{value.owed === null ? <>هتحوّلك لما يخلص: {owedText(value.expected)}</> : <>{value.owed < 0 ? "الشركة تخصم" : "المفروض تحوّلك"} <strong>{formatEGP(Math.abs(value.owed))}</strong> · حصّلتي <strong>{formatEGP(value.collected ?? 0)}</strong> · {left !== null && Math.abs(left) < 0.01 ? <strong className="admin-positive">خلصت ✓</strong> : value.extra > 0 ? <strong className="admin-positive">{gainText(value.extra)}</strong> : value.taken > 0 ? <strong className="admin-positive">{takenText(value.taken)}</strong> : <>فاضل <strong>{leftText(value)}</strong></>}</>}
                {value.cost > 0 && <> · <span className="admin-negative">على مكسب الأوردر − {formatEGP(value.cost)}</span></>}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The other part of a split shipping (blank while the total or the part is not a number). */
function rest(total: string, part: string) {
  const left = Number(total) - Number(part);
  return total.trim() === "" || part.trim() === "" || !Number.isFinite(left) ? "" : String(Math.max(0, Math.round(left * 100) / 100));
}

/** Who paid a trip's shipping, in words. */
function feeByText(trip: Pick<ExchangeTrip, "fee" | "feeBy" | "customerShare">) {
  if (trip.feeBy === "customer") return "العميلة دفعته";
  if (trip.feeBy === "me") return "على حسابك";
  const hers = tripCustomerShare(trip);
  return `العميلة دفعت ${formatEGP(hers)} وانتي ${formatEGP(trip.fee - hers)}`;
}

type TripDraft = { key: number; id: string; company: string; tracking: string; self: boolean; stage: TripStage; fee: string; feeBy: TripFeeBy | ""; customerShare: string; myShare: string; returnIds: string[]; charges: ChargeDraft[]; collected: string; note: string; chargesTaken: boolean };

/** The piece a return is about, and what she took instead (for the trip's piece list). */
function returnLine(order: UnifiedOrder, item: UnifiedOrder["returns"][number]) {
  const name = order.products.find((line) => line.modelId === item.modelId)?.name ?? findProduct(item.modelId)?.name ?? item.modelId;
  const instead = item.outcome === "exchange" && item.swap ? findProduct(item.swap.modelId)?.name ?? item.swap.modelId : null;
  const difference = returnDifference(item);
  return { name, instead, difference };
}

/**
 * "مشوار تبديل": later trips of a delivered order (the new piece to her, the old one back). Each has its company,
 * its shipping and who paid it, the exchanged pieces it carries (their difference is collected on it), its charges and
 * what came in for it. The whole list is saved at once.
 */
export function TripsDialog({ order, onClose, onSaved, showMoney = true }: { order: UnifiedOrder; onClose: () => void; onSaved: (shipment: Shipment | null) => void; showMoney?: boolean }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const saved = useCourierCompanies().companies;
  const nextKey = useRef(1000);
  const exchanges = order.returns.filter((item) => item.outcome === "exchange");
  const draftOf = (trip: ExchangeTrip, key: number): TripDraft => ({
    key, id: trip.id, company: trip.company, tracking: trip.tracking, self: trip.self === true, stage: trip.stage, fee: String(trip.fee), feeBy: trip.feeBy, returnIds: trip.returnIds,
    customerShare: trip.feeBy === "split" ? String(tripCustomerShare(trip)) : "", myShare: trip.feeBy === "split" ? String(trip.fee - tripCustomerShare(trip)) : "",
    charges: trip.charges.map((charge, index) => ({ key: index, id: charge.id, kind: charge.kind, amount: String(charge.amount), note: charge.note })),
    collected: trip.collected === null ? "" : String(trip.collected), note: trip.note, chargesTaken: trip.chargesTaken === true,
  });
  const blank = (key: number, others: TripDraft[]): TripDraft => {
    const carried = new Set(others.flatMap((trip) => trip.returnIds));
    return {
      key, id: "", company: order.shipment?.company ?? "", tracking: "", self: order.shipment?.self === true, stage: "with-courier", fee: order.shippingCost === null ? "" : String(order.shippingCost), feeBy: "", customerShare: "", myShare: "",
      returnIds: exchanges.filter((item) => !carried.has(item.id)).map((item) => item.id), charges: [], collected: "", note: "", chargesTaken: false,
    };
  };
  const [trips, setTrips] = useState<TripDraft[]>(() => {
    const current = order.shipment?.trips ?? [];
    return current.length ? current.map((trip, index) => draftOf(trip, index)) : [blank(0, [])];
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const setTrip = (key: number, change: Partial<TripDraft>) => { setError(""); setTrips((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row))); };
  const pick = (key: number, name: string) => {
    const match = saved?.find((item) => sameCompany(item.name, name));
    setTrip(key, { company: name, ...(match ? { self: match.self } : {}) });
  };
  const toTrip = (draft: TripDraft): ExchangeTrip => ({
    id: draft.id || `tnew${draft.key}`, company: draft.company.trim(), tracking: draft.tracking.trim(), ...(draft.self ? { self: true } : {}), stage: draft.stage,
    fee: Number(draft.fee) || 0, feeBy: draft.feeBy || "customer", ...(draft.feeBy === "split" ? { customerShare: Number(draft.customerShare) || 0 } : {}), returnIds: draft.returnIds,
    charges: draft.charges.map((row) => ({ id: row.id || `new${row.key}`, kind: row.kind, amount: Number(row.amount) || 0, note: row.note, at: "" })),
    collected: draft.collected.trim() === "" || !Number.isFinite(Number(draft.collected)) ? null : Number(draft.collected), collectedAt: null, ...(draft.chargesTaken ? { chargesTaken: true } : {}), note: draft.note, at: "",
  });

  async function save() {
    if (!order.shipment) return setError("حددي شركة الشحن للأوردر الأول (زرار \"شركة الشحن\").");
    for (const [index, trip] of trips.entries()) {
      const name = trips.length > 1 ? `مشوار ${index + 1}: ` : "";
      if (!trip.feeBy) return setError(`${name}مين دفع شحن المشوار؟`);
      if (trip.fee.trim() === "" || !(Number(trip.fee) >= 0)) return setError(`${name}اكتبي شحن المشوار (صفر لو ببلاش).`);
      if (trip.feeBy === "split" && (trip.customerShare.trim() === "" || !(Number(trip.customerShare) >= 0) || Number(trip.customerShare) > Number(trip.fee))) return setError(`${name}اكتبي العميلة دفعت كام من الشحن (مش أكتر من الشحن كله).`);
      if (trip.charges.some((row) => !(Number(row.amount) > 0))) return setError(`${name}مبلغ كل خصم لازم يبقى أكبر من صفر.`);
      if (trip.collected.trim() !== "" && !(Number(trip.collected) >= 0)) return setError(`${name}المبلغ اللي حصّلتيه لازم يبقى رقم صفر أو أكتر.`);
    }
    setSaving(true);
    setError("");
    try {
      const shipment = order.shipment;
      const result = await saveShipment(order, {
        company: shipment.company, tracking: shipment.tracking, charges: shipment.charges, collected: shipment.collected, self: shipment.self === true,
        trips: trips.map((trip) => ({
          ...(trip.id ? { id: trip.id } : {}), company: trip.company.trim(), tracking: trip.tracking.trim(), self: trip.self, stage: trip.stage, fee: Number(trip.fee), feeBy: trip.feeBy, ...(trip.feeBy === "split" ? { customerShare: Number(trip.customerShare) } : {}), returnIds: trip.returnIds,
          charges: trip.charges.map((row) => ({ ...(row.id ? { id: row.id } : {}), kind: row.kind, amount: Number(row.amount), note: row.note })),
          collected: trip.collected.trim() === "" ? null : Number(trip.collected), chargesTaken: trip.chargesTaken, note: trip.note,
        })),
      });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "مقدرناش نحفظ.");
      onSaved(result.shipment);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-shipment-dialog order-trips-dialog" dir="rtl" aria-labelledby="order-trips-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-trips-title">مشوار تبديل <span dir="ltr" className="mono">{order.orderId}</span></h2>
            <p className="admin-muted">مشوار تاني على نفس الأوردر: المندوب بياخد القطعة الجديدة للعميلة ويرجّع القديمة. فرق سعر القطع اللي في المشوار بيتحصّل عليه هو (مش على المشوار الأول)، وشحنه يا العميلة دفعته، يا على حسابك، يا اتقسم بينكم (اللي عليكي بيتخصم من مكسب الأوردر). بيظهر في &quot;شركات الشحن&quot; سطر لوحده.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        <div className="admin-dialog-body">
          {!order.shipment && <p className="admin-flag warn">الأوردر لسه ملوش شركة شحن. حدديها الأول من زرار &quot;شركة الشحن&quot;.</p>}
          {exchanges.length === 0 && <p className="admin-flag warn">مفيش قطع متسجل إنها اتبدلت. سجّلي التبديل من &quot;رجّعت قطعة&quot; ← &quot;استبدلتها بقطعة تانية&quot; علشان فرق السعر يتحسب على المشوار.</p>}
          {trips.map((trip, index) => {
            const money = tripMoney(order, toTrip(trip), order.tripLedger?.[trip.id]);
            const others = new Set(trips.filter((row) => row.key !== trip.key).flatMap((row) => row.returnIds));
            return (
              <section key={trip.key} className="admin-detail order-trip-form" aria-label={`مشوار التبديل ${index + 1}`}>
                <div className="couriers-ledger-head">
                  <h3>مشوار تبديل {trips.length > 1 ? index + 1 : ""}</h3>
                  <button type="button" className="admin-icon-btn danger" aria-label={`امسحي مشوار التبديل ${index + 1}`} onClick={() => { if (window.confirm("مسح مشوار التبديل ده؟")) setTrips((rows) => rows.filter((row) => row.key !== trip.key)); }}><Trash2 size={16} /></button>
                </div>
                <div className="order-shipment-companies" role="group" aria-label="اختاري الشركة">
                  {saved?.map((item) => {
                    const active = sameCompany(item.name, trip.company);
                    return <button key={item.id} type="button" className={`order-shipment-company${active ? " active" : ""}`} aria-pressed={active} onClick={() => pick(trip.key, item.name)}><Truck size={15} aria-hidden="true" /><strong>{item.name}</strong>{item.self && <small>بتاعنا</small>}</button>;
                  })}
                </div>
                <div className="order-shipment-head">
                  <label className="admin-field"><span>الشركة</span><input value={trip.company} maxLength={60} placeholder="مثلاً: بوسطة" onChange={(event) => pick(trip.key, event.target.value)} /></label>
                  <label className="admin-field"><span>رقم البوليصة (اختياري)</span><input dir="ltr" value={trip.tracking} maxLength={60} onChange={(event) => setTrip(trip.key, { tracking: event.target.value })} /></label>
                  <label className="admin-field"><span>المشوار فين؟</span>
                    <select value={trip.stage} onChange={(event) => setTrip(trip.key, { stage: event.target.value as TripStage })}>
                      {TRIP_STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
                    </select>
                  </label>
                </div>
                <label className="order-shipment-self"><input type="checkbox" checked={trip.self} onChange={(event) => setTrip(trip.key, { self: event.target.checked })} /><span><strong>وصّلناه بنفسنا</strong> (اسكوتر / مندوب خاص)</span></label>
                <div className="order-shipment-head">
                  <label className="admin-field"><span>شحن المشوار (ج.م)</span><input type="number" inputMode="decimal" min={0} value={trip.fee} onChange={(event) => setTrip(trip.key, { fee: event.target.value, ...(trip.feeBy === "split" && trip.customerShare !== "" ? { myShare: rest(event.target.value, trip.customerShare) } : {}) })} /></label>
                </div>
                <fieldset className="order-refusal-whole">
                    <legend>مين دفع الشحن؟</legend>
                    {TRIP_FEE_BY.map((item) => <label key={item.id}><input type="radio" name={`trip-fee-${trip.key}`} checked={trip.feeBy === item.id} onChange={() => setTrip(trip.key, { feeBy: item.id })} /> {item.label}</label>)}
                </fieldset>
                {trip.feeBy === "split" && (
                  <div className="order-shipment-head">
                    <label className="admin-field"><span>العميلة دفعت كام؟</span><input type="number" inputMode="decimal" min={0} value={trip.customerShare} onChange={(event) => setTrip(trip.key, { customerShare: event.target.value, myShare: rest(trip.fee, event.target.value) })} /></label>
                    <label className="admin-field"><span>وانتي دفعتي كام؟ (بيتخصم من مكسبك)</span><input type="number" inputMode="decimal" min={0} value={trip.myShare} onChange={(event) => setTrip(trip.key, { myShare: event.target.value, customerShare: rest(trip.fee, event.target.value) })} /></label>
                  </div>
                )}
                <h4>القطع اللي في المشوار</h4>
                {order.returns.length === 0 ? <p className="admin-muted small">مفيش قطع مرتجعة أو متبدلة على الأوردر.</p> : (
                  <ul className="order-refusal-pieces">
                    {order.returns.map((item) => {
                      const line = returnLine(order, item);
                      const onOther = others.has(item.id);
                      const on = trip.returnIds.includes(item.id);
                      return (
                        <li key={item.id}>
                          <label>
                            <input type="checkbox" checked={on} disabled={onOther} onChange={(event) => setTrip(trip.key, { returnIds: event.target.checked ? [...trip.returnIds, item.id] : trip.returnIds.filter((id) => id !== item.id) })} />
                            <strong>{line.name}</strong> × {item.quantity}{line.instead ? <> ← بدلتها بـ <strong>{line.instead}</strong></> : <> (رجّعتلها فلوسها)</>}
                          </label>
                          <small className="admin-muted">{onOther ? "في مشوار تاني" : item.via === "me" ? "الفرق اتدفع ليكي مباشرة (مش على المشوار)" : line.difference > 0 ? `العميلة تدفع فرق ${formatEGP(line.difference)}` : line.difference < 0 ? `يرجعلها ${formatEGP(-line.difference)}` : "من غير فرق"}</small>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <h4>خصومات الشركة على المشوار</h4>
                {trip.charges.map((row, chargeIndex) => (
                  <div className="order-shipment-row" key={row.key}>
                    <label className="admin-field"><span>النوع</span>
                      <select value={row.kind} onChange={(event) => { if (isChargeKind(event.target.value)) setTrip(trip.key, { charges: trip.charges.map((item) => (item.key === row.key ? { ...item, kind: event.target.value as ChargeKind } : item)) }); }}>
                        {CHARGE_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}
                      </select>
                    </label>
                    <label className="admin-field"><span>المبلغ (ج.م)</span><input type="number" inputMode="decimal" min={0} value={row.amount} onChange={(event) => setTrip(trip.key, { charges: trip.charges.map((item) => (item.key === row.key ? { ...item, amount: event.target.value } : item)) })} /></label>
                    <label className="admin-field"><span>ملاحظة (اختياري)</span><input value={row.note} maxLength={200} onChange={(event) => setTrip(trip.key, { charges: trip.charges.map((item) => (item.key === row.key ? { ...item, note: event.target.value } : item)) })} /></label>
                    <button type="button" className="admin-icon-btn danger" aria-label={`امسحي الخصم ${chargeIndex + 1}`} onClick={() => setTrip(trip.key, { charges: trip.charges.filter((item) => item.key !== row.key) })}><Trash2 size={16} /></button>
                  </div>
                ))}
                <div className="order-shipment-picks">
                  {CHARGE_KINDS.map((kind) => <button key={kind.id} type="button" className="admin-chip" onClick={() => setTrip(trip.key, { charges: [...trip.charges, { key: nextKey.current++, id: "", kind: kind.id, amount: "", note: "" }] })}><Plus size={14} /> {kind.label}</button>)}
                </div>
                <div className="order-shipment-head">
                  <label className="admin-field"><span>حصّلتي كام للمشوار ده؟</span><input type="number" inputMode="decimal" min={0} value={trip.collected} placeholder="لسه محصّلتش" onChange={(event) => setTrip(trip.key, { collected: event.target.value })} /></label>
                  <label className="admin-field"><span>ملاحظة (اختياري)</span><input value={trip.note} maxLength={200} onChange={(event) => setTrip(trip.key, { note: event.target.value })} /></label>
                </div>
                {showMoney && (
                  <dl className="admin-totals">
                    <div><dt>فرق القطع</dt><dd>{money.difference >= 0 ? formatEGP(money.difference) : `− ${formatEGP(-money.difference)}`}</dd></div>
                    {trip.feeBy !== "me" && trip.feeBy !== "" && trip.stage !== "returned" && <div><dt>+ الشحن من العميلة</dt><dd>{formatEGP(tripCustomerShare(toTrip(trip)))}</dd></div>}
                    <div><dt>{money.collection < 0 ? "المندوب بيرجّع للعميلة" : "بيتحصّل من العميلة"}</dt><dd>{formatEGP(Math.abs(money.collection))}</dd></div>
                    <div><dt>الشركة بتاخد الشحن</dt><dd>− {formatEGP(money.fee)}</dd></div>
                    {money.charges > 0 && <div><dt>الخصومات</dt><dd>− {formatEGP(money.charges)}</dd></div>}
                    <div className="grand"><dt>{money.expected < 0 ? "الشركة تخصم" : "المفروض تحوّلك"}</dt><dd>{formatEGP(Math.abs(money.expected))}</dd></div>
                    {money.cost > 0 && <div><dt>على مكسب الأوردر</dt><dd className="admin-negative">− {formatEGP(money.cost)}</dd></div>}
                  </dl>
                )}
              </section>
            );
          })}
          <button type="button" className="admin-chip" onClick={() => setTrips((rows) => [...rows, blank(nextKey.current++, rows)])}><Plus size={14} /> مشوار تبديل تاني</button>
        </div>

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving || !order.shipment} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ"}</button>
        </footer>
      </div>
    </dialog>
  );
}

function ShipmentMoneyLine({ value, collectedAt }: { value: ReturnType<typeof shipmentMoney>; collectedAt: string | null }) {
  if (value.owed === null) {
    if (value.stage === "with-courier") return <p className="order-shipment-money">{value.self ? "هيتحصّل لما يتسلم" : "هتحوّلك لما يتسلم"}: <strong>{formatEGP(value.expected)}</strong></p>;
    return null;
  }
  const done = value.remaining !== null && (Math.abs(value.remaining) < 0.01 || value.extra > 0);
  if (value.self && value.owed === 0) return <p className="order-shipment-money">مفيش تحصيل؛ المصاريف اتخصمت من المكسب.</p>;
  if (value.taken > 0) return <p className="order-shipment-money done">مفيش تحصيل · <strong className="admin-positive">{takenText(value.taken)}</strong></p>;
  if (value.owed < 0 && !value.collected) return <p className="order-shipment-money open">مفيش تحصيل، و<strong>الشركة هتخصم {formatEGP(-value.owed)}</strong> من تحويل جاي.</p>;
  // Paid for, then returned or cancelled: the money goes back to the company (not a gain).
  if (value.stage !== "delivered" && (value.collected ?? 0) > 0) return <p className="order-shipment-money open">اتحصّل <strong>{formatEGP(value.collected ?? 0)}</strong> قبل ما {value.stage === "returned" ? "يرجع" : "يتلغي"} · مستحق للشركة <strong>{formatEGP(-(value.remaining ?? 0))}</strong> (بيتخصم من تحويل جاي).</p>;
  return (
    <p className={`order-shipment-money${done ? " done" : " open"}`}>
      {value.owed < 0 ? "الشركة هتخصم" : value.self ? "المفروض يتحصّل" : "المفروض تحوّلك"} <strong>{formatEGP(Math.abs(value.owed))}</strong>
      {" · "}حصّلتي <strong>{formatEGP(value.collected ?? 0)}</strong>{value.collected !== null && <small className="admin-muted"> ({cairoTime(collectedAt)})</small>}
      {" · "}{done ? <strong className="admin-positive">خلصت ✓</strong> : <>فاضل <strong>{leftText(value)}</strong></>}
      {value.extra > 0 && <>{" · "}<strong className="admin-positive">{gainText(value.extra)}</strong></>}
    </p>
  );
}

/** "The customer paid me X" (outside the company's account) and what the order's shipping comes to after it. */
function CustomerPaidNote({ value }: { value: ReturnType<typeof shipmentMoney> }) {
  if (value.customerPaid <= 0) return null;
  const net = Math.round((value.customerPaid + value.extra - value.charges) * 100) / 100;
  return (
    <small className="order-shipment-paid">
      العميلة دفعتلك {formatEGP(value.customerPaid)}
      {value.charges > 0 && <>{" · "}{net < 0 ? <span className="admin-negative">خسارة الأوردر {formatEGP(-net)}</span> : <span className="admin-positive">{net > 0 ? `مكسب ${formatEGP(net)}` : "الأوردر متعادل"}</span>}</>}
    </small>
  );
}

type ChargeDraft = { key: number; id: string; kind: ChargeKind; amount: string; note: string };

/** The companies saved in the "شركات الشحن" table (null while loading). */
function useCourierCompanies() {
  const router = useRouter();
  const [companies, setCompanies] = useState<CourierCompany[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/couriers", { cache: "no-store" });
      if (response.status === 401) return router.replace("/admin/login");
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) throw new Error(result?.error?.message ?? "مقدرناش نحمل الشركات.");
      setCompanies(result.companies as CourierCompany[]);
      setError("");
    } catch (caught) {
      setCompanies((current) => current ?? []);
      setError(caught instanceof Error ? caught.message : "مقدرناش نحمل الشركات.");
    }
  }, [router]);
  useEffect(() => {
    // Loading the list when the screen opens is the intended side effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  return { companies, error, reload: load, setCompanies };
}

/** "شركة الشحن": company, tracking number, extra money it kept and what it paid over for this order. */
export function ShipmentDialog({ order, companies, onClose, onSaved, showMoney = true }: { order: UnifiedOrder; companies: string[]; onClose: () => void; onSaved: (shipment: Shipment | null) => void; showMoney?: boolean }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const current = order.shipment;
  const saved = useCourierCompanies().companies;
  const [company, setCompany] = useState(current?.company ?? "");
  const [tracking, setTracking] = useState(current?.tracking ?? "");
  const [charges, setCharges] = useState<ChargeDraft[]>(() => (current?.charges ?? []).map((charge, index) => ({ key: index, id: charge.id, kind: charge.kind, amount: String(charge.amount), note: charge.note })));
  const nextKey = useRef((current?.charges.length ?? 0) + 1);
  const [self, setSelf] = useState(current?.self === true);
  const [collected, setCollected] = useState(current?.collected === null || current?.collected === undefined ? "" : String(current.collected));
  const [customerPaid, setCustomerPaid] = useState(current?.customerPaid ? String(current.customerPaid) : "");
  const [chargesTaken, setChargesTaken] = useState(current?.chargesTaken === true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // Picking a saved company (a chip, or typing its exact name) also sets "delivered by us" from the table.
  const pick = (name: string) => {
    setError("");
    setCompany(name);
    const match = saved?.find((item) => sameCompany(item.name, name));
    if (match) setSelf(match.self);
  };
  // Names used on orders before but not in the table yet.
  const others = companies.filter((name) => !saved?.some((item) => sameCompany(item.name, name))).slice(0, 6);

  const list = charges.map((row) => ({ id: row.id || undefined, kind: row.kind, amount: Number(row.amount), note: row.note }));
  const draft: Shipment = { company: company.trim(), tracking: tracking.trim(), charges: list.map((item, index) => ({ id: item.id ?? `new${index}`, kind: item.kind, amount: Number.isFinite(item.amount) ? item.amount : 0, note: item.note, at: "" })), collected: collected.trim() === "" || !Number.isFinite(Number(collected)) ? null : Number(collected), collectedAt: null, self, ...(Number(customerPaid) > 0 ? { customerPaid: Number(customerPaid) } : {}), ...(chargesTaken ? { chargesTaken: true } : {}) };
  const value = shipmentMoney({ ...order, shipment: draft });
  const setCharge = (key: number, change: Partial<ChargeDraft>) => { setError(""); setCharges((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row))); };

  async function save() {
    if (list.some((item) => !Number.isFinite(item.amount) || item.amount <= 0)) return setError("مبلغ كل خصم لازم يبقى رقم أكبر من صفر.");
    if (collected.trim() !== "" && (!Number.isFinite(Number(collected)) || Number(collected) < 0)) return setError("المبلغ اللي حصّلتيه لازم يبقى رقم صفر أو أكتر.");
    if (customerPaid.trim() !== "" && (!Number.isFinite(Number(customerPaid)) || Number(customerPaid) < 0)) return setError("المبلغ اللي العميلة دفعته لازم يبقى رقم صفر أو أكتر.");
    setSaving(true);
    setError("");
    try {
      const result = await saveShipment(order, { company: company.trim(), tracking: tracking.trim(), charges: list, collected: collected.trim() === "" ? null : Number(collected), self, customerPaid: customerPaid.trim() === "" ? null : Number(customerPaid), chargesTaken });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "مقدرناش نحفظ.");
      onSaved(result.shipment);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-shipment-dialog" dir="rtl" aria-labelledby="order-shipment-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-shipment-title">شركة الشحن <span dir="ltr" className="mono">{order.orderId}</span></h2>
            <p className="admin-muted">الخصومات (زيادة وزن، شحن مرتجع…) بتتخصم من مكسب الأوردر. شحن المرتجع اللي بتكتبيه هنا متكتبيهوش تاني في المصروفات.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        <div className="admin-dialog-body">
          <section className="admin-detail">
            <div className="order-shipment-companies" role="group" aria-label="اختاري الشركة">
              {saved === null && <span className="admin-muted small">جاري تحميل الشركات…</span>}
              {saved?.map((item) => {
                const active = sameCompany(item.name, company);
                return (
                  <button key={item.id} type="button" className={`order-shipment-company${active ? " active" : ""}`} aria-pressed={active} onClick={() => pick(item.name)}>
                    <Truck size={15} aria-hidden="true" />
                    <strong>{item.name}</strong>
                    {item.self && <small>بتاعنا</small>}
                    {item.phone && <small dir="ltr">{item.phone}</small>}
                  </button>
                );
              })}
              {saved?.length === 0 && <span className="admin-muted small">لسه مفيش شركات في الجدول. ضيفيها من تاب &quot;شركات الشحن&quot;، أو اكتبي الاسم تحت.</span>}
            </div>
            <div className="order-shipment-head">
              <label className="admin-field">
                <span>الشركة {saved && saved.length > 0 ? "(أو اكتبي اسم تاني)" : ""}</span>
                <input list="shipment-companies" value={company} maxLength={60} placeholder="مثلاً: بوسطة" onChange={(event) => pick(event.target.value)} />
                <datalist id="shipment-companies">{[...(saved ?? []).map((item) => item.name), ...others].map((name) => <option key={name} value={name} />)}</datalist>
              </label>
              <label className="admin-field">
                <span>رقم البوليصة (اختياري)</span>
                <input dir="ltr" value={tracking} maxLength={60} onChange={(event) => setTracking(event.target.value)} />
              </label>
            </div>
            <label className="order-shipment-self">
              <input type="checkbox" checked={self} onChange={(event) => { setError(""); setSelf(event.target.checked); }} />
              <span><strong>وصّلناه بنفسنا</strong> (اسكوتر / مندوب خاص): الفلوس كلها بتتحصّل لكي، والشحن بيروح للاسكوتر، وأي مصاريف زيادة (زي مشوار الاسترجاع) بتتخصم من المكسب.</span>
            </label>
            {others.length > 0 && (
              <div className="order-shipment-picks">
                <span className="admin-muted small">استخدمتيها قبل كده:</span>
                {others.map((name) => <button key={name} type="button" className={`admin-chip${name === company.trim() ? " active" : ""}`} aria-pressed={name === company.trim()} onClick={() => pick(name)}>{name}</button>)}
              </div>
            )}
            <p className="admin-muted small">حالة الأوردر دلوقتي: <strong>{stageLabel(value.stage)}</strong> (بتتغير من زراير الأوردر: راح لشركة الشحن / تم الاستلام / مرتجع).</p>
          </section>

          <section className="admin-detail">
            <h3>{self ? "مصاريف زيادة (استرجاع، توصيل أغلى…)" : "فلوس زيادة خدتها الشركة"}</h3>
            {charges.length === 0 && <p className="admin-muted small">مفيش خصومات.</p>}
            <div className="order-shipment-rows">
              {charges.map((row, index) => (
                <div className="order-shipment-row" key={row.key}>
                  <label className="admin-field">
                    <span>النوع</span>
                    <select value={row.kind} onChange={(event) => { if (isChargeKind(event.target.value)) setCharge(row.key, { kind: event.target.value }); }}>
                      {CHARGE_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}
                    </select>
                  </label>
                  <label className="admin-field">
                    <span>المبلغ (ج.م)</span>
                    <input type="number" inputMode="decimal" min={0} value={row.amount} onChange={(event) => setCharge(row.key, { amount: event.target.value })} />
                  </label>
                  <label className="admin-field">
                    <span>ملاحظة (اختياري)</span>
                    <input value={row.note} maxLength={200} onChange={(event) => setCharge(row.key, { note: event.target.value })} />
                  </label>
                  <button type="button" className="admin-icon-btn danger" onClick={() => setCharges((rows) => rows.filter((item) => item.key !== row.key))} aria-label={`امسحي الخصم ${index + 1}`}><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
            <div className="order-shipment-picks">
              {CHARGE_KINDS.map((kind) => <button key={kind.id} type="button" className="admin-chip" onClick={() => { setError(""); setCharges((rows) => [...rows, { key: nextKey.current++, id: "", kind: kind.id, amount: "", note: "" }]); }}><Plus size={14} /> {kind.label}</button>)}
            </div>
          </section>

          <section className="admin-detail">
            <h3>{self ? "التحصيل من العميلة" : "التحصيل من الشركة"}</h3>
            {showMoney && <dl className="admin-totals">
              <div><dt>بيتحصّل من العميلة</dt><dd>{formatEGP(value.collection)}</dd></div>
              {!self && <div><dt>شحنها</dt><dd>− {formatEGP(value.fee)}</dd></div>}
              {!self && value.charges > 0 && <div><dt>الخصومات</dt><dd>− {formatEGP(value.charges)}</dd></div>}
              <div className="grand"><dt>{value.owed === null ? (self ? "هيتحصّل لما يتسلم" : "هتحوّلك لما يتسلم") : value.owed < 0 ? "الشركة تخصم" : self ? "المفروض يتحصّل" : "المفروض تحوّلك"}</dt><dd>{formatEGP(value.owed === null ? value.expected : Math.abs(value.owed))}</dd></div>
            </dl>}
            <div className="order-shipment-collect">
              <label className="admin-field">
                <span>{self ? "حصّلتي كام من العميلة؟" : "حصّلتي منها كام للأوردر ده؟"}</span>
                <input type="number" inputMode="decimal" min={0} value={collected} placeholder="لسه محصّلتش" onChange={(event) => { setError(""); setCollected(event.target.value); }} />
              </label>
              {showMoney && value.owed !== null && value.owed - value.transferred > 0.005 && <button type="button" className="admin-chip" onClick={() => setCollected(String(Math.round((value.owed! - value.transferred) * 100) / 100))}><Check size={14} /> حصّلت المبلغ كله ({formatEGP(value.owed - value.transferred)})</button>}
            </div>
            {showMoney && value.transferred > 0 && <p className="admin-muted small">+ {formatEGP(value.transferred)} اتحصّلوا للأوردر ده من تحويلات الشركة (من صفحة &quot;شركات الشحن&quot;).</p>}
            {showMoney && value.remaining !== null && (value.extra > 0
              ? <p className="admin-positive"><strong>{gainText(value.extra)}</strong> <small className="admin-muted">(الشركة خصمت شحن أقل من اللي العميلة دفعته؛ بيتحسب في مكسب الأوردر)</small></p>
              : value.taken > 0 ? <p className="admin-positive"><strong>{takenText(value.taken)}</strong></p>
              : <p className="admin-muted">فاضل: <strong>{leftText(value)}</strong></p>)}
            {showMoney && !self && (value.taken > 0 || chargesTaken || (value.owed !== null && value.owed < 0 && (value.remaining ?? 0) < -0.005)) && (
              <label className="order-shipment-self">
                <input type="checkbox" checked={chargesTaken} onChange={(event) => { setError(""); setChargesTaken(event.target.checked); }} />
                <span><strong>الشركة خصمته خلاص</strong>: خصمت المبلغ ده من تحويل وصلك. سيبيها فاضية لو لسه هتخصمه من تحويل جاي.</span>
              </label>
            )}
            {(value.stage === "cancelled" || value.stage === "returned" || value.customerPaid > 0) && (
              <div className="order-shipment-collect">
                <label className="admin-field">
                  <span>العميلة دفعتلك حاجة بنفسها على الأوردر ده؟</span>
                  <input type="number" inputMode="decimal" min={0} value={customerPaid} placeholder="مدفعتش" onChange={(event) => { setError(""); setCustomerPaid(event.target.value); }} />
                </label>
                <p className="admin-muted small">مثلًا لو الأوردر اتلغى أو رجع والعميلة ادتك جزء من مصاريف الشحن. المبلغ ده بيتحسب لكي في مكسب الأوردر، ومبيدخلش في حساب الشركة (مش &quot;حصّلتي&quot;).{showMoney && value.charges > 0 && Number(customerPaid) > 0 && <> الأوردر كده: خصومات {formatEGP(value.charges)} − اللي دفعته العميلة {formatEGP(Number(customerPaid))} = <strong>{value.charges - Number(customerPaid) > 0 ? `خسارة ${formatEGP(value.charges - Number(customerPaid))}` : `مكسب ${formatEGP(Number(customerPaid) - value.charges)}`}</strong>.</>}</p>
              </div>
            )}
            {self && value.charges > 0 && <p className="admin-muted small">المصاريف دي ({formatEGP(value.charges)}) بتتخصم من مكسب الأوردر، ولو أكتر منه الأوردر بيبان خسران.</p>}
          </section>
        </div>

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ"}</button>
        </footer>
      </div>
    </dialog>
  );
}

type CompanyDraft = { id: string; name: string; phone: string; note: string; self: boolean };
const EMPTY_DRAFT: CompanyDraft = { id: "", name: "", phone: "", note: "", self: false };

/** The companies table: add, edit, delete. These are the ones offered when an order is given to a company. */
function CompaniesTable({ orders, used }: { orders: UnifiedOrder[]; used: string[] }) {
  const router = useRouter();
  const { companies, error: loadError, setCompanies } = useCourierCompanies();
  const [draft, setDraft] = useState<CompanyDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const order of orders) if (order.shipment?.company) map.set(order.shipment.company, (map.get(order.shipment.company) ?? 0) + 1);
    return map;
  }, [orders]);
  const countOf = (name: string) => [...counts.entries()].reduce((sum, [key, count]) => sum + (sameCompany(key, name) ? count : 0), 0);
  const missing = used.filter((name) => companies !== null && !companies.some((item) => sameCompany(item.name, name)));

  async function send(url: string, method: string, body?: object) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (response.status === 401) {
        router.replace("/admin/login");
        return null;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ. جربي تاني.");
        return null;
      }
      return result as { company?: CourierCompany };
    } catch {
      setError("مفيش اتصال. جربي تاني.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(input: CompanyDraft) {
    const body = { name: input.name, phone: input.phone, note: input.note, self: input.self };
    const result = input.id ? await send(`/api/admin/couriers/${input.id}`, "PATCH", body) : await send("/api/admin/couriers", "POST", body);
    const company = result?.company;
    if (!company) return;
    setCompanies((current) => (input.id ? (current ?? []).map((item) => (item.id === company.id ? company : item)) : [...(current ?? []), company]));
    setDraft(null);
  }

  async function remove(item: CourierCompany) {
    const count = countOf(item.name);
    if (!window.confirm(`تمسحي "${item.name}" من الجدول؟${count ? ` الـ ${count} أوردر اللي معاها هيفضلوا زي ما هم.` : ""}`)) return;
    if (await send(`/api/admin/couriers/${item.id}`, "DELETE")) setCompanies((current) => (current ?? []).filter((entry) => entry.id !== item.id));
  }

  const form = draft && (
    <tr className="couriers-company-form">
      <td><input aria-label="اسم الشركة" value={draft.name} maxLength={60} placeholder="مثلاً: بوسطة" autoFocus onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></td>
      <td><input aria-label="التليفون" dir="ltr" inputMode="tel" value={draft.phone} maxLength={30} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></td>
      <td><label className="couriers-self"><input type="checkbox" checked={draft.self} onChange={(event) => setDraft({ ...draft, self: event.target.checked })} /> بتاعنا</label></td>
      <td><input aria-label="ملاحظات" value={draft.note} maxLength={200} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></td>
      <td>{draft.id ? countOf(companies?.find((item) => item.id === draft.id)?.name ?? "") || "—" : "—"}</td>
      <td className="couriers-actions">
        <button type="button" className="admin-chip active" disabled={busy || draft.name.trim().length < 2} onClick={() => void save(draft)}><Check size={14} /> حفظ</button>
        <button type="button" className="admin-chip" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>إلغاء</button>
      </td>
    </tr>
  );

  return (
    <section className="couriers-companies" aria-labelledby="couriers-companies-title">
      <div className="couriers-companies-head">
        <h3 id="couriers-companies-title">جدول الشركات</h3>
        {!draft && <button type="button" className="admin-chip" onClick={() => { setError(""); setDraft(EMPTY_DRAFT); }}><Plus size={14} /> ضيفي شركة</button>}
      </div>
      <p className="admin-muted small">الشركات اللي هنا بتطلعلك تختاري منها لما تدوسي &quot;شركة الشحن&quot; على أي أوردر. علّمي &quot;بتاعنا&quot; على الاسكوتر أو المندوب الخاص، فلما تختاريه الأوردر يتحسب &quot;وصّلناه بنفسنا&quot;.</p>
      {(error || loadError) && <p className="admin-error" role="alert">{error || loadError}</p>}
      {companies === null ? <p className="admin-muted">جاري تحميل الشركات…</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table couriers-companies-table">
            <thead><tr><th>الشركة</th><th>التليفون</th><th>توصيل بتاعنا</th><th>ملاحظات</th><th>أوردرات</th><th /></tr></thead>
            <tbody>
              {companies.map((item) => (draft?.id === item.id ? <Fragment key={item.id}>{form}</Fragment> : (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong></td>
                  <td dir="ltr">{item.phone || "—"}</td>
                  <td>{item.self ? "✓" : "—"}</td>
                  <td>{item.note || "—"}</td>
                  <td>{countOf(item.name) || "—"}</td>
                  <td className="couriers-actions">
                    <button type="button" className="admin-chip" disabled={busy || draft !== null} onClick={() => { setError(""); setDraft({ id: item.id, name: item.name, phone: item.phone, note: item.note, self: item.self }); }}>تعديل</button>
                    <button type="button" className="admin-icon-btn danger" disabled={busy || draft !== null} onClick={() => void remove(item)} aria-label={`امسحي ${item.name}`}><Trash2 size={16} /></button>
                  </td>
                </tr>
              )))}
              {draft && !draft.id && form}
              {companies.length === 0 && !draft && <tr><td colSpan={6} className="admin-muted">لسه مفيش شركات. دوسي &quot;ضيفي شركة&quot;.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {draft?.id && <p className="admin-muted small">لو غيرتي الاسم، الأوردرات القديمة هتفضل بالاسم القديم.</p>}
      {missing.length > 0 && !draft && (
        <div className="order-shipment-picks">
          <span className="admin-muted small">مستخدمة في أوردرات ومش في الجدول:</span>
          {missing.map((name) => <button key={name} type="button" className="admin-chip" disabled={busy} onClick={() => void save({ ...EMPTY_DRAFT, name })}><Plus size={14} /> {name}</button>)}
        </div>
      )}
    </section>
  );
}

const cairoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const round2 = (value: number) => Math.round(value * 100) / 100;
type Ledger = { transfers: CourierTransfer[]; charges: CompanyCharge[] };
/** One line of a company's account: the order's delivery (trip null) or one of its exchange trips; key = its ledger key. */
type ShipRow = { order: UnifiedOrder; value: ReturnType<typeof shipmentMoney>; key: string; trip: ExchangeTrip | null };
const rowName = (row: ShipRow) => (row.trip ? `${row.order.orderId} (تبديل)` : row.order.orderId);

async function sendJson(url: string, method: "POST" | "DELETE", body?: object) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (response.status === 401) return { unauthorized: true as const };
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) return { error: (result?.error?.message as string | undefined) ?? "تعذر الحفظ." };
  return { ok: true as const };
}

type DeductionDraft = { key: string; kind: DeductionKind; amount: string; orderId: string; chargeId: string; note: string; label?: string };

/**
 * What the company may take out of this transfer, already known: money due to it on an order (a returned / cancelled
 * order already paid or charged, or a charge added after the order was paid) and company charges not closed yet.
 */
function knownDeductions(rows: ShipRow[], openCharges: CompanyCharge[]): DeductionDraft[] {
  const dues = rows.flatMap(({ key, trip, value }): DeductionDraft[] => {
    const due = value.owed !== null && (value.remaining ?? 0) < -0.005 ? -(value.remaining ?? 0)
      : value.extra > 0.005 && value.charges > 0 ? Math.min(value.extra, value.charges) : 0;
    if (due < 0.01) return [];
    const why = trip ? `مشوار تبديل: ${tripStageLabel(trip.stage)}` : value.stage === "delivered" ? "مصاريف بعد التحصيل" : stageLabel(value.stage);
    return [{ key: `due:${key}`, kind: "due", amount: String(round2(due)), orderId: key, chargeId: "", note: "", label: why }];
  });
  const charges = openCharges.map((charge): DeductionDraft => ({ key: `charge:${charge.id}`, kind: "charge", amount: String(charge.amount), orderId: "", chargeId: charge.id, note: "", label: `${companyChargeLabel(charge.kind)} ${charge.date}${charge.note ? ` (${charge.note})` : ""}` }));
  return [...dues, ...charges];
}

/**
 * One payment from the company covering several orders: the amount that came in, its day, how it splits over the
 * orders, and what the company kept out of it (deductions). Orders − deductions = the amount that came in.
 */
function TransferDialog({ company, rows, openCharges, onClose, onSaved }: { company: string; rows: ShipRow[]; openCharges: CompanyCharge[]; onClose: () => void; onSaved: () => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  // One ID for this window: a double click or a retry is the same transfer, which the server saves once.
  const transferId = useRef(crypto.randomUUID());
  // Locks at once on the first click (state updates only after the next render).
  const busy = useRef(false);
  // Finished orders still waiting for money from this company, oldest first.
  const open = rows.filter((row) => row.value.owed !== null && (row.value.remaining ?? 0) > 0.005).toSorted((a, b) => a.order.createdAt.localeCompare(b.order.createdAt) || a.key.localeCompare(b.key));
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(cairoToday);
  const [note, setNote] = useState("");
  const [shares, setShares] = useState<Record<string, string>>({});
  const [known] = useState(() => knownDeductions(rows, openCharges));
  const [deductions, setDeductions] = useState<DeductionDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const total = Number(amount);
  const picked = Object.entries(shares);
  const sum = round2(picked.reduce((all, [, share]) => all + (Number(share) || 0), 0));
  const kept = round2(deductions.reduce((all, row) => all + (Number(row.amount) || 0), 0));
  // What should have come in: the orders less what the company kept.
  const net = round2(sum - kept);
  const diff = round2((Number.isFinite(total) ? total : 0) - net);
  const orderChoices = rows.map((row) => ({ key: row.key, name: rowName(row) }));

  const toggleKnown = (item: DeductionDraft) => {
    setError("");
    setDeductions((current) => (current.some((row) => row.key === item.key) ? current.filter((row) => row.key !== item.key) : [...current, { ...item }]));
  };
  const addNew = () => setDeductions((current) => [...current, { key: `new:${crypto.randomUUID()}`, kind: "return", amount: "", orderId: "", chargeId: "", note: "" }]);
  const editDeduction = (key: string, change: Partial<DeductionDraft>) => {
    setError("");
    setDeductions((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  };

  const toggle = (row: ShipRow) => {
    setError("");
    setShares((current) => {
      const next = { ...current };
      if (next[row.key] !== undefined) delete next[row.key];
      else next[row.key] = String(row.value.remaining ?? 0);
      return next;
    });
  };
  // Spreads the amount (plus what the company kept) over the oldest orders first, each up to what it still waits for.
  const spread = () => {
    if (!(total > 0)) return setError("مطلوب مبلغ التحويل أولًا.");
    setError("");
    let left = round2(total + kept);
    const next: Record<string, string> = {};
    for (const row of open) {
      if (left <= 0.005) break;
      const share = round2(Math.min(row.value.remaining ?? 0, left));
      next[row.key] = String(share);
      left = round2(left - share);
    }
    setShares(next);
  };

  async function save() {
    if (!(total > 0)) return setError("مبلغ التحويل لازم يبقى رقم أكبر من صفر.");
    if (picked.length === 0) return setError("مطلوب تحديد الأوردرات اللي التحويل بيغطيها.");
    if (picked.some(([, share]) => !(Number(share) > 0))) return setError("مبلغ كل أوردر لازم يبقى أكبر من صفر.");
    if (deductions.some((row) => !(Number(row.amount) > 0))) return setError("مبلغ كل خصم لازم يبقى أكبر من صفر.");
    if (Math.abs(diff) >= 0.01) {
      const what = kept > 0 ? "الأوردرات ناقص الخصومات" : "الأوردرات";
      return setError(diff > 0 ? `فاضل ${formatEGP(diff)} من التحويل: ${what} أقل من المبلغ اللي وصل.` : `${what} أكتر من المبلغ اللي وصل بـ ${formatEGP(-diff)}.`);
    }
    // A share above what an order still waits for is extra money: it is counted as shipping-difference gain, so it is
    // confirmed first (with the orders and amounts). Cancelling saves nothing.
    const over = picked.flatMap(([orderId, share]) => {
      const waiting = open.find((row) => row.key === orderId)?.value.remaining ?? 0;
      const extra = round2(Number(share) - waiting);
      return extra >= 0.01 ? [{ orderId, extra }] : [];
    });
    if (over.length > 0) {
      const totalExtra = round2(over.reduce((sum, item) => sum + item.extra, 0));
      const lines = over.map((item) => `• ${item.orderId}: زيادة ${formatEGP(item.extra)}`).join("\n");
      if (!window.confirm(`التحويل فيه ${formatEGP(totalExtra)} زيادة عن المستحق:\n${lines}\n\nالزيادة هتتحسب مكسب من فرق الشحن. تأكيد الحفظ؟`)) return;
    }
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await sendJson("/api/admin/couriers/transfers", "POST", {
        id: transferId.current, company, amount: total, date, note,
        allocations: picked.map(([orderId, share]) => ({ orderId, amount: Number(share) })),
        deductions: deductions.map((row) => ({ kind: row.kind, amount: Number(row.amount), orderId: row.orderId || null, chargeId: row.chargeId || null, note: row.note })),
      });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "تعذر الحفظ.");
      onSaved();
    } catch {
      setError("تعذر الاتصال. يرجى المحاولة مرة أخرى.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-shipment-dialog couriers-transfer-dialog" dir="rtl" aria-labelledby="couriers-transfer-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="couriers-transfer-title">تحويل من {companyName(company)}</h2>
            <p className="admin-muted">المبلغ اللي وصل من الشركة، والأوردرات اللي بيغطيها، واللي الشركة خصمته منه. الأوردرات ناقص الخصومات = المبلغ اللي وصل. ولو اتمسح التحويل، كل حاجة بترجع زي ما كانت.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>
        <div className="admin-dialog-body">
          <section className="admin-detail">
            <div className="order-shipment-head">
              <label className="admin-field">
                <span>المبلغ اللي وصل (ج.م)</span>
                <input type="number" inputMode="decimal" min={0} value={amount} onChange={(event) => { setError(""); setAmount(event.target.value); }} />
              </label>
              <label className="admin-field">
                <span>تاريخ التحويل</span>
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </label>
            </div>
            <label className="admin-field">
              <span>ملاحظة (اختياري)</span>
              <input value={note} maxLength={200} placeholder="مثلاً: رقم التحويل أو كشف الحساب" onChange={(event) => setNote(event.target.value)} />
            </label>
          </section>
          <section className="admin-detail">
            <div className="couriers-ledger-head">
              <h3>الأوردرات ({open.length} مستنية فلوس)</h3>
              {open.length > 0 && <button type="button" className="admin-chip" onClick={spread}><ArrowDownToLine size={14} /> توزيع المبلغ على الأقدم</button>}
            </div>
            {open.length === 0 ? <p className="admin-muted">مفيش أوردرات مستنية فلوس من الشركة دي.</p> : (
              <div className="admin-table-wrap">
                <table className="admin-table couriers-transfer-table">
                  <thead><tr><th /><th>الأوردر</th><th>العميلة</th><th>فاضل</th><th>من التحويل ده</th></tr></thead>
                  <tbody>
                    {open.map((row) => {
                      const on = shares[row.key] !== undefined;
                      return (
                        <tr key={row.key} className={on ? "active" : undefined}>
                          <td><input type="checkbox" checked={on} onChange={() => toggle(row)} aria-label={`الأوردر ${rowName(row)}`} /></td>
                          <td><span className="mono" dir="ltr">{row.order.orderId}</span>{row.trip && <small className="couriers-trip-tag">مشوار تبديل</small>}</td>
                          <td>{row.order.customerName || "—"}</td>
                          <td>{formatEGP(row.value.remaining ?? 0)}</td>
                          <td><input type="number" inputMode="decimal" min={0} disabled={!on} value={shares[row.key] ?? ""} aria-label={`مبلغ الأوردر ${rowName(row)}`} onChange={(event) => { setError(""); setShares((current) => ({ ...current, [row.key]: event.target.value })); }} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="admin-muted small">إجمالي الأوردرات: <strong>{formatEGP(sum)}</strong></p>
          </section>
          <section className="admin-detail couriers-deductions">
            <div className="couriers-ledger-head">
              <h3>الخصومات اللي الشركة خصمتها</h3>
              <button type="button" className="admin-chip" onClick={addNew}><Plus size={14} /> خصم جديد</button>
            </div>
            {known.length > 0 && (
              <div className="admin-table-wrap">
                <table className="admin-table couriers-transfer-table">
                  <thead><tr><th /><th>مستحق للشركة</th><th>المبلغ</th></tr></thead>
                  <tbody>
                    {known.map((item) => {
                      const on = deductions.some((row) => row.key === item.key);
                      return (
                        <tr key={item.key} className={on ? "active" : undefined}>
                          <td><input type="checkbox" checked={on} onChange={() => toggleKnown(item)} aria-label={`خصم ${item.orderId ? `${item.orderId} ` : ""}${item.label}`} /></td>
                          <td>{item.kind === "due" ? <><span className="mono" dir="ltr">{item.orderId.split("--")[0]}</span> — {item.label}</> : item.label}</td>
                          <td>{formatEGP(Number(item.amount))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {deductions.filter((row) => row.key.startsWith("new:")).map((row) => (
              <div key={row.key} className="couriers-deduction-row" role="group" aria-label="خصم جديد">
                <label className="admin-field">
                  <span>النوع</span>
                  <select value={row.kind} onChange={(event) => editDeduction(row.key, { kind: event.target.value as DeductionKind })}>
                    {NEW_DEDUCTION_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label className="admin-field">
                  <span>على</span>
                  <select value={row.orderId} onChange={(event) => editDeduction(row.key, { orderId: event.target.value })}>
                    <option value="">الشركة (مش أوردر معيّن)</option>
                    {orderChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.name}</option>)}
                  </select>
                </label>
                <label className="admin-field">
                  <span>المبلغ (ج.م)</span>
                  <input type="number" inputMode="decimal" min={0} value={row.amount} aria-label="مبلغ الخصم" onChange={(event) => editDeduction(row.key, { amount: event.target.value })} />
                </label>
                <label className="admin-field">
                  <span>ملاحظة (اختياري)</span>
                  <input value={row.note} maxLength={200} onChange={(event) => editDeduction(row.key, { note: event.target.value })} />
                </label>
                <button type="button" className="admin-icon-btn danger" aria-label="شيل الخصم" onClick={() => setDeductions((current) => current.filter((item) => item.key !== row.key))}><X size={16} /></button>
              </div>
            ))}
            {known.length === 0 && deductions.length === 0 && <p className="admin-muted">مفيش خصومات. لو الشركة خصمت حاجة (شحن مرتجع، غرامة، رسوم…) دوسي &quot;خصم جديد&quot;.</p>}
            <p className="admin-muted small">إجمالي الخصومات: <strong>{formatEGP(kept)}</strong></p>
          </section>
          <p className={`couriers-transfer-sum${Math.abs(diff) < 0.01 && picked.length > 0 ? " ok" : ""}`}>
            المفروض يوصل <strong>{formatEGP(net)}</strong> · المبلغ اللي وصل <strong>{formatEGP(Number.isFinite(total) ? total : 0)}</strong>
            {picked.length > 0 && (Math.abs(diff) < 0.01 ? " ✓ مظبوط" : diff > 0 ? ` · فاضل ${formatEGP(diff)}` : ` · زيادة ${formatEGP(-diff)}`)}
          </p>
        </div>
        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving || open.length === 0} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ التحويل"}</button>
        </footer>
      </div>
    </dialog>
  );
}

/** Money the company kept that belongs to no single order: off what it owes and off the net profit. */
function CompanyChargeForm({ company, onClose, onSaved }: { company: string; onClose: () => void; onSaved: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<CompanyChargeKind>("fee");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(cairoToday);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!(Number(amount) > 0)) return setError("المبلغ لازم يبقى رقم أكبر من صفر.");
    setSaving(true);
    setError("");
    try {
      const result = await sendJson("/api/admin/couriers/charges", "POST", { company, kind, amount: Number(amount), date, note });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "تعذر الحفظ.");
      onSaved();
    } catch {
      setError("تعذر الاتصال. يرجى المحاولة مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="couriers-company-charge" role="group" aria-label="مصاريف على الشركة">
      <label className="admin-field">
        <span>النوع</span>
        <select value={kind} onChange={(event) => setKind(event.target.value as CompanyChargeKind)}>
          {COMPANY_CHARGE_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="admin-field">
        <span>المبلغ (ج.م)</span>
        <input type="number" inputMode="decimal" min={0} value={amount} onChange={(event) => { setError(""); setAmount(event.target.value); }} />
      </label>
      <label className="admin-field">
        <span>التاريخ</span>
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      <label className="admin-field">
        <span>ملاحظة (اختياري)</span>
        <input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="couriers-actions">
        <button type="button" className="admin-primary" disabled={saving} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ"}</button>
        <button type="button" onClick={onClose}>إلغاء</button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
    </div>
  );
}

/** A charge on one order, added from the company's table (same as in the order's "شركة الشحن" window). */
function OrderChargeForm({ row, onClose, onSaved }: { row: ShipRow; onClose: () => void; onSaved: (shipment: Shipment | null) => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<ChargeKind>("weight");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!(Number(amount) > 0)) return setError("المبلغ لازم يبقى رقم أكبر من صفر.");
    const shipment = row.order.shipment!;
    setSaving(true);
    setError("");
    try {
      const result = await saveEntry(row, { charges: [...(row.trip ?? shipment).charges, { kind, amount: Number(amount), note }] });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "تعذر الحفظ.");
      onSaved(result.shipment);
    } catch {
      setError("تعذر الاتصال. يرجى المحاولة مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="couriers-company-charge" role="group" aria-label={`مصاريف على الأوردر ${rowName(row)}`}>
      <label className="admin-field">
        <span>النوع</span>
        <select value={kind} onChange={(event) => { if (isChargeKind(event.target.value)) setKind(event.target.value); }}>
          {CHARGE_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="admin-field">
        <span>المبلغ (ج.م)</span>
        <input type="number" inputMode="decimal" min={0} value={amount} onChange={(event) => { setError(""); setAmount(event.target.value); }} />
      </label>
      <label className="admin-field">
        <span>ملاحظة (اختياري)</span>
        <input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="couriers-actions">
        <button type="button" className="admin-primary" disabled={saving} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ"}</button>
        <button type="button" onClick={onClose}>إلغاء</button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
    </div>
  );
}

/** On a returned / cancelled order the company charged: "the company already took it" (ticked straight in the table). */
function TakenToggle({ row, onSaved, onError }: { row: ShipRow; onSaved: (shipment: Shipment | null) => void; onError: (message: string) => void }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const shipment = row.order.shipment;
  const { value } = row;
  const checked = (row.trip ?? shipment)?.chargesTaken === true;
  if (!shipment || value.self || !(checked || (value.owed !== null && value.owed < 0 && (value.remaining ?? 0) < -0.005))) return null;

  async function toggle(next: boolean) {
    setSaving(true);
    try {
      const result = await saveEntry(row, { chargesTaken: next });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return onError(result.error ?? "تعذر الحفظ.");
      onSaved(result.shipment);
    } catch {
      onError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="couriers-taken">
      <input type="checkbox" checked={checked} disabled={saving} onChange={(event) => void toggle(event.target.checked)} />
      <span>الشركة خصمته</span>
    </label>
  );
}

/** "حصّلتي" of one order, typed straight in the table (saved when leaving the box). Transfers are shown under it. */
function CollectedCell({ row, onSaved, onError, showMoney }: { row: ShipRow; onSaved: (shipment: Shipment | null) => void; onError: (message: string) => void; showMoney: boolean }) {
  const router = useRouter();
  const initial = row.value.manualCollected === null ? "" : String(row.value.manualCollected);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function commit() {
    if (draft.trim() === initial) return;
    const value = draft.trim() === "" ? null : Number(draft);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setDraft(initial);
      return onError("المبلغ المحصّل لازم يكون رقم صفر أو أكتر.");
    }
    // Above what a received order owes: confirmed first, like in the transfer window (counted as gain).
    const { owed, stage, transferred } = row.value;
    const extra = stage === "delivered" && owed !== null ? round2((value ?? 0) + transferred - Math.max(owed, 0)) : 0;
    if (extra >= 0.01) {
      const text = showMoney
        ? `المبلغ المحصّل للأوردر ${rowName(row)} هيبقى أكتر من المستحق بـ ${formatEGP(extra)}.\nالزيادة هتتحسب مكسب من فرق الشحن. تأكيد الحفظ؟`
        : `المبلغ المحصّل للأوردر ${rowName(row)} أكتر من المستحق. تأكيد الحفظ؟`;
      if (!window.confirm(text)) {
        setDraft(initial);
        return;
      }
    }
    setSaving(true);
    try {
      const result = await saveEntry(row, { collected: value });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) {
        setDraft(initial);
        return onError(result.error ?? "تعذر الحفظ.");
      }
      onSaved(result.shipment);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="couriers-collected">
      <input type="number" inputMode="decimal" min={0} value={draft} disabled={saving} placeholder="—" aria-label={`المبلغ المحصّل للأوردر ${rowName(row)}`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); if (event.key === "Escape") setDraft(initial); }} />
      {showMoney && Math.abs(row.value.transferred) >= 0.01 && <small className="admin-muted">{row.value.transferred > 0 ? `+ ${formatEGP(row.value.transferred)} تحويل` : `− ${formatEGP(-row.value.transferred)} خصم من تحويل`}</small>}
    </div>
  );
}

/** The company's transfers and its own charges, each removable. */
function LedgerLists({ company, ledger, onChanged, onError }: { company: string; ledger: Ledger; onChanged: () => void; onError: (message: string) => void }) {
  const router = useRouter();
  const transfers = ledger.transfers.filter((item) => item.company === company);
  const charges = ledger.charges.filter((item) => item.company === company);
  const closed = closedChargeIds(ledger.transfers);
  const [busy, setBusy] = useState("");

  async function remove(url: string, id: string, question: string) {
    if (!window.confirm(question)) return;
    setBusy(id);
    try {
      const result = await sendJson(url, "DELETE");
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return onError(result.error ?? "تعذر المسح.");
      onChanged();
    } finally {
      setBusy("");
    }
  }

  if (transfers.length === 0 && charges.length === 0) return null;
  return (
    <div className="couriers-ledger">
      {transfers.length > 0 && (
        <div>
          <h4>التحويلات</h4>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>التاريخ</th><th>المبلغ اللي وصل</th><th>الأوردرات</th><th>الخصومات</th><th>ملاحظة</th><th /></tr></thead>
              <tbody>
                {transfers.map((transfer) => {
                  const deductions = transfer.deductions ?? [];
                  const kept = round2(deductions.reduce((sum, row) => sum + row.amount, 0));
                  return (
                  <tr key={transfer.id}>
                    <td dir="ltr">{transfer.date}</td>
                    <td><strong>{formatEGP(transfer.amount)}</strong></td>
                    <td><details><summary>{transfer.allocations.length} أوردر</summary><ul className="couriers-ledger-orders">{transfer.allocations.map((row) => <li key={row.orderId}><span className="mono" dir="ltr">{row.orderId}</span> {formatEGP(row.amount)}</li>)}</ul></details></td>
                    <td>{deductions.length === 0 ? "—" : <details><summary className="admin-negative">− {formatEGP(kept)}</summary><ul className="couriers-ledger-orders">{deductions.map((row) => <li key={row.id}>{row.kind === "charge" ? (() => { const charge = ledger.charges.find((item) => item.id === row.chargeId); return charge ? `${companyChargeLabel(charge.kind)} ${charge.date}` : deductionLabel(row.kind); })() : deductionLabel(row.kind)}{row.orderId && <> <span className="mono" dir="ltr">{row.orderId}</span></>} {formatEGP(row.amount)}{row.note && <small className="admin-muted"> ({row.note})</small>}</li>)}</ul></details>}</td>
                    <td>{transfer.note || "—"}</td>
                    <td><button type="button" className="admin-icon-btn danger" disabled={busy === transfer.id} aria-label={`مسح تحويل ${transfer.date}`} onClick={() => void remove(`/api/admin/couriers/transfers/${transfer.id}`, transfer.id, `مسح تحويل ${formatEGP(transfer.amount)} بتاريخ ${transfer.date}؟ المبلغ هيتشال من "المحصّل" على أوردراته${deductions.length > 0 ? "، والخصومات اللي فيه هترجع مفتوحة" : ""}.`)}><Trash2 size={16} /></button></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {charges.length > 0 && (
        <div>
          <h4>مصاريف على الشركة</h4>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>ملاحظة</th><th>الحالة</th><th /></tr></thead>
              <tbody>
                {charges.map((charge) => (
                  <tr key={charge.id}>
                    <td dir="ltr">{charge.date}</td>
                    <td>{companyChargeLabel(charge.kind)}</td>
                    <td className="admin-negative">− {formatEGP(charge.amount)}</td>
                    <td>{charge.note || "—"}</td>
                    <td>{closed.has(charge.id) ? <span className="admin-positive">✓ اتخصمت من تحويل</span> : <small className="admin-muted">مفتوحة: هتتخصم من تحويل جاي</small>}</td>
                    <td><button type="button" className="admin-icon-btn danger" disabled={busy === charge.id || closed.has(charge.id)} title={closed.has(charge.id) ? "اتخصمت في تحويل: امسحي التحويل الأول" : undefined} aria-label={`مسح مصاريف ${charge.date}`} onClick={() => void remove(`/api/admin/couriers/charges/${charge.id}`, charge.id, `مسح ${companyChargeLabel(charge.kind)} ${formatEGP(charge.amount)} بتاريخ ${charge.date}؟`)}><Trash2 size={16} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The window that opens on an order of the company's list: the full card of "كل الأوردرات" (every button, the money
 * box). It lives in all-orders.tsx and is handed in by the dashboard, so this file does not import that one back.
 */
export type OrderWindowProps = {
  orderId: string;
  orders: UnifiedOrder[];
  showMoney: boolean;
  onClose: () => void;
  onOrdersChange: (update: (current: UnifiedOrder[] | null) => UnifiedOrder[] | null) => void;
  onReload: () => void;
};

/** "شركات الشحن": per company, orders by stage, what it kept, owes, paid and what is left; the orders still open. */
/**
 * `showMoney` ("الفلوس"): balances (owed, collected totals, left), the shipping-difference gain, transfers and charges on
 * the company. Without it the page is shipment tracking only (companies, stages, orders) and the typed "collected"
 * field, as before.
 */
export function CouriersTab({ showMoney = true, OrderWindow }: { showMoney?: boolean; OrderWindow?: ComponentType<OrderWindowProps> }) {
  const router = useRouter();
  const [orders, setOrders] = useState<UnifiedOrder[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [company, setCompany] = useState<string | null>(null);
  const [busyId, setBusyId] = useState("");
  const [editing, setEditing] = useState<UnifiedOrder | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [ledger, setLedger] = useState<Ledger>({ transfers: [], charges: [] });
  const [transferOpen, setTransferOpen] = useState(false);
  const [companyChargeOpen, setCompanyChargeOpen] = useState(false);
  const [chargeFor, setChargeFor] = useState<string | null>(null);
  const [tripsFor, setTripsFor] = useState<UnifiedOrder | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [response, ledgerResponse] = await Promise.all([
        fetch("/api/admin/all-orders", { cache: "no-store" }),
        showMoney ? fetch("/api/admin/couriers/ledger", { cache: "no-store" }) : Promise.resolve(null),
      ]);
      if (response.status === 401 || ledgerResponse?.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      const ledgerResult = ledgerResponse ? await ledgerResponse.json().catch(() => null) : { success: true, transfers: [], charges: [] };
      if (!response.ok || !result?.success) throw new Error(result?.error?.message ?? "حصلت مشكلة. جربي تاني.");
      if ((ledgerResponse && !ledgerResponse.ok) || !ledgerResult?.success) throw new Error(ledgerResult?.error?.message ?? "تعذر تحميل التحويلات.");
      setOrders(result.orders);
      setLedger({ transfers: ledgerResult.transfers, charges: ledgerResult.charges });
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحمل الأوردرات.");
    } finally {
      setLoading(false);
    }
  }, [router, showMoney]);

  useEffect(() => {
    // Loading the orders when the tab opens is the intended side effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const effects = useMemo(() => ledgerEffects(ledger), [ledger]);
  const totals = useMemo(() => companyTotals(orders ?? [], effects.companyCharges, effects.settled), [orders, effects]);
  const companies = useMemo(() => knownCompanies(orders ?? []), [orders]);
  const all = useMemo(() => totals.reduce((sum, row) => ({ owed: sum.owed + row.owed, collected: sum.collected + row.collected, remaining: sum.remaining + row.remaining, charges: sum.charges + row.charges + row.companyCharges, onTheWay: sum.onTheWay + row.onTheWay, extra: sum.extra + row.extra }), { owed: 0, collected: 0, remaining: 0, charges: 0, onTheWay: 0, extra: 0 }), [totals]);
  const selected = company ?? totals[0]?.company ?? null;
  // With the shipping company but no company chosen for them yet.
  const unnamed = useMemo(() => (orders ?? []).filter((order) => !order.archived && !order.shipment?.company && shipmentMoney(order).stage === "with-courier").length, [orders]);
  const rows = useMemo(() => (orders ?? [])
    .flatMap((order) => shipEntries(order).filter((entry) => selected !== null && entry.company === selected).map((entry): ShipRow => ({ order, value: entry.value, key: entry.key, trip: entry.trip })))
    .toSorted((a, b) => Number(Math.abs(b.value.remaining ?? 0) >= 0.01) - Number(Math.abs(a.value.remaining ?? 0) >= 0.01) || b.order.createdAt.localeCompare(a.order.createdAt)), [orders, selected]);

  // "حصّلت": what she typed on the order becomes the full amount still not covered by transfers.
  async function settle(row: ShipRow) {
    const { order, value } = row;
    setBusyId(row.key);
    try {
      const result = await saveEntry(row, { collected: round2((value.manualCollected ?? 0) + (value.remaining ?? 0)) });
      if ("unauthorized" in result) return router.replace("/admin/login");
      if ("error" in result) return setError(result.error ?? "مقدرناش نحفظ.");
      setOrders((current) => current?.map((item) => (item.orderId === order.orderId ? { ...item, shipment: result.shipment } : item)) ?? null);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="admin-panel couriers-tab" dir="rtl">
      <header className="admin-panel-head">
        <div>
          <h2>شركات الشحن</h2>
          <p className="admin-muted">كل شركة: الأوردرات اللي معاها، اللي خصمته (زيادة وزن ومرتجعات ومصاريف عليها)، والمستحق، والمحصّل، والمتبقي. التحصيل والمصاريف بتتسجل من هنا (تحويل لكذا أوردر، أو جنب كل أوردر) أو من زرار &quot;شركة الشحن&quot; على الأوردر.</p>
        </div>
        <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} /></button>
      </header>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <CompaniesTable orders={orders ?? []} used={companies} />
      {!orders && !error && <p className="admin-muted">جاري التحميل…</p>}
      {unnamed > 0 && <p className="admin-flag warn">{unnamed} أوردر مع شركة الشحن ومش متحدد أنهي شركة: حدديها من زرار &quot;شركة الشحن&quot; في &quot;كل الأوردرات&quot;.</p>}
      {orders && totals.length === 0 && <p className="admin-muted">لسه مفيش أوردرات متسجل ليها شركة شحن. افتحي &quot;كل الأوردرات&quot; ودوسي &quot;شركة الشحن&quot; على أي أوردر.</p>}
      {totals.length > 0 && (
        <>
          {showMoney && <div className="admin-cards couriers-cards">
            <div className="admin-card"><span>المفروض يتحوّل</span><strong>{owedText(all.owed)}</strong><small>أوردرات اتسلمت أو رجعت</small></div>
            <div className="admin-card good"><span>حصّلتي</span><strong>{formatEGP(all.collected)}</strong></div>
            <div className={`admin-card${all.remaining > 0.01 ? " bad" : ""}`}><span>فاضل</span><strong>{companyLeftText(all.remaining)}</strong>{all.remaining < -0.005 && <small>هتتخصم من تحويل جاي</small>}</div>
            <div className="admin-card"><span>لسه مع الشركات</span><strong>{formatEGP(all.onTheWay)}</strong><small>هيتحوّل لما يتسلموا</small></div>
            <div className="admin-card"><span>خصومات الشركات</span><strong>{formatEGP(all.charges)}</strong><small>اتخصمت من المكسب</small></div>
            {all.extra > 0.005 && <div className="admin-card good"><span>مكسب من فرق الشحن</span><strong>{formatEGP(all.extra)}</strong><small>اتحصّل أكتر من المفروض؛ اتضاف للمكسب</small></div>}
          </div>}
          <div className="admin-table-wrap">
            <table className="admin-table couriers-table">
              <thead>
                <tr><th>الشركة</th><th>أوردرات</th>{SHIP_STAGES.filter((stage) => stage.id !== "cancelled").map((stage) => <th key={stage.id}>{stage.label}</th>)}{showMoney && <><th>خصومات</th><th>المفروض يتحوّل</th><th>حصّلتي</th><th>فاضل</th></>}</tr>
              </thead>
              <tbody>
                {totals.map((row) => (
                  <tr key={row.company} className={row.company === selected ? "active" : undefined} onClick={() => setCompany(row.company)}>
                    <td><button type="button" className="link" onClick={() => setCompany(row.company)}>{companyName(row.company)}</button></td>
                    <td>{row.orders}</td>
                    {SHIP_STAGES.filter((stage) => stage.id !== "cancelled").map((stage) => <td key={stage.id}>{row.stages[stage.id as ShipStage] || "—"}</td>)}
                    {showMoney && <><td>{row.charges + row.companyCharges ? `− ${formatEGP(row.charges + row.companyCharges)}` : "—"}</td>
                    <td>{owedText(row.owed)}</td>
                    <td>{formatEGP(row.collected)}</td>
                    <td><strong className={Math.abs(row.remaining) > 0.01 ? "admin-negative" : "admin-positive"}>{Math.abs(row.remaining) > 0.01 ? companyLeftText(row.remaining) : "✓"}</strong>{row.openOrders > 0 && <small className="admin-muted"> ({row.openOrders} أوردر)</small>}{row.extra > 0.005 && <small className="admin-positive"> {gainText(row.extra)}</small>}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selected !== null && (
            <div className="couriers-orders">
              <div className="couriers-ledger-head">
                <h3>أوردرات {companyName(selected)}</h3>
                {showMoney && selected !== "" && (
                  <div className="couriers-actions">
                    <button type="button" className="admin-chip" onClick={() => setTransferOpen(true)}><ArrowDownToLine size={14} /> تحويل من الشركة</button>
                    <button type="button" className="admin-chip" aria-expanded={companyChargeOpen} onClick={() => setCompanyChargeOpen((value) => !value)}><Receipt size={14} /> مصاريف على الشركة</button>
                  </div>
                )}
              </div>
              {showMoney && companyChargeOpen && selected !== "" && <CompanyChargeForm company={selected} onClose={() => setCompanyChargeOpen(false)} onSaved={() => { setCompanyChargeOpen(false); void load(); }} />}
              {showMoney && <LedgerLists company={selected} ledger={ledger} onChanged={() => void load()} onError={setError} />}
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead><tr><th>الأوردر</th><th>العميلة</th><th>الحالة</th>{showMoney && <><th>بتحصّله</th><th>خصومات</th><th>المفروض يتحوّل</th></>}<th>حصّلتي</th>{showMoney && <th>فاضل</th>}<th /></tr></thead>
                  <tbody>
                    {rows.map((row) => {
                      const { order, value, trip } = row;
                      const saved = (shipment: Shipment | null) => { setChargeFor(null); setOrders((current) => current?.map((item) => (item.orderId === order.orderId ? { ...item, shipment } : item)) ?? null); };
                      return (
                      <Fragment key={row.key}>
                      <tr>
                        <td><button type="button" className="link mono couriers-order-link" dir="ltr" aria-label={`تفاصيل الأوردر ${order.orderId}`} onClick={() => setViewing(order.orderId)}>{order.orderId}</button>{trip && <small className="couriers-trip-tag">مشوار تبديل</small>}{(trip ? trip.tracking : order.shipment?.tracking) && <small className="admin-muted"> #{trip ? trip.tracking : order.shipment?.tracking}</small>}</td>
                        <td>{order.customerName || "—"}</td>
                        <td><span className={`ship-stage ${value.stage}`}>{trip ? tripStageLabel(trip.stage) : stageLabel(value.stage)}</span></td>
                        {showMoney && <><td>{value.stage === "returned" || value.stage === "cancelled" ? "—" : value.collection < 0 ? <small>بيرجّع للعميلة {formatEGP(-value.collection)}</small> : formatEGP(value.collection)}</td>
                        <td>{value.charges ? `− ${formatEGP(value.charges)}` : "—"}</td>
                        <td>{value.owed === null ? <small className="admin-muted">{value.stage === "with-courier" ? `هيبقى ${formatEGP(value.expected)}` : "—"}</small> : owedText(value.owed)}</td></>}
                        <td><CollectedCell key={`${row.key}-${value.manualCollected ?? ""}`} row={row} onSaved={saved} onError={setError} showMoney={showMoney} /></td>
                        {showMoney && <td>{value.remaining === null ? "—" : value.extra > 0 ? <span className="admin-positive">✓ <small>{gainText(value.extra)}</small></span> : value.taken > 0 ? <span className="admin-positive"><small>{takenText(value.taken)}</small></span> : Math.abs(value.remaining) < 0.01 ? <span className="admin-positive">✓</span> : <strong className="admin-negative">{leftText(value)}</strong>}{value.customerPaid > 0 && <><br /><CustomerPaidNote value={value} /></>}</td>}
                        <td className="couriers-actions">
                          {showMoney && <TakenToggle row={row} onSaved={saved} onError={setError} />}
                          {showMoney && value.owed !== null && (value.remaining ?? 0) >= 0.01 && <button type="button" className="admin-chip" disabled={busyId === row.key} onClick={() => void settle(row)}><Check size={14} /> حصّلت</button>}
                          <button type="button" className="admin-chip" aria-expanded={chargeFor === row.key} onClick={() => setChargeFor((current) => (current === row.key ? null : row.key))}><Plus size={14} /> مصاريف</button>
                          <button type="button" className="admin-chip" onClick={() => (trip ? setTripsFor(order) : setEditing(order))}>تعديل</button>
                        </td>
                      </tr>
                      {chargeFor === row.key && <tr className="couriers-charge-row"><td colSpan={showMoney ? 9 : 5}><OrderChargeForm row={row} onClose={() => setChargeFor(null)} onSaved={saved} /></td></tr>}
                      </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      {showMoney && transferOpen && selected !== null && <TransferDialog company={selected} rows={rows} openCharges={ledger.charges.filter((charge) => charge.company === selected && !effects.closed.has(charge.id))} onClose={() => setTransferOpen(false)} onSaved={() => { setTransferOpen(false); void load(); }} />}
      {viewing && orders && OrderWindow && <OrderWindow orderId={viewing} orders={orders} showMoney={showMoney} onClose={() => setViewing(null)} onOrdersChange={setOrders} onReload={() => void load()} />}
      {tripsFor && (
        <TripsDialog
          order={tripsFor}
          showMoney={showMoney}
          onClose={() => setTripsFor(null)}
          onSaved={(shipment) => {
            setOrders((current) => current?.map((item) => (item.orderId === tripsFor.orderId ? { ...item, shipment } : item)) ?? null);
            setTripsFor(null);
          }}
        />
      )}
      {editing && (
        <ShipmentDialog
          order={editing}
          companies={companies}
          showMoney={showMoney}
          onClose={() => setEditing(null)}
          onSaved={(shipment) => {
            setOrders((current) => current?.map((item) => (item.orderId === editing.orderId ? { ...item, shipment } : item)) ?? null);
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}
