"use client";

// Shipping companies of a store other than Blue Mood: the companies table with what each one owes, and the window
// that gives an order to a company (tracking number, extra charges it kept, what it paid over for the order).
import { useCallback, useEffect, useRef, useState } from "react";
import { money, send } from "@/components/platform/shop-admin-common";
import { CHARGE_KINDS, sameCompany, type ChargeKind, type CourierCompany, type Shipment } from "@/lib/shipment";
import { NO_COMPANY, SHOP_SHIP_STAGES, shopShipmentMoney, type ShopCompanyTotals } from "@/lib/shop-shipping";
import type { AdminOrder } from "@/components/platform/shop-orders-tab";

export type CouriersData = { companies: CourierCompany[]; totals: ShopCompanyTotals[] };

/** The store's companies (and totals), loaded once; reload after a change. */
export function useCouriers(only: "companies" | "all" = "all") {
  const [data, setData] = useState<CouriersData | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    const result = await send<CouriersData>(`/api/admin/shop/couriers${only === "companies" ? "?only=companies" : ""}`, "GET");
    if (result.ok) setData({ companies: result.data.companies, totals: result.data.totals });
    else setError(result.message);
  }, [only]);
  useEffect(() => {
    // Loads once when the screen opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  return { data, error, setError, load };
}

const closedItself = (onClose: () => void) => (event: React.SyntheticEvent<HTMLDialogElement>) => {
  if (event.target === event.currentTarget) onClose();
};

// ── On the order card ────────────────────────────────────────────────────────

/** Badges for the order card: company · tracking, and what is left with the company once it is finished. */
export function ShipmentBadges({ order }: { order: AdminOrder }) {
  if (!order.shipment) return null;
  const value = shopShipmentMoney(order);
  const name = order.shipment.self ? order.shipment.company || "توصيل المتجر" : order.shipment.company || "شركة شحن (بدون اسم)";
  return (
    <>
      <span className="shop-badge">{name}{order.shipment.tracking && <> · <bdi dir="ltr">{order.shipment.tracking}</bdi></>}</span>
      {value.charges > 0 && <span className="shop-badge warn">خصومات الشحن {money(value.charges)}</span>}
      {value.remaining !== null && Math.abs(value.remaining) >= 0.01 && !value.self && (
        <span className={`shop-badge ${value.remaining > 0 ? "warn" : "bad"}`}>{value.remaining > 0 ? `باقي على الشركة ${money(value.remaining)}` : `مستحق للشركة ${money(-value.remaining)}`}</span>
      )}
      {value.remaining !== null && Math.abs(value.remaining) < 0.01 && value.owed !== 0 && !value.self && <span className="shop-badge good">اتحاسبنا مع الشركة</span>}
    </>
  );
}

type ChargeDraft = { id?: string; kind: ChargeKind; amount: string; note: string };

/** Gives the order to a company (or the store's own delivery), with tracking, extra charges and what was paid over. */
export function ShipmentDialog({ order, onClose, onSave }: { order: AdminOrder; onClose: () => void; onSave: (shipment: Record<string, unknown> | null) => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const companies = useCouriers("companies").data?.companies ?? [];
  const current = order.shipment;
  const [company, setCompany] = useState(current?.company ?? "");
  const [self, setSelf] = useState(current?.self === true);
  const [tracking, setTracking] = useState(current?.tracking ?? "");
  const [charges, setCharges] = useState<ChargeDraft[]>((current?.charges ?? []).map((charge) => ({ id: charge.id, kind: charge.kind, amount: String(charge.amount), note: charge.note })));
  const [collected, setCollected] = useState(current?.collected === null || current?.collected === undefined ? "" : String(current.collected));
  const [busy, setBusy] = useState(false);
  const draft = { ...order, shipment: { company, tracking, self, charges: charges.filter((row) => Number(row.amount) > 0).map((row, index) => ({ id: row.id ?? `n${index}`, kind: row.kind, amount: Number(row.amount), note: row.note, at: "" })), collected: collected === "" ? null : Number(collected), collectedAt: null } satisfies Shipment };
  const value = shopShipmentMoney(draft);

  function pick(name: string) {
    setCompany(name);
    const entry = companies.find((item) => sameCompany(item.name, name));
    if (entry) setSelf(entry.self);
  }
  const setCharge = (index: number, change: Partial<ChargeDraft>) => setCharges((rows) => rows.map((row, at) => (at === index ? { ...row, ...change } : row)));

  async function save(remove = false) {
    setBusy(true);
    await onSave(remove ? null : { company, self, tracking, collected: collected === "" ? null : Number(collected), charges: charges.filter((row) => row.amount !== "").map((row) => ({ ...(row.id ? { id: row.id } : {}), kind: row.kind, amount: Number(row.amount), note: row.note })) });
    setBusy(false);
  }

  return (
    <dialog ref={ref} className="shop-dialog" onClose={closedItself(onClose)} aria-labelledby="shop-shipment-title">
      <form className="neutral-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h2 id="shop-shipment-title">شحن الطلب رقم {order.number}</h2>
        <label>
          شركة الشحن
          <input list="shop-couriers-list" maxLength={60} placeholder="اختاري أو اكتبي اسم الشركة" value={company} onChange={(event) => pick(event.target.value)} />
          <datalist id="shop-couriers-list">
            {companies.map((entry) => <option key={entry.id} value={entry.name}>{entry.self ? "توصيل المتجر" : entry.phone}</option>)}
          </datalist>
          {companies.length === 0 && <small className="neutral-muted">ضيفي شركاتك مرة واحدة من تبويب "شركات الشحن" وبعدها تختاريها من هنا.</small>}
        </label>
        <label className="shop-check">
          <input type="checkbox" checked={self} onChange={(event) => setSelf(event.target.checked)} />
          توصيل المتجر نفسه (مندوب / اسكوتر): التحصيل كله للمتجر
        </label>
        <label>
          رقم البوليصة / التتبع
          <input maxLength={60} dir="ltr" value={tracking} onChange={(event) => setTracking(event.target.value)} />
        </label>
        <fieldset className="shop-charges">
          <legend>خصومات الشركة على الطلب (زيادة وزن، شحن مرتجع…)</legend>
          {charges.map((row, index) => (
            <div key={row.id ?? `new-${index}`} className="shop-charge-row">
              <select aria-label="نوع الخصم" value={row.kind} onChange={(event) => setCharge(index, { kind: event.target.value as ChargeKind })}>
                {CHARGE_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}
              </select>
              <input aria-label="المبلغ" type="number" min={1} step="any" required value={row.amount} onChange={(event) => setCharge(index, { amount: event.target.value })} />
              <input aria-label="ملاحظة" placeholder="ملاحظة" maxLength={200} value={row.note} onChange={(event) => setCharge(index, { note: event.target.value })} />
              <button type="button" className="neutral-link shop-remove" onClick={() => setCharges((rows) => rows.filter((_, at) => at !== index))}>حذف</button>
            </div>
          ))}
          <button type="button" className="platform-secondary" onClick={() => setCharges((rows) => [...rows, { kind: "weight", amount: "", note: "" }])}>إضافة خصم</button>
          <small className="neutral-muted">الخصومات بتتخصم من صافي المكسب في الحسابات، فمتسجليهاش كمان كمصروف.</small>
        </fieldset>
        <label>
          اللي الشركة حوّلته للطلب ده (ج.م)
          <input type="number" min={0} step="any" value={collected} onChange={(event) => setCollected(event.target.value)} placeholder="لسه محوّلتش" />
        </label>
        <div className="shop-order-total shop-collect">
          <span>بتحصّل من العميل: {money(value.collection)}</span>
          {!self && <span>الشحن اللي بتاخده: {money(value.fee)}</span>}
          <strong>
            {value.owed === null
              ? `هتحوّل لما الطلب يتسلم: ${money(value.expected)}`
              : value.remaining === null || Math.abs(value.remaining) < 0.01
                ? "متحاسبين"
                : value.remaining > 0
                  ? `باقي على الشركة: ${money(value.remaining)}`
                  : `مستحق للشركة: ${money(-value.remaining)}`}
          </strong>
        </div>
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy}>حفظ</button>
          {current && <button type="button" className="platform-danger" disabled={busy} onClick={() => void save(true)}>حذف بيانات الشحن</button>}
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>إلغاء</button>
        </div>
      </form>
    </dialog>
  );
}

// ── The companies tab ────────────────────────────────────────────────────────

type CompanyForm = { name: string; phone: string; note: string; self: boolean };
const EMPTY: CompanyForm = { name: "", phone: "", note: "", self: false };

export function CouriersTab() {
  const { data, error, setError, load } = useCouriers();
  const [form, setForm] = useState<CompanyForm>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await send(editing ? `/api/admin/shop/couriers/${editing}` : "/api/admin/shop/couriers", editing ? "PUT" : "POST", form);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setForm(EMPTY);
    setEditing(null);
    void load();
  }

  async function remove(company: CourierCompany) {
    if (!window.confirm(`حذف "${company.name}" من القائمة؟ الطلبات اللي معاها هتفضل زي ما هي.`)) return;
    const result = await send(`/api/admin/shop/couriers/${company.id}`, "DELETE");
    if (!result.ok) return setError(result.message);
    void load();
  }

  if (!data) {
    return error ? (
      <div className="platform-notice">
        <p className="neutral-error">{error}</p>
        <button type="button" className="platform-secondary" onClick={() => void load()}>إعادة المحاولة</button>
      </div>
    ) : (
      <p className="neutral-muted shop-empty">جارٍ التحميل…</p>
    );
  }

  return (
    <section className="shop-section">
      {error && <p className="neutral-error" role="alert">{error}</p>}
      <div className="platform-card">
        <h2>حساب كل شركة</h2>
        {data.totals.length === 0 ? (
          <p className="neutral-muted">لسه مفيش طلبات اتسجل لها شركة شحن. من كارت الطلب اضغطي "الشحن" واختاري الشركة.</p>
        ) : (
          <table className="shop-table">
            <thead><tr><th>الشركة</th><th>الطلبات</th><th>معاها دلوقتي</th><th>هتحوّل لما تتسلم</th><th>الخصومات</th><th>المستحق</th><th>اتحوّل</th><th>الباقي</th></tr></thead>
            <tbody>
              {data.totals.map((row) => (
                <tr key={row.company || "none"}>
                  <td>{row.company === NO_COMPANY ? "بدون اسم شركة" : row.company}</td>
                  <td title={SHOP_SHIP_STAGES.map((stage) => `${stage.label}: ${row.stages[stage.id]}`).join(" · ")}>{row.orders}</td>
                  <td>{row.stages["with-courier"]}</td>
                  <td>{money(row.onTheWay)}</td>
                  <td>{money(row.charges)}</td>
                  <td>{money(row.owed)}</td>
                  <td>{money(row.collected)}</td>
                  <td className={row.remaining < 0 ? "neutral-error" : undefined}>
                    {row.remaining < 0 ? `مستحق للشركة ${money(-row.remaining)}` : money(row.remaining)}
                    {row.openOrders > 0 && <small className="neutral-muted"> ({row.openOrders} طلب)</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="neutral-muted shop-money-note">المستحق = اللي الشركة حصّلته من الطلبات المتسلّمة ناقص الشحن والخصومات. الطلب الملغي اللي الشركة خصمت عليه بيتحسب بالسالب. الباقي = المستحق ناقص اللي اتحوّل.</p>
      </div>
      <div className="platform-card">
        <h2>{editing ? "تعديل الشركة" : "إضافة شركة شحن"}</h2>
        <form className="shop-expense-form" onSubmit={submit}>
          <input required aria-label="اسم الشركة" placeholder="اسم الشركة" maxLength={60} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
          <input aria-label="التليفون" placeholder="التليفون (اختياري)" maxLength={30} dir="ltr" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} />
          <input aria-label="ملاحظة" placeholder="ملاحظة (اختياري)" maxLength={200} value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} />
          <label className="shop-check"><input type="checkbox" checked={form.self} onChange={(event) => setForm((current) => ({ ...current, self: event.target.checked }))} /> توصيل المتجر (مندوب / اسكوتر)</label>
          <button type="submit" className="neutral-button" disabled={busy}>{editing ? "حفظ" : "إضافة"}</button>
          {editing && <button type="button" className="platform-secondary" onClick={() => { setEditing(null); setForm(EMPTY); }}>إلغاء</button>}
        </form>
        {data.companies.length === 0 ? (
          <p className="neutral-muted">لسه مفيش شركات.</p>
        ) : (
          <table className="shop-table">
            <thead><tr><th>الشركة</th><th>التليفون</th><th>ملاحظة</th><th><span className="sr-only">تعديل وحذف</span></th></tr></thead>
            <tbody>
              {data.companies.map((company) => (
                <tr key={company.id}>
                  <td>{company.name}{company.self && <small className="neutral-muted"> (توصيل المتجر)</small>}</td>
                  <td dir="ltr">{company.phone}</td>
                  <td>{company.note}</td>
                  <td>
                    <button type="button" className="neutral-link" onClick={() => { setEditing(company.id); setForm({ name: company.name, phone: company.phone, note: company.note, self: company.self }); }}>تعديل</button>{" "}
                    <button type="button" className="neutral-link shop-remove" onClick={() => void remove(company)}>حذف</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
