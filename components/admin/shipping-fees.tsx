"use client";

// "أسعار الشحن": the shipping price of every governorate, as the customer sees it on the checkout page.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";

import { MAX_SHIPPING_FEE } from "@/lib/shipping-fees";
import { originalShippingFee, setShippingFees, shippingGovernorates, unservedAreas, type ShippingFees } from "@/lib/shipping-rates";

/** Text of each field: "" = no price (confirmed with the customer). */
type Draft = Record<string, string>;
const feeIn = (fees: ShippingFees, governorate: string) => (fees[governorate] === undefined ? originalShippingFee(governorate) : fees[governorate]);
const draftOf = (fees: ShippingFees): Draft => Object.fromEntries(shippingGovernorates.map((name) => [name, String(feeIn(fees, name) ?? "")]));
const readFee = (text: string) => (text.trim() === "" ? null : Number(text));
const isValid = (text: string) => {
  const fee = readFee(text);
  return fee === null || (Number.isInteger(fee) && fee >= 0 && fee <= MAX_SHIPPING_FEE);
};
const priceText = (fee: number | null) => (fee === null ? "من غير سعر" : `${fee} ج.م`);
/** Areas that stay without a price whatever their governorate costs. */
const unpricedAreas = unservedAreas.filter((entry) => !entry.keywords.includes("*")).map((entry) => entry.name);

export function ShippingFeesTab() {
  const router = useRouter();
  const [fees, setFees] = useState<ShippingFees | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const call = useCallback(async (init?: RequestInit): Promise<ShippingFees | null> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const response = await fetch("/api/admin/shipping", { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
      if (response.status === 401) {
        router.replace("/admin/login");
        return null;
      }
      const result = await response.json().catch(() => null) as { success?: boolean; fees?: ShippingFees; error?: { message?: string } } | null;
      if (!response.ok || !result?.success || !result.fees) {
        setError(result?.error?.message ?? "حصلت مشكلة. جربي تاني.");
        return null;
      }
      setFees(result.fees);
      setDraft(draftOf(result.fees));
      // The rest of the dashboard (order edit, collection) uses the new prices without a reload.
      setShippingFees(result.fees);
      return result.fees;
    } catch {
      setError("مفيش اتصال. جربي تاني.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [router]);

  useEffect(() => {
    // Loading the saved prices when the page opens is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void call();
  }, [call]);

  const changed = fees ? shippingGovernorates.filter((name) => !isValid(draft[name]) || readFee(draft[name]) !== feeIn(fees, name)) : [];
  const invalid = changed.filter((name) => !isValid(draft[name]));

  async function save() {
    if (!fees || changed.length === 0 || invalid.length > 0) return;
    const lines = changed.map((name) => `${name}: ${priceText(feeIn(fees, name))} ← ${priceText(readFee(draft[name]))}`);
    if (!window.confirm(`تحفظي أسعار الشحن دي؟\n\n${lines.join("\n")}`)) return;
    const saved = await call({ method: "PUT", body: JSON.stringify({ fees: Object.fromEntries(changed.map((name) => [name, readFee(draft[name])])) }) });
    if (saved) setNote("اتحفظت الأسعار. الموقع هيتحدث خلال ثواني.");
  }

  return (
    <section className="admin-panel" id="shipping-fees">
      <div className="admin-panel-head">
        <h2>أسعار الشحن</h2>
        <button type="button" className="admin-icon-btn" onClick={() => { if (changed.length === 0 || window.confirm("في أسعار متغيرة ومتحفظتش. تحدثي وتسيبيها؟")) void call(); }} disabled={busy} aria-label="تحديث"><RefreshCw size={16} className={busy ? "spin" : undefined} /></button>
      </div>
      <p className="admin-muted small">
        غيّري سعر أي محافظة ودوسي &quot;حفظ الأسعار&quot;. لو سيبتي الخانة فاضية، العميلة هيظهرلها إن الشحن هيتأكد من خدمة العملاء، ولو كتبتي 0 الشحن يبقى مجاني.
        الأوردرات اللي شحنها متحدد مش بتتغير.
      </p>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {note && <p className="admin-note" role="status">{note}</p>}

      {fees === null ? (busy && <p className="admin-muted">جاري التحميل…</p>) : (
        <>
          <div className="shipping-fees-grid">
            {shippingGovernorates.map((name) => {
              const text = draft[name];
              const original = originalShippingFee(name);
              const bad = !isValid(text);
              return (
                <label key={name} className={`shipping-fee${bad ? " bad" : changed.includes(name) ? " changed" : ""}`}>
                  <span>{name}</span>
                  <span className="shipping-fee-input">
                    <input type="number" inputMode="numeric" min={0} max={MAX_SHIPPING_FEE} step={1} placeholder="من غير سعر" value={text} disabled={busy} aria-invalid={bad} aria-label={`سعر شحن ${name}`} onChange={(event) => { const { value } = event.target; setNote(""); setDraft((current) => ({ ...current, [name]: value })); }} />
                    ج.م
                  </span>
                  <small>{bad ? `رقم صحيح من 0 لـ ${MAX_SHIPPING_FEE}` : changed.includes(name) ? `كان ${priceText(feeIn(fees, name))}` : readFee(text) !== original ? `الأصلي ${priceText(original)}` : readFee(text) === null ? "بيتأكد مع العميلة" : ""}</small>
                </label>
              );
            })}
          </div>
          <div className="shipping-fees-actions">
            <button type="button" className="admin-primary" disabled={busy || changed.length === 0 || invalid.length > 0} onClick={() => void save()}><Save size={15} /> حفظ الأسعار{changed.length > 0 ? ` (${changed.length})` : ""}</button>
            {changed.length > 0 && <button type="button" className="admin-chip" disabled={busy} onClick={() => setDraft(draftOf(fees))}>إلغاء التغيير</button>}
          </div>
          <p className="admin-muted small">المناطق دي بتفضل من غير سعر حتى لو محافظتها ليها سعر، وشحنها بيتأكد مع العميلة: {unpricedAreas.join("، ")}.</p>
        </>
      )}
    </section>
  );
}
