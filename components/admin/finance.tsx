"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Calculator, CircleSlash, ImageOff, ImagePlus, PackageCheck, Pencil, Plus, RefreshCw, RotateCcw, Save, Trash2, X } from "lucide-react";

import { directSaleMoney, isPersonalTake, type DirectSale } from "@/lib/direct-sales";
import { formatPercent, profitMarginPercent } from "@/lib/profit-margin";
import { EXPENSE_CATEGORIES, NOT_DEDUCTED_CATEGORIES, expenseSpreadOf, monthBounds, offerPiecePrice, pricingRows, type Expense, type ExpenseCategory, type FinanceReport } from "@/lib/finance";
import { formatEGP } from "@/lib/format";
import { photoToBase64 } from "@/lib/photo-resize";
import { categoryInfo, categoryOrder, categoryPrices, type CatalogCategory, hasWeightFit } from "@/lib/site-data";

type ProductRow = {
  productId: string;
  name: string;
  category: CatalogCategory;
  image: string;
  hidden: boolean;
  /** Deleted from the dashboard: off the store and this table, kept for past orders (can be brought back). */
  deleted?: boolean;
  salePrice: number | null;
  basePrice: number | null;
  wasPrice: number | null;
  factory: string;
  cost: number | null;
  costUpdatedAt: string | null;
  /** Added from the admin (editable here); built-in products live in the code. */
  custom: boolean;
  /** A built-in product whose name / description / size / hidden was changed from here. */
  edited?: boolean;
  /** Added from the team account and waiting for approval (الفريق والعروض). */
  pending?: boolean;
  team?: boolean;
  /** Shown to customers as "نفدت الكمية" and cannot be ordered. */
  soldOut: boolean;
  /** Out because the inventory reached 0 (comes back by itself). */
  autoSoldOut?: boolean;
  /** Shown in the store's "بيج سايز" section. */
  bigSize?: boolean;
  imageAlt: string;
  /** The product's own price (null = the category price / offer only). */
  price: number | null;
  maxWeightKg: number | null;
};
type Data = { report: FinanceReport | null; products: ProductRow[]; expenses: Expense[]; directSales: DirectSale[]; factories: string[]; vaultConfigured: boolean; unreadableOldOrders: number };

/** "2026-11-03" or "2026-11" → "نوفمبر ٢٠٢٦". */
const cairoDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(date);
const today = () => cairoDay(new Date());
const daysAgo = (days: number) => cairoDay(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
const PRESETS = [
  { id: "all", label: "الكل", range: () => ({ from: "", to: "" }) },
  { id: "month", label: "الشهر ده", range: () => ({ from: `${today().slice(0, 8)}01`, to: today() }) },
  { id: "30", label: "آخر ٣٠ يوم", range: () => ({ from: daysAgo(29), to: today() }) },
] as const;
const CATEGORY_LABEL = Object.fromEntries(EXPENSE_CATEGORIES.map((category) => [category.id, category.label])) as Record<ExpenseCategory, string>;
const money = (value: number) => formatEGP(Math.round(value * 100) / 100);

function useFinanceApi() {
  const router = useRouter();
  return useCallback(async (url: string, init?: RequestInit) => {
    const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
    if (response.status === 401) {
      router.replace("/admin/login");
      throw new Error("انتهت الجلسة.");
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) throw new Error(result?.error?.message ?? "حصلت مشكلة. جربي تاني.");
    return result;
  }, [router]);
}

/**
 * `showMoney` ("الفلوس"): the profit report, expenses, direct sales, pieces taken. `showProducts` ("المنتجات والعروض"):
 * products, prices and the pricing calculator. The API sends no money figures to a user without "الفلوس".
 */
/** The parts of the finance section; each opens as its own page from the sidebar. */
export const FINANCE_PARTS = ["fin-summary", "fin-orders", "fin-expenses", "fin-direct", "fin-personal", "fin-products", "fin-calculator"] as const;
export type FinancePart = (typeof FINANCE_PARTS)[number];

export function FinanceTab({ showMoney = true, showProducts = true, part = "fin-summary" }: { showMoney?: boolean; showProducts?: boolean; part?: FinancePart }) {
  const api = useFinanceApi();
  const [preset, setPreset] = useState<string>("all");
  const [range, setRange] = useState({ from: "", to: "" });
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
      setData(await api(`/api/admin/finance?${query}`));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحمل الماليات.");
    } finally {
      setLoading(false);
    }
  }, [api, range.from, range.to]);

  useEffect(() => {
    // Loading the report when the tab opens or the dates change is the intended side effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const report = data?.report;
  const refreshButton = <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} className={loading ? "spin" : undefined} /></button>;
  // The period: chosen on any money page, kept when moving between them.
  const filters = (
    <div className="admin-filters">
      <div className="admin-presets small" role="group" aria-label="الفترة">
        {PRESETS.map((item) => (
          <button key={item.id} type="button" className={preset === item.id ? "active" : ""} onClick={() => { setPreset(item.id); setRange(item.range()); }}>{item.label}</button>
        ))}
      </div>
      <label>من <input type="date" value={range.from} max={range.to || undefined} onChange={(event) => { setPreset("custom"); setRange((current) => ({ ...current, from: event.target.value })); }} /></label>
      <label>لحد <input type="date" value={range.to} min={range.from || undefined} onChange={(event) => { setPreset("custom"); setRange((current) => ({ ...current, to: event.target.value })); }} /></label>
    </div>
  );
  const isSummary = part === "fin-summary";
  // Pages that follow the period get its bar on top (the products page does not use it).
  const showRangeBar = showMoney && !isSummary && part !== "fin-products";
  return (
    <>
      {showRangeBar && (
        <section className="admin-panel admin-fin-range" aria-label="الفترة">
          <div className="admin-panel-head">
            <h2>الفترة</h2>
            {refreshButton}
          </div>
          {filters}
        </section>
      )}
      {!isSummary && (error || !data) && (
        <section className="admin-panel">
          {error ? <p className="admin-error" role="alert">{error}</p> : <p className="admin-muted">جاري التحميل…</p>}
        </section>
      )}
      {showMoney && isSummary && <section className="admin-panel" id="fin-summary">
        <div className="admin-panel-head">
          <h2>الإدارة المالية · Financial Management</h2>
          {refreshButton}
        </div>
        {filters}
        {error && <p className="admin-error" role="alert">{error}</p>}
        {data && !data.vaultConfigured && <p className="admin-note">الأوردرات القديمة مش محسوبة لأن ORDER_DATA_KEY مش متضاف.</p>}
        {!data && !error && <p className="admin-muted">جاري الحساب…</p>}
        {report && (
          <>
            <section className="admin-cards">
              <div className="admin-card"><span>Total Sales · المبيعات</span><strong>{money(report.totals.sales)}</strong><small>{report.counts.confirmedOrders} أوردر مؤكد (شامل شحن العميلة){report.direct.count > 0 && ` + ${report.direct.count} بيع مباشر`}</small></div>
              <div className="admin-card"><span>Total Products Cost · تكلفة المنتجات</span><strong>{money(report.totals.productsCost)}</strong><small>بسعر المصنع وقت التأكيد</small></div>
              <div className="admin-card"><span>Total Expenses · المصروفات</span><strong>{money(report.totals.expenses)}</strong><small>{report.counts.expenses} مصروف</small></div>
              {report.totals.courierCharges > 0 && <div className="admin-card"><span>Courier charges · خصومات شركات الشحن</span><strong>{money(report.totals.courierCharges)}</strong><small>زيادة وزن وشحن مرتجعات ومصاريف تانية</small></div>}
              {report.totals.shippingGain > 0 && <div className="admin-card good"><span>Shipping gain · مكسب من فرق الشحن</span><strong>{money(report.totals.shippingGain)}</strong><small>الشركة حوّلت أكتر من المفروض، أو العميلة دفعتلك بنفسها</small></div>}
              {report.totals.courierCharges > 0 && report.totals.shippingGain > 0 && (() => {
                // Both above, as one number: what shipping did to the profit (already inside the net profit).
                const net = Math.round((report.totals.shippingGain - report.totals.courierCharges) * 100) / 100;
                return <div className={`admin-card${net >= 0 ? " good" : " bad"}`}><span>Net shipping · صافي الشحن</span><strong>{net < 0 ? `− ${money(-net)}` : money(net)}</strong><small>مكسب فرق الشحن − خصومات الشحن ({net < 0 ? "خسارة" : "مكسب"}، محسوب في صافي المكسب)</small></div>;
              })()}
              <div className={`admin-card${report.totals.netProfit >= 0 ? " good" : " bad"}`}><span>Net Profit · صافي المكسب</span><strong>{money(report.totals.netProfit)}</strong><small>المبيعات − التكلفة − المصروفات{report.totals.courierCharges > 0 ? " − خصومات الشحن" : ""}{report.totals.shippingGain > 0 ? " + فرق الشحن" : ""}</small></div>
              {(() => {
                // Net profit as a share of the same sales (products only, without the customer's shipping).
                const percent = profitMarginPercent(report.totals.netProfit, report.totals.sales);
                return <div className={`admin-card${percent === null ? "" : percent >= 0 ? " good" : " bad"}`}><span>Profit margin · هامش الربح %</span><strong><bdi dir="ltr">{formatPercent(percent)}</bdi></strong><small>{percent === null ? "مفيش مبيعات في الفترة دي" : "صافي المكسب ÷ المبيعات (من غير الشحن)"}</small></div>;
              })()}
            </section>
            <PieceCards report={report} />
            <section className="admin-fin-stages" aria-label="المكسب حسب حالة الأوردر">
              {([
                ["confirmed", "مؤكد ولسه متسلمش", "مكسب متوقع", "هيتحصّل لما يتسلم — لسه ممكن يرجع"],
                ["delivered", "اتسلم", "مكسب اتحصّل", "الفلوس وصلت"],
                ["pending", "مستني تأكيد", "لو اتأكدوا كلهم", "مش محسوب في صافي المكسب لسه"],
              ] as const).map(([key, label, profitLabel, note]) => {
                const stage = report.stages[key];
                return (
                  <div key={key} className={`admin-fin-stage ${key}`}>
                    <span className="admin-fin-stage-head">{label} <small>· {stage.orders} أوردر · {stage.pieces} قطعة</small></span>
                    <span className="admin-fin-stage-row"><span>المبيعات</span><strong>{money(stage.sales)}</strong></span>
                    <span className="admin-fin-stage-row"><span>{profitLabel}</span><strong className={stage.netProfit < 0 ? "admin-negative" : "admin-positive"}>{money(stage.netProfit)}</strong></span>
                    <small className="admin-muted">{note}</small>
                  </div>
                );
              })}
              {report.direct.count > 0 && (
                <div className="admin-fin-stage direct">
                  <span className="admin-fin-stage-head">بيع مباشر <small>· {report.direct.count} بيعة · {report.direct.pieces} قطعة</small></span>
                  <span className="admin-fin-stage-row"><span>المبيعات</span><strong>{money(report.direct.sales)}</strong></span>
                  <span className="admin-fin-stage-row"><span>المكسب</span><strong className={report.direct.profit < 0 ? "admin-negative" : "admin-positive"}>{money(report.direct.profit)}</strong></span>
                  <small className="admin-muted">صحابك وقرايبك — داخل في صافي المكسب</small>
                </div>
              )}
              {report.personal.count > 0 && (
                <div className="admin-fin-stage personal">
                  <span className="admin-fin-stage-head">خدتيه لنفسك <small>· {report.personal.pieces} قطعة</small></span>
                  <span className="admin-fin-stage-row"><span>بسعر المصنع</span><strong className="admin-negative">− {money(report.personal.cost)}</strong></span>
                  <small className="admin-muted">متشال من المخزون ومن تمن البضاعة اللي اشتريتيها، مش من المكسب{report.personal.missingCostLines > 0 && " · فيه قطعة من غير سعر مصنع"}</small>
                </div>
              )}
            </section>
            {(report.counts.estimatedOrders > 0 || report.counts.missingCostOrders > 0 || report.counts.returnedOrders > 0) && (
              <div className="admin-qty-sources-box">
                {report.counts.estimatedOrders > 0 && <div><span className="admin-flag warn">تكلفة تقديرية</span> {report.counts.estimatedOrders} أوردر اتأكد قبل ما سعر المصنع يتسجل، فتكلفته محسوبة بسعر المصنع الحالي.</div>}
                {report.counts.missingCostOrders > 0 && <div><span className="admin-flag warn">تكلفة ناقصة</span> {report.counts.missingCostOrders} أوردر فيه منتج مالوش سعر مصنع لسه؛ القطع دي مش محسوبة في التكلفة. ضيفي سعرها من صفحة &quot;المنتجات والأسعار&quot;.</div>}
                {report.counts.returnedOrders > 0 && <div><span className="admin-flag info">مرتجع</span> {report.counts.returnedOrders} أوردر مرتجع ({money(report.returnedValue)}) مش محسوب في المبيعات ولا التكلفة. شحن المرتجع يتسجل مصروف &quot;شحن المرتجعات&quot;.</div>}
              </div>
            )}
            {(report.totals.stockPurchases > 0 || report.personal.cost > 0) && (
              <div className="admin-fin-stock">
                <div className="admin-fin-stock-rows">
                  <span>اشتريتي بضاعة من المصنع بـ <strong>{money(report.totals.stockPurchases)}</strong></span>
                  {report.personal.cost > 0 && <span>منها خدتي لنفسك بـ <strong className="admin-negative">− {money(report.personal.cost)}</strong> <small className="admin-muted">({report.personal.pieces} قطعة)</small></span>}
                  {report.personal.cost > 0 && <span>يعني جبتي بضاعة للبيع بـ <strong>{money(report.totals.stockForSale)}</strong></span>}
                </div>
                <small className="admin-muted">متسجلة للمتابعة ومش مخصومة من صافي المكسب، لأن سعر المصنع لكل قطعة اتباعت مخصوم في &quot;تكلفة المنتجات&quot; (علشان نفس البضاعة ما تتخصمش مرتين).{report.personal.missingCostLines > 0 && " فيه قطعة خدتيها لنفسك من غير سعر مصنع، فمش محسوبة هنا."}</small>
              </div>
            )}
            <div className="admin-fin-categories">
              {report.expensesByCategory.filter((row) => row.amount > 0).map((row) => <span key={row.category}>{row.label}: <strong>{money(row.amount)}</strong></span>)}
            </div>
          </>
        )}
      </section>}

      {data && (
        <>
          {showProducts && part === "fin-products" && <ProductsPricing products={data.products} factories={data.factories} onSaved={load} />}
          {showProducts && part === "fin-calculator" && report && <PricingCalculator key={`${report.range.from}|${report.range.to}|${report.totals.expenses}`} products={data.products} report={report} />}
          {showMoney && (
            <>
              {part === "fin-expenses" && <Expenses expenses={data.expenses} range={range} onChanged={load} />}
              {part === "fin-direct" && <DirectSales sales={(data.directSales ?? []).filter((sale) => !isPersonalTake(sale))} products={data.products} range={range} onChanged={load} />}
              {part === "fin-personal" && <PersonalTakes takes={(data.directSales ?? []).filter(isPersonalTake)} products={data.products} range={range} onChanged={load} />}
              {part === "fin-orders" && report && <OrdersProfit report={report} />}
            </>
          )}
        </>
      )}
    </>
  );
}

// ── Products & Pricing ────────────────────────────────────────────────────

function ProductsPricing({ products, factories, onSaved }: { products: ProductRow[]; factories: string[]; onSaved: () => Promise<void> }) {
  const api = useFinanceApi();
  const [dialog, setDialog] = useState<{ mode: "add" } | { mode: "edit"; product: ProductRow } | null>(null);

  /** Adds a factory to the list (asked by name), then reloads; returns the name or null. */
  async function newFactory() {
    const name = window.prompt("اسم المصنع الجديد:")?.replace(/\s+/g, " ").trim();
    if (!name) return null;
    try {
      await api("/api/admin/finance/factories", { method: "POST", body: JSON.stringify({ name }) });
      await onSaved();
      return name;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نضيف المصنع.");
      return null;
    }
  }
  const [query, setQuery] = useState("");
  // Which products: on the store, hidden from it only, or all of them.
  const [shown, setShown] = useState<"all" | "visible" | "hidden">("all");
  const [showDeleted, setShowDeleted] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { factory: string; cost: string }>>({});
  // A saved factory price is locked; "تعديل" opens it again (e.g. the factory changed its price).
  const [unlocked, setUnlocked] = useState<Set<string>>(new Set());
  const relock = (productId: string) => {
    setDrafts((current) => {
      const next = { ...current };
      delete next[productId];
      return next;
    });
    setUnlocked((current) => {
      const next = new Set(current);
      next.delete(productId);
      return next;
    });
  };

  async function toggleBigSize(product: ProductRow) {
    setBusy(product.productId);
    setError("");
    try {
      await api(`/api/admin/products/${product.productId}/big-size`, { method: "PUT", body: JSON.stringify({ bigSize: !product.bigSize }) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy("");
    }
  }

  async function toggleSoldOut(product: ProductRow) {
    if (!product.soldOut && !window.confirm(`${product.name}: يظهر للعميلات "نفدت الكمية" ومحدش يقدر يطلبه لحد ما ترجّعيه متاح؟`)) return;
    setBusy(product.productId);
    setError("");
    try {
      await api(`/api/admin/products/${product.productId}/stock`, { method: "PUT", body: JSON.stringify({ soldOut: !product.soldOut }) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy("");
    }
  }
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Selling price shown to customers: edited in place, one product at a time.
  const [priceDraft, setPriceDraft] = useState<{ productId: string; value: string; was: string } | null>(null);

  /** value: new selling price (null = original). was: price before the discount (null = none, undefined = unchanged). */
  async function savePrice(product: ProductRow, value: number | null, was?: number | null) {
    if (value !== null && (!Number.isInteger(value) || value < 1)) {
      setError("سعر البيع لازم يبقى رقم صحيح أكبر من صفر.");
      return;
    }
    const finalPrice = value ?? product.basePrice;
    if (was != null && (!Number.isInteger(was) || finalPrice === null || was <= finalPrice)) {
      setError("السعر قبل الخصم لازم يبقى رقم صحيح أكبر من سعر البيع (أو فاضي من غير خصم).");
      return;
    }
    if (value !== null && product.basePrice !== null && Math.abs(value - product.salePrice!) / product.salePrice! > 0.5
      && !window.confirm(`${product.name}: السعر هيتغير من ${product.salePrice} لـ ${value} ج.م. متأكدة؟`)) return;
    setBusy(product.productId);
    setError("");
    try {
      await api(`/api/admin/products/${product.productId}/price`, { method: "PUT", body: JSON.stringify(was === undefined ? { price: value } : { price: value, was }) });
      setPriceDraft(null);
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ السعر.");
    } finally {
      setBusy("");
    }
  }
  const words = query.trim().toLowerCase();
  const deletedCount = products.filter((product) => product.deleted).length;
  const listed = products.filter((product) => (showDeleted ? product.deleted : !product.deleted));
  const hiddenCount = listed.filter((product) => product.hidden).length;
  const rows = listed.filter((product) => (showDeleted || shown === "all" || (shown === "hidden") === product.hidden) && (!words || `${product.name} ${product.productId}`.toLowerCase().includes(words)));
  const active = products.filter((product) => !product.deleted);
  const priced = active.filter((product) => product.cost !== null).length;

  async function setDeleted(product: ProductRow, deleted: boolean) {
    if (deleted && !window.confirm(`مسح "${product.name}"؟\nهيختفي من الموقع ومن الجدول ده. الأوردرات القديمة وحساباتها مش هتتأثر، وتقدري ترجعيه من "المنتجات الممسوحة".`)) return;
    setBusy(product.productId);
    setError("");
    try {
      await api(`/api/admin/products/${product.productId}/deleted`, { method: "PUT", body: JSON.stringify({ deleted }) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy("");
    }
  }

  async function save(product: ProductRow) {
    const draft = drafts[product.productId];
    if (!draft) return;
    const cost = draft.cost.trim() === "" ? null : Number(draft.cost);
    if (cost !== null && (!Number.isFinite(cost) || cost < 0)) {
      setError("سعر المصنع لازم يبقى رقم موجب أو فاضي.");
      return;
    }
    setBusy(product.productId);
    setError("");
    try {
      await api(`/api/admin/finance/costs/${product.productId}`, { method: "PUT", body: JSON.stringify({ factory: draft.factory, cost }) });
      relock(product.productId);
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="admin-panel" id="fin-products">
      <div className="admin-panel-head">
        <h2>المنتجات والأسعار · Products &amp; Pricing ({priced} من {active.length} ليهم سعر مصنع)</h2>
        <button type="button" className="admin-primary" onClick={() => setDialog({ mode: "add" })}><Plus size={15} /> إضافة منتج</button>
      </div>
      <div className="admin-filters">
        <input type="search" className="admin-search" placeholder="بحث باسم المنتج أو الكود" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="بحث" />
        {!showDeleted && (
          <select className="admin-select" value={shown} onChange={(event) => setShown(event.target.value as typeof shown)} aria-label="المنتجات المخفية">
            <option value="all">كل المنتجات</option>
            <option value="visible">اللي ظاهرة على الموقع بس</option>
            <option value="hidden">المخفية من الموقع بس ({hiddenCount})</option>
          </select>
        )}
        {(deletedCount > 0 || showDeleted) && <label className="admin-check"><input type="checkbox" checked={showDeleted} onChange={(event) => setShowDeleted(event.target.checked)} /> المنتجات الممسوحة ({deletedCount})</label>}
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-table-wrap">
        <table className="admin-table admin-fin-products">
          <thead><tr><th>المنتج</th><th>الكود</th><th>المصنع</th><th>سعر المصنع للقطعة</th><th>سعر البيع للقطعة</th><th>هامش القطعة</th><th>المخزون</th><th /></tr></thead>
          <tbody>
            {rows.map((product) => {
              const draft = drafts[product.productId];
              const factory = draft?.factory ?? product.factory;
              const costText = draft?.cost ?? (product.cost === null ? "" : String(product.cost));
              const cost = costText.trim() === "" ? null : Number(costText);
              const margin = product.salePrice !== null && cost !== null && Number.isFinite(cost) ? product.salePrice - cost : null;
              const edit = (change: Partial<{ factory: string; cost: string }>) =>
                setDrafts((current) => ({ ...current, [product.productId]: { factory, cost: costText, ...change } }));
              const locked = product.cost !== null && !unlocked.has(product.productId) && !draft;
              return (
                <tr key={product.productId} className={product.hidden ? "dim" : ""}>
                  <td>
                    <span className="admin-product">
                      {product.image
                        // eslint-disable-next-line @next/next/no-img-element -- admin thumbnail of the real product photo
                        ? <img src={product.image} alt="" width={34} height={34} loading="lazy" />
                        : <span className="admin-thumb missing"><ImageOff size={14} /></span>}
                      <span>{product.name}{product.pending ? <small> · مستني موافقتك (من الفريق)</small> : product.hidden && <small> · مخفي من الموقع</small>}{!product.pending && product.team && <small> · من الفريق</small>}</span>
                    </span>
                  </td>
                  <td dir="ltr" className="mono">{product.productId}</td>
                  <td>
                    {locked ? <span className="admin-locked">{factory}</span> : (
                    <select
                      className="admin-inline-input"
                      value={factory}
                      onChange={async (event) => {
                        if (event.target.value !== "__new") return edit({ factory: event.target.value });
                        const name = await newFactory();
                        if (name) edit({ factory: name });
                      }}
                      aria-label={`مصنع ${product.name}`}
                    >
                      {[...new Set([...factories, factory])].map((name) => <option key={name} value={name}>{name}</option>)}
                      <option value="__new">＋ مصنع جديد…</option>
                    </select>
                    )}
                  </td>
                  <td>
                    {locked
                      ? <span className="admin-locked strong">{money(product.cost ?? 0)}</span>
                      : <input className="admin-inline-input narrow" type="number" min={0} inputMode="decimal" value={costText} placeholder="—" onChange={(event) => edit({ cost: event.target.value })} aria-label={`سعر المصنع ${product.name}`} />}
                  </td>
                  <td className="admin-sale-price">
                    {product.salePrice === null ? <span className="admin-muted">ضمن العرض بس</span> : priceDraft?.productId === product.productId ? (
                      <form className="admin-price-edit" onSubmit={(event) => { event.preventDefault(); void savePrice(product, Number(priceDraft.value), priceDraft.was.trim() === "" ? null : Number(priceDraft.was)); }}>
                        <label><span>السعر</span><input className="admin-inline-input narrow" type="number" min={1} step={1} inputMode="numeric" autoFocus value={priceDraft.value} onChange={(event) => setPriceDraft({ ...priceDraft, value: event.target.value })} aria-label={`سعر البيع ${product.name}`} /></label>
                        <label><span>بدل (قبل الخصم)</span><input className="admin-inline-input narrow" type="number" min={1} step={1} inputMode="numeric" value={priceDraft.was} placeholder="من غير خصم" onChange={(event) => setPriceDraft({ ...priceDraft, was: event.target.value })} aria-label={`السعر قبل الخصم ${product.name}`} /></label>
                        <button type="submit" disabled={busy === product.productId} aria-label="حفظ سعر البيع" title="حفظ"><Save size={14} /></button>
                        <button type="button" onClick={() => setPriceDraft(null)} aria-label="إلغاء" title="إلغاء"><X size={14} /></button>
                      </form>
                    ) : (
                      <>
                        <span className="admin-locked strong">{money(product.salePrice)}</span>
                        {product.wasPrice !== null && <s className="admin-price-strike">{money(product.wasPrice)}</s>}
                        <button type="button" className="admin-price-btn" disabled={busy === product.productId} onClick={() => setPriceDraft({ productId: product.productId, value: String(product.salePrice), was: product.wasPrice === null ? "" : String(product.wasPrice) })} aria-label={`تعديل سعر البيع ${product.name}`} title="تعديل السعر اللي بيظهر للعميلات"><Pencil size={13} /></button>
                        {!product.custom && product.basePrice !== null && product.basePrice !== product.salePrice && (
                          <small className="admin-price-was">
                            كان {money(product.basePrice)} ·{" "}
                            <button type="button" className="admin-link" disabled={busy === product.productId} onClick={() => void savePrice(product, null)}>رجّعيه</button>
                          </small>
                        )}
                      </>
                    )}
                  </td>
                  <td>{margin === null ? "—" : <span className={margin < 0 ? "admin-negative" : ""}>{money(margin)}</span>}</td>
                  <td>
                    <button type="button" className={`admin-stock${product.soldOut ? " out" : ""}`} disabled={busy === product.productId} onClick={() => void toggleSoldOut(product)} aria-pressed={product.soldOut} title={product.soldOut ? "دوسي علشان يرجع متاح" : "دوسي لو الكمية خلصت"}>
                      {product.soldOut ? <><CircleSlash size={13} aria-hidden="true" /> نفدت الكمية</> : <><PackageCheck size={13} aria-hidden="true" /> متاح</>}
                    </button>
                    {product.autoSoldOut && !product.soldOut && <span className="admin-flag warn" title="المخزون خلص؛ هيرجع متاح لوحده لما تسجلي بضاعة وصلت">نفدت (المخزون)</span>}
                    <button type="button" className={`admin-bigsize${product.bigSize ? " on" : ""}`} disabled={busy === product.productId} onClick={() => void toggleBigSize(product)} aria-pressed={Boolean(product.bigSize)} title={product.bigSize ? "دوسي علشان تشيليه من قسم بيج سايز" : "دوسي علشان يظهر في قسم بيج سايز على الموقع"}>
                      {product.bigSize ? "✓ بيج سايز" : "+ بيج سايز"}
                    </button>
                  </td>
                  <td className="actions">
                    {locked && <button type="button" onClick={() => setUnlocked((current) => new Set(current).add(product.productId))}><Pencil size={14} /> تعديل السعر</button>}
                    {!locked && draft && <button type="button" disabled={busy === product.productId} onClick={() => void save(product)}><Save size={14} /> حفظ</button>}
                    {!locked && product.cost !== null && <button type="button" onClick={() => relock(product.productId)} aria-label="إلغاء التعديل"><X size={14} /></button>}
                    {product.deleted ? (
                      <button type="button" disabled={busy === product.productId} onClick={() => void setDeleted(product, false)}><RotateCcw size={14} /> رجّعيه</button>
                    ) : (
                      <>
                        <button type="button" onClick={() => setDialog({ mode: "edit", product })}><Pencil size={14} /> تعديل المنتج</button>
                        <button type="button" className="danger" disabled={busy === product.productId} onClick={() => void setDeleted(product, true)} aria-label={`مسح ${product.name}`}><Trash2 size={14} /> مسح</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {dialog && (
        <ProductDialog
          product={dialog.mode === "edit" ? dialog.product : null}
          factories={factories}
          onNewFactory={newFactory}
          onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); await onSaved(); }}
        />
      )}
      <p className="admin-muted small">المنتجات هي نفسها منتجات كتالوج الموقع ومربوطة بالكود. المنتج اللي بتضيفيه من هنا بيظهر على الموقع للبيع خلال ثواني، وبيتعدل من زرار &quot;تعديل المنتج&quot;؛ صور وأسماء منتجات الموقع الأساسية بتتعدل من الكود. المصنع الافتراضي لكل المنتجات &quot;مصنع القاهرة&quot;. سعر البيع هو السعر اللي بيظهر للعميلات على الموقع: بيتعدل من زرار القلم جنبه ويظهر على الموقع خلال ثواني، والأوردرات اللي اتعملت قبل كده بتفضل بسعرها؛ قطع البيجامات والبلانكيت جوه العرض بتتباع بسعر العرض. سعر المصنع بيتحفظ مع كل أوردر وقت تأكيده، فتغييره بعد كده مش بيغيّر أرباح الأوردرات المؤكدة قبل كده.</p>
    </section>
  );
}

// ── Expenses ──────────────────────────────────────────────────────────────

type ExpenseForm = { name: string; category: ExpenseCategory; amount: string; date: string; spreadFrom: string; spreadTo: string; notes: string };
const emptyForm = (): ExpenseForm => {
  const date = today();
  const month = monthBounds(date);
  return { name: "", category: "ads", amount: "", date, spreadFrom: month.from, spreadTo: month.to, notes: "" };
};
/** "1 نوفمبر" / "15 نوفمبر 2026". */
const dayLabel = (day: string, withYear = false) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const spreadLabel = (expense: Pick<Expense, "date" | "spreadFrom" | "spreadTo">) => {
  const { from, to } = expenseSpreadOf(expense);
  return `من ${dayLabel(from)} لحد ${dayLabel(to, true)}`;
};

function Expenses({ expenses, range, onChanged }: { expenses: Expense[]; range: { from: string; to: string }; onChanged: () => Promise<void> }) {
  const api = useFinanceApi();
  const [form, setForm] = useState<ExpenseForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("");
  const shown = expenses.filter((expense) => (!range.from || expense.date >= range.from) && (!range.to || expense.date <= range.to) && (!category || expense.category === category));
  const total = shown.reduce((sum, expense) => sum + expense.amount, 0);
  // Many at once: tick expenses, pick the days, apply. Only deducted expenses are spread over orders.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState(() => monthBounds(today()));
  const selectable = shown.filter((expense) => !NOT_DEDUCTED_CATEGORIES.includes(expense.category));
  const picked = selectable.filter((expense) => selected.has(expense.id));
  const allPicked = selectable.length > 0 && picked.length === selectable.length;
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  async function applySpread() {
    if (picked.length === 0) return setError("علّمي على المصروفات اللي عايزة تحددي أيامها الأول.");
    if (!bulk.from || !bulk.to) return setError("حددي يوم البداية ويوم النهاية.");
    if (bulk.to < bulk.from) return setError("يوم البداية لازم يكون قبل يوم النهاية.");
    const label = spreadLabel({ date: bulk.from, spreadFrom: bulk.from, spreadTo: bulk.to });
    if (!window.confirm(`${picked.length} مصروف (${money(picked.reduce((sum, expense) => sum + expense.amount, 0))}) هيتوزعوا على أوردرات ${label}. تأكيد؟`)) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/finance/expenses/spread", { method: "POST", body: JSON.stringify({ ids: picked.map((expense) => expense.id), spreadFrom: bulk.from, spreadTo: bulk.to }) });
      setSelected(new Set());
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    const amount = Number(form.amount);
    if (!form.name.trim() || !Number.isFinite(amount) || amount <= 0 || !form.date) {
      setError("اكتبي اسم المصروف ومبلغ أكبر من صفر والتاريخ.");
      return;
    }
    if (!form.spreadFrom || !form.spreadTo) {
      setError("حددي الأوردرات اللي المصروف يتوزع عليها: من يوم كام لحد يوم كام.");
      return;
    }
    if (form.spreadTo < form.spreadFrom) {
      setError("يوم البداية لازم يكون قبل يوم النهاية.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body = JSON.stringify({ ...form, amount });
      if (editingId) await api(`/api/admin/finance/expenses/${editingId}`, { method: "PATCH", body });
      else await api("/api/admin/finance/expenses", { method: "POST", body });
      setForm(emptyForm());
      setEditingId(null);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(expense: Expense) {
    if (!window.confirm(`حذف المصروف "${expense.name}" (${money(expense.amount)})؟`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/finance/expenses/${expense.id}`, { method: "DELETE" });
      if (editingId === expense.id) {
        setEditingId(null);
        setForm(emptyForm());
      }
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحذف.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel" id="fin-expenses">
      <div className="admin-panel-head">
        <h2>المصروفات · Expenses</h2>
      </div>
      <div className="admin-fin-form">
        <label className="admin-field"><span>اسم المصروف</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="admin-field"><span>التصنيف</span>
          <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as ExpenseCategory })}>
            {EXPENSE_CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="admin-field"><span>المبلغ (ج.م)</span><input type="number" min={0} inputMode="decimal" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
        <label className="admin-field"><span>التاريخ</span><input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
        <label className="admin-field"><span>يتوزع على أوردرات من يوم</span><input type="date" value={form.spreadFrom} max={form.spreadTo || undefined} onChange={(event) => setForm({ ...form, spreadFrom: event.target.value })} /></label>
        <label className="admin-field"><span>لحد يوم</span><input type="date" value={form.spreadTo} min={form.spreadFrom || undefined} onChange={(event) => setForm({ ...form, spreadTo: event.target.value })} /></label>
        <label className="admin-field wide"><span>ملاحظات</span><input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
        <div className="admin-fin-form-actions">
          <button type="button" className="admin-primary" disabled={busy} onClick={() => void submit()}>{editingId ? <><Save size={15} /> حفظ التعديل</> : <><Plus size={15} /> إضافة مصروف</>}</button>
          {editingId && <button type="button" className="admin-chip" onClick={() => { setEditingId(null); setForm(emptyForm()); }}><X size={14} /> إلغاء التعديل</button>}
        </div>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-filters">
        <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="التصنيف">
          <option value="">كل التصنيفات</option>
          {EXPENSE_CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <span className="admin-muted">{shown.length} مصروف في الفترة · الإجمالي <strong>{money(total)}</strong></span>
      </div>
      {selectable.length > 0 && (
        <div className="fin-spread-bar" role="group" aria-label="توزيع أكتر من مصروف مرة واحدة">
          <label className="admin-check"><input type="checkbox" checked={allPicked} onChange={() => setSelected(allPicked ? new Set() : new Set(selectable.map((expense) => expense.id)))} /> اختاري الكل ({selectable.length})</label>
          <label className="admin-field"><span>يتوزعوا على أوردرات من يوم</span><input type="date" value={bulk.from} max={bulk.to || undefined} onChange={(event) => setBulk({ ...bulk, from: event.target.value })} /></label>
          <label className="admin-field"><span>لحد يوم</span><input type="date" value={bulk.to} min={bulk.from || undefined} onChange={(event) => setBulk({ ...bulk, to: event.target.value })} /></label>
          <button type="button" className="admin-primary" disabled={busy || picked.length === 0} onClick={() => void applySpread()}>حددي الأيام لـ {picked.length} مصروف</button>
          <small className="admin-muted">بيتطبق على المصروفات اللي ظاهرة في الفترة والتصنيف المختارين. عشان تشوفي كل المصروفات، فضّي تاريخ الفترة اللي فوق.</small>
        </div>
      )}
      {shown.length === 0 ? <p className="admin-muted empty">مفيش مصروفات في الفترة دي.</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th aria-label="اختيار" /><th>التاريخ</th><th>المصروف</th><th>التصنيف</th><th>المبلغ</th><th>متوزع على أوردرات</th><th>ملاحظات</th><th>إجراء</th></tr></thead>
            <tbody>
              {shown.map((expense) => (
                <tr key={expense.id} className={selected.has(expense.id) ? "active" : undefined}>
                  <td>{NOT_DEDUCTED_CATEGORIES.includes(expense.category) ? null : <input type="checkbox" checked={selected.has(expense.id)} onChange={() => toggle(expense.id)} aria-label={`اختيار ${expense.name}`} />}</td>
                  <td dir="ltr">{expense.date}</td>
                  <td>{expense.name}</td>
                  <td>{CATEGORY_LABEL[expense.category] ?? expense.category}</td>
                  <td>{money(expense.amount)}</td>
                  <td>{NOT_DEDUCTED_CATEGORIES.includes(expense.category) ? <span className="admin-muted">مش بيتخصم</span> : <>{spreadLabel(expense)}{!expense.spreadFrom && <small className="admin-muted"> (شهر المصروف)</small>}</>}</td>
                  <td className="wrap">{expense.notes || "—"}</td>
                  <td className="actions">
                    <button type="button" disabled={busy} onClick={() => { setEditingId(expense.id); const spread = expenseSpreadOf(expense); setForm({ name: expense.name, category: expense.category, amount: String(expense.amount), date: expense.date, spreadFrom: spread.from, spreadTo: spread.to, notes: expense.notes }); }}><Pencil size={14} /> تعديل</button>
                    <button type="button" disabled={busy} className="danger" onClick={() => void remove(expense)} aria-label="حذف"><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted small">الشحن اللي العميلة بتدفعه مش داخل في المبيعات (بيروح لشركة الشحن)، فمتسجليهوش مصروف. سجلي في &quot;شحن الأوردرات على حسابك&quot; بس الشحن اللي إنتِ دفعتيه من جيبك (شحن مجاني، أو فرق شركة الشحن عن اللي العميلة دفعته)، وشحن المرتجعات في &quot;شحن المرتجعات&quot;.</p>
    </section>
  );
}

// ── Piece counts (same dates as the money cards) ──────────────────────────

const pieceCount = new Intl.NumberFormat("en-US");

function PieceCards({ report }: { report: FinanceReport }) {
  const { confirmed, delivered, pending } = report.stages;
  const online = confirmed.pieces + delivered.pieces;
  const returned = report.orders.filter((row) => row.status === "returned");
  const returnedPieces = returned.reduce((sum, row) => sum + row.pieces, 0);
  const cards: { label: string; value: number; note: string; tone?: string }[] = [
    { label: "القطع المباعة", value: online + report.direct.pieces, note: `${pieceCount.format(online)} أونلاين${report.direct.pieces ? ` + ${pieceCount.format(report.direct.pieces)} بيع مباشر` : ""}`, tone: "good" },
    { label: "قطع اتسلمت", value: delivered.pieces, note: `${delivered.orders} أوردر` },
    { label: "مؤكدة ولسه متسلمتش", value: confirmed.pieces, note: `${confirmed.orders} أوردر` },
    { label: "مستنية تأكيد", value: pending.pieces, note: `${pending.orders} أوردر` },
    { label: "قطع مرتجعة", value: returnedPieces, note: `${returned.length} أوردر` },
    { label: "خدتيها لنفسك", value: report.personal.pieces, note: "متشالة من المخزون" },
  ];
  return (
    <section className="admin-cards pieces" aria-label="عدد القطع">
      {cards.map((card) => (
        <div key={card.label} className={`admin-card${card.tone ? ` ${card.tone}` : ""}`}>
          <span>{card.label}</span>
          <strong>{pieceCount.format(card.value)} <small>قطعة</small></strong>
          <small>{card.note}</small>
        </div>
      ))}
    </section>
  );
}

// ── Direct sales (friends and family, outside social media) ──────────────

type DirectLineForm = { key: number; productId: string; name: string; quantity: string; price: string; cost: string };
type DirectForm = { date: string; buyer: string; extraCost: string; notes: string; lines: DirectLineForm[] };

let directLineKey = 0;
const newDirectLine = (): DirectLineForm => ({ key: directLineKey++, productId: "", name: "", quantity: "1", price: "", cost: "" });
const emptyDirectForm = (): DirectForm => ({ date: today(), buyer: "", extraCost: "", notes: "", lines: [newDirectLine()] });
const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));

function DirectSales({ sales, products, range, onChanged }: { sales: DirectSale[]; products: ProductRow[]; range: { from: string; to: string }; onChanged: () => Promise<void> }) {
  const api = useFinanceApi();
  const [form, setForm] = useState<DirectForm>(emptyDirectForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = sales.filter((sale) => (!range.from || sale.date >= range.from) && (!range.to || sale.date <= range.to));
  const totals = shown.reduce((sum, sale) => {
    const value = directSaleMoney(sale);
    return { sales: sum.sales + value.sales, profit: sum.profit + value.profit, pieces: sum.pieces + value.pieces };
  }, { sales: 0, profit: 0, pieces: 0 });
  const byId = new Map(products.map((product) => [product.productId, product]));

  const setLine = (key: number, change: Partial<DirectLineForm>) => setForm((current) => ({ ...current, lines: current.lines.map((line) => (line.key === key ? { ...line, ...change } : line)) }));
  function chooseProduct(line: DirectLineForm, productId: string) {
    const product = byId.get(productId);
    setLine(line.key, {
      productId,
      name: product ? "" : line.name,
      // Start from the store price and the factory cost; both can be changed for this sale.
      price: product ? String(product.salePrice ?? offerPiecePrice()) : line.price,
      cost: product ? (product.cost === null ? "" : String(product.cost)) : line.cost,
    });
  }

  // Live preview of this sale.
  const preview = form.lines.reduce((sum, line) => {
    const quantity = Number(line.quantity) || 0;
    const price = Number(line.price) || 0;
    const cost = numberOrNull(line.cost);
    return { sales: sum.sales + price * quantity, cost: sum.cost + (cost !== null && Number.isFinite(cost) ? cost * quantity : 0) };
  }, { sales: 0, cost: 0 });
  const previewProfit = preview.sales - preview.cost - (Number(form.extraCost) || 0);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = JSON.stringify({
        date: form.date,
        buyer: form.buyer,
        extraCost: numberOrNull(form.extraCost),
        notes: form.notes,
        lines: form.lines.map((line) => ({ productId: line.productId, name: line.name, quantity: Number(line.quantity), unitPrice: numberOrNull(line.price), unitCost: numberOrNull(line.cost) })),
      });
      if (editingId) await api(`/api/admin/finance/direct/${editingId}`, { method: "PATCH", body });
      else await api("/api/admin/finance/direct", { method: "POST", body });
      setForm(emptyDirectForm());
      setEditingId(null);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  function edit(sale: DirectSale) {
    setEditingId(sale.id);
    setError("");
    setForm({
      date: sale.date,
      buyer: sale.buyer,
      extraCost: sale.extraCost ? String(sale.extraCost) : "",
      notes: sale.notes,
      lines: sale.lines.map((line) => ({ key: directLineKey++, productId: line.productId, name: line.productId ? "" : line.name, quantity: String(line.quantity), price: String(line.unitPrice), cost: line.unitCost === null ? "" : String(line.unitCost) })),
    });
  }

  async function remove(sale: DirectSale) {
    if (!window.confirm(`حذف البيعة${sale.buyer ? ` لـ "${sale.buyer}"` : ""} (${money(directSaleMoney(sale).sales)})؟`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/finance/direct/${sale.id}`, { method: "DELETE" });
      if (editingId === sale.id) {
        setEditingId(null);
        setForm(emptyDirectForm());
      }
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحذف.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel" id="fin-direct">
      <div className="admin-panel-head">
        <h2>بيع مباشر · صحابي وقرايبي</h2>
      </div>
      <p className="admin-muted small">الحاجات اللي بتبعيها بنفسك بره السوشيال ميديا والموقع. اختاري القطعة من منتجاتك (بيتملى سعرها وسعر المصنع لوحدهم وتقدري تغيريهم)، أو اكتبي اسم حاجة مش على الموقع.</p>
      <div className="admin-fin-form">
        <label className="admin-field"><span>التاريخ</span><input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
        <label className="admin-field"><span>لمين (اختياري)</span><input value={form.buyer} maxLength={80} placeholder="مثلاً: صاحبتي، خالتي" onChange={(event) => setForm({ ...form, buyer: event.target.value })} /></label>
      </div>
      <div className="direct-lines">
        {form.lines.map((line, index) => {
          const quantity = Number(line.quantity) || 0;
          return (
            <div className="direct-line" key={line.key}>
              <label className="admin-field product">
                <span>قطعة {index + 1}</span>
                <select value={line.productId} onChange={(event) => chooseProduct(line, event.target.value)}>
                  <option value="">— حاجة مش من الموقع —</option>
                  {categoryOrder.map((category) => (
                    <optgroup key={category} label={categoryInfo[category].label}>
                      {products.filter((product) => product.category === category).map((product) => <option key={product.productId} value={product.productId}>{product.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
              {!line.productId && <label className="admin-field"><span>اسمها</span><input value={line.name} maxLength={120} onChange={(event) => setLine(line.key, { name: event.target.value })} /></label>}
              <label className="admin-field qty"><span>العدد</span><input type="number" min={1} inputMode="numeric" value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value })} /></label>
              <label className="admin-field price"><span>بعتها بكام (للقطعة)</span><input type="number" min={0} inputMode="decimal" value={line.price} onChange={(event) => setLine(line.key, { price: event.target.value })} /></label>
              <label className="admin-field price"><span>سعر المصنع (للقطعة)</span><input type="number" min={0} inputMode="decimal" value={line.cost} placeholder="مش معروف" onChange={(event) => setLine(line.key, { cost: event.target.value })} /></label>
              <span className="direct-line-total">{money((Number(line.price) || 0) * quantity)}</span>
              <button type="button" className="admin-icon-btn danger" disabled={form.lines.length === 1} onClick={() => setForm((current) => ({ ...current, lines: current.lines.filter((item) => item.key !== line.key) }))} aria-label={`شيلي قطعة ${index + 1}`}><Trash2 size={15} /></button>
            </div>
          );
        })}
        <button type="button" className="admin-chip" onClick={() => setForm((current) => ({ ...current, lines: [...current.lines, newDirectLine()] }))}><Plus size={14} /> قطعة كمان</button>
      </div>
      <div className="admin-fin-form">
        <label className="admin-field"><span>مصاريف دفعتيها (توصيل، تغليف…)</span><input type="number" min={0} inputMode="decimal" value={form.extraCost} placeholder="0" onChange={(event) => setForm({ ...form, extraCost: event.target.value })} /></label>
        <label className="admin-field wide"><span>ملاحظات</span><input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
      </div>
      <dl className="admin-totals direct-preview">
        <div><dt>البيع</dt><dd>{money(preview.sales)}</dd></div>
        <div><dt>تكلفة المصنع</dt><dd>− {money(preview.cost)}</dd></div>
        {Number(form.extraCost) > 0 && <div><dt>المصاريف</dt><dd>− {money(Number(form.extraCost))}</dd></div>}
        <div className="grand"><dt>مكسبك</dt><dd className={previewProfit < 0 ? "admin-negative" : "admin-positive"}>{money(previewProfit)}</dd></div>
      </dl>
      <div className="admin-fin-form-actions">
        <button type="button" className="admin-primary" disabled={busy} onClick={() => void submit()}>{editingId ? <><Save size={15} /> حفظ التعديل</> : <><Plus size={15} /> تسجيل البيعة</>}</button>
        {editingId && <button type="button" className="admin-chip" onClick={() => { setEditingId(null); setForm(emptyDirectForm()); setError(""); }}><X size={14} /> إلغاء التعديل</button>}
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-filters">
        <span className="admin-muted">{shown.length} بيعة في الفترة · {totals.pieces} قطعة · المبيعات <strong>{money(totals.sales)}</strong> · المكسب <strong className={totals.profit < 0 ? "admin-negative" : "admin-positive"}>{money(totals.profit)}</strong></span>
      </div>
      {shown.length === 0 ? <p className="admin-muted empty">مفيش بيع مباشر في الفترة دي.</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>التاريخ</th><th>لمين</th><th>بعتي إيه</th><th>القطع</th><th>البيع</th><th>تكلفة المصنع</th><th>مصاريف</th><th>المكسب</th><th>إجراء</th></tr></thead>
            <tbody>
              {shown.map((sale) => {
                const value = directSaleMoney(sale);
                return (
                  <tr key={sale.id}>
                    <td dir="ltr">{sale.date}</td>
                    <td>{sale.buyer || "—"}</td>
                    <td className="wrap">
                      {sale.lines.map((line, index) => <span key={index} className="direct-item">{line.name}{line.quantity > 1 ? ` × ${line.quantity}` : ""} — {money(line.unitPrice * line.quantity)}</span>)}
                      {sale.notes && <small className="admin-muted">{sale.notes}</small>}
                    </td>
                    <td>{value.pieces}</td>
                    <td>{money(value.sales)}</td>
                    <td>{money(value.productsCost)}{value.missingCostLines > 0 && <span className="admin-flag warn">ناقص سعر مصنع</span>}</td>
                    <td>{value.extraCost ? money(value.extraCost) : "—"}</td>
                    <td><strong className={value.profit < 0 ? "admin-negative" : "admin-positive"}>{money(value.profit)}</strong></td>
                    <td className="actions">
                      <button type="button" disabled={busy} onClick={() => edit(sale)}><Pencil size={14} /> تعديل</button>
                      <button type="button" disabled={busy} className="danger" onClick={() => void remove(sale)} aria-label="حذف"><Trash2 size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted small">المكسب = البيع − سعر المصنع − المصاريف اللي دفعتيها. البيع المباشر داخل في المبيعات وصافي المكسب في &quot;ملخص المكسب&quot;، لكن مصروفات الإعلانات والشحن بتتقسم على أوردرات الأونلاين بس. سعر المصنع بيتحفظ مع البيعة، فلو اتغير بعدين مكسبها مش بيتغير.</p>
    </section>
  );
}

// ── Pieces the owner took for herself ─────────────────────────────────────

type TakeLineForm = { key: number; productId: string; name: string; quantity: string; cost: string };
type TakeForm = { date: string; notes: string; lines: TakeLineForm[] };
const newTakeLine = (): TakeLineForm => ({ key: directLineKey++, productId: "", name: "", quantity: "1", cost: "" });
const emptyTakeForm = (): TakeForm => ({ date: today(), notes: "", lines: [newTakeLine()] });

function PersonalTakes({ takes, products, range, onChanged }: { takes: DirectSale[]; products: ProductRow[]; range: { from: string; to: string }; onChanged: () => Promise<void> }) {
  const api = useFinanceApi();
  const [form, setForm] = useState<TakeForm>(emptyTakeForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = takes.filter((take) => (!range.from || take.date >= range.from) && (!range.to || take.date <= range.to));
  const totals = shown.reduce((sum, take) => {
    const value = directSaleMoney(take);
    return { cost: sum.cost + value.productsCost, pieces: sum.pieces + value.pieces };
  }, { cost: 0, pieces: 0 });
  const byId = new Map(products.map((product) => [product.productId, product]));
  const setLine = (key: number, change: Partial<TakeLineForm>) => setForm((current) => ({ ...current, lines: current.lines.map((line) => (line.key === key ? { ...line, ...change } : line)) }));
  const previewCost = form.lines.reduce((sum, line) => {
    const cost = numberOrNull(line.cost);
    return sum + (cost !== null && Number.isFinite(cost) ? cost * (Number(line.quantity) || 0) : 0);
  }, 0);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = JSON.stringify({
        kind: "personal",
        date: form.date,
        notes: form.notes,
        lines: form.lines.map((line) => ({ productId: line.productId, name: line.name, quantity: Number(line.quantity), unitCost: numberOrNull(line.cost) })),
      });
      if (editingId) await api(`/api/admin/finance/direct/${editingId}`, { method: "PATCH", body });
      else await api("/api/admin/finance/direct", { method: "POST", body });
      setForm(emptyTakeForm());
      setEditingId(null);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  function edit(take: DirectSale) {
    setEditingId(take.id);
    setError("");
    setForm({
      date: take.date,
      notes: take.notes,
      lines: take.lines.map((line) => ({ key: directLineKey++, productId: line.productId, name: line.productId ? "" : line.name, quantity: String(line.quantity), cost: line.unitCost === null ? "" : String(line.unitCost) })),
    });
  }

  async function remove(take: DirectSale) {
    if (!window.confirm(`حذف "${take.lines.map((line) => line.name).join("، ")}" (${take.date})؟ القطع هترجع للمخزون.`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/finance/direct/${take.id}`, { method: "DELETE" });
      if (editingId === take.id) {
        setEditingId(null);
        setForm(emptyTakeForm());
      }
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحذف.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel" id="fin-personal">
      <div className="admin-panel-head">
        <h2>حاجات خدتها لنفسي</h2>
      </div>
      <p className="admin-muted small">القطع اللي خدتيها من البضاعة ليكي. بتتشال من المخزون، وتمنها بسعر المصنع بيتخصم من تمن البضاعة اللي اشتريتيها من المصنع، مش من صافي المكسب (ومش بيع، فمش داخلة في المبيعات).</p>
      <div className="admin-fin-form">
        <label className="admin-field"><span>التاريخ</span><input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
      </div>
      <div className="direct-lines">
        {form.lines.map((line, index) => (
          <div className="direct-line" key={line.key}>
            <label className="admin-field product">
              <span>قطعة {index + 1}</span>
              <select value={line.productId} onChange={(event) => {
                const product = byId.get(event.target.value);
                setLine(line.key, { productId: event.target.value, name: product ? "" : line.name, cost: product ? (product.cost === null ? "" : String(product.cost)) : line.cost });
              }}>
                <option value="">— حاجة مش من الموقع —</option>
                {categoryOrder.map((category) => (
                  <optgroup key={category} label={categoryInfo[category].label}>
                    {products.filter((product) => product.category === category).map((product) => <option key={product.productId} value={product.productId}>{product.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            {!line.productId && <label className="admin-field"><span>اسمها</span><input value={line.name} maxLength={120} onChange={(event) => setLine(line.key, { name: event.target.value })} /></label>}
            <label className="admin-field qty"><span>العدد</span><input type="number" min={1} inputMode="numeric" value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value })} /></label>
            <label className="admin-field price"><span>سعر المصنع (للقطعة)</span><input type="number" min={0} inputMode="decimal" value={line.cost} placeholder="مش معروف" onChange={(event) => setLine(line.key, { cost: event.target.value })} /></label>
            <button type="button" className="admin-icon-btn danger" disabled={form.lines.length === 1} onClick={() => setForm((current) => ({ ...current, lines: current.lines.filter((item) => item.key !== line.key) }))} aria-label={`شيلي قطعة ${index + 1}`}><Trash2 size={15} /></button>
          </div>
        ))}
        <button type="button" className="admin-chip" onClick={() => setForm((current) => ({ ...current, lines: [...current.lines, newTakeLine()] }))}><Plus size={14} /> قطعة كمان</button>
      </div>
      <div className="admin-fin-form">
        <label className="admin-field wide"><span>ملاحظات</span><input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
      </div>
      <dl className="admin-totals direct-preview">
        <div className="grand"><dt>هيتخصم من المكسب</dt><dd className="admin-negative">− {money(previewCost)}</dd></div>
      </dl>
      <div className="admin-fin-form-actions">
        <button type="button" className="admin-primary" disabled={busy} onClick={() => void submit()}>{editingId ? <><Save size={15} /> حفظ التعديل</> : <><Plus size={15} /> تسجيل</>}</button>
        {editingId && <button type="button" className="admin-chip" onClick={() => { setEditingId(null); setForm(emptyTakeForm()); setError(""); }}><X size={14} /> إلغاء التعديل</button>}
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-filters">
        <span className="admin-muted">{totals.pieces} قطعة في الفترة · بسعر المصنع <strong className="admin-negative">{money(totals.cost)}</strong></span>
      </div>
      {shown.length === 0 ? <p className="admin-muted empty">مفيش حاجات متسجلة في الفترة دي.</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>التاريخ</th><th>خدتي إيه</th><th>القطع</th><th>بسعر المصنع</th><th>إجراء</th></tr></thead>
            <tbody>
              {shown.map((take) => {
                const value = directSaleMoney(take);
                return (
                  <tr key={take.id}>
                    <td dir="ltr">{take.date}</td>
                    <td className="wrap">
                      {take.lines.map((line, index) => <span key={index} className="direct-item">{line.name}{line.quantity > 1 ? ` × ${line.quantity}` : ""}</span>)}
                      {take.notes && <small className="admin-muted">{take.notes}</small>}
                    </td>
                    <td>{value.pieces}</td>
                    <td>{money(value.productsCost)}{value.missingCostLines > 0 && <span className="admin-flag warn">ناقص سعر مصنع</span>}</td>
                    <td className="actions">
                      <button type="button" disabled={busy} onClick={() => edit(take)}><Pencil size={14} /> تعديل</button>
                      <button type="button" disabled={busy} className="danger" onClick={() => void remove(take)} aria-label="حذف"><Trash2 size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── Profit per order ──────────────────────────────────────────────────────

type OrderRow = FinanceReport["orders"][number];
/** "مكسب كل أوردر" filters: what each one keeps. */
const PROFIT_FLAGS: { id: string; label: string; test: (row: OrderRow) => boolean }[] = [
  { id: "missing", label: "ناقص سعر مصنع", test: (row) => row.costState === "missing" },
  { id: "estimated", label: "تكلفة تقديرية", test: (row) => row.costState === "estimated" },
  { id: "no-expenses", label: "من غير نصيب مصروفات", test: (row) => row.status !== "returned" && row.expenseShare === 0 },
  { id: "courier", label: "عليه خصومات شركة شحن", test: (row) => row.courierCharges > 0 },
  { id: "gain", label: "فيه مكسب من فرق الشحن", test: (row) => row.shippingGain > 0 },
];

function OrdersProfit({ report }: { report: FinanceReport }) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"" | OrderRow["source"]>("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<"" | "loss" | "profit">("");
  const [flag, setFlag] = useState("");
  const words = query.trim().toLowerCase();
  const test = PROFIT_FLAGS.find((item) => item.id === flag)?.test;
  const rows = report.orders.filter((row) =>
    (!words || row.orderId.toLowerCase().includes(words))
    && (!source || row.source === source)
    && (!status || row.status === status)
    && (!result || (result === "loss" ? row.netProfit < 0 : row.netProfit > 0))
    && (!test || test(row)));
  const filtered = Boolean(words || source || status || result || flag);
  const sum = (pick: (row: OrderRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const net = sum((row) => row.netProfit);
  // The totals row: a returned order is not a sale (its sales, cost, margin and expenses are "—"), only its net counts.
  const sold = (pick: (row: OrderRow) => number) => sum((row) => (row.status === "returned" ? 0 : pick(row)));
  const margin = sold((row) => row.margin);
  const returnedCount = rows.filter((row) => row.status === "returned").length;
  const clear = () => { setQuery(""); setSource(""); setStatus(""); setResult(""); setFlag(""); };
  return (
    <section className="admin-panel" id="fin-orders">
      <div className="admin-panel-head">
        <h2>الأوردرات المحسوبة ({filtered ? `${rows.length} من ${report.orders.length}` : report.orders.length})</h2>
      </div>
      {report.orders.length > 0 && (
        <div className="admin-filters">
          <input type="search" className="admin-search" placeholder="بحث برقم الأوردر" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="بحث برقم الأوردر" />
          <select className="admin-select" value={source} onChange={(event) => setSource(event.target.value as typeof source)} aria-label="المصدر">
            <option value="">كل المصادر</option>
            <option value="site">الموقع</option>
            <option value="telegram">تيليجرام</option>
          </select>
          <select className="admin-select" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="الحالة">
            <option value="">كل الحالات</option>
            <option value="confirmed">بيع مؤكد</option>
            <option value="delivered">تم الاستلام</option>
            <option value="returned">مرتجع</option>
          </select>
          <select className="admin-select" value={result} onChange={(event) => setResult(event.target.value as typeof result)} aria-label="مكسب أو خسارة">
            <option value="">مكسب وخسارة</option>
            <option value="profit">كسبانة بس</option>
            <option value="loss">خسرانة بس</option>
          </select>
          <select className="admin-select" value={flag} onChange={(event) => setFlag(event.target.value)} aria-label="حالات تانية">
            <option value="">من غير شرط تاني</option>
            {PROFIT_FLAGS.map((item) => <option key={item.id} value={item.id}>{item.label} ({report.orders.filter(item.test).length})</option>)}
          </select>
          {filtered && <button type="button" className="admin-chip" onClick={clear}><X size={14} /> شيلي الفلاتر</button>}
        </div>
      )}
      {report.orders.length === 0 ? <p className="admin-muted empty">مفيش أوردرات مؤكدة أو مرتجعة في الفترة دي.</p> : rows.length === 0 ? <p className="admin-muted empty">مفيش أوردرات بالفلاتر دي.</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>رقم الطلب</th><th>التاريخ</th><th>المصدر</th><th>الحالة</th><th>القطع</th><th>المبيعات</th><th>تكلفة المنتجات</th><th>هامش الربح</th><th>نصيبه من المصروفات</th><th>المكسب الصافي</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.orderId} className={row.status === "returned" ? "dim" : ""}>
                  <td dir="ltr" className="mono">{row.orderId}</td>
                  <td dir="ltr">{row.day}</td>
                  <td>{row.source === "site" ? "الموقع" : "تيليجرام"}</td>
                  <td><span className={`status ${row.status}`}>{row.status === "returned" ? "مرتجع · مش محسوب" : row.status === "delivered" ? "تم الاستلام" : "بيع مؤكد"}</span></td>
                  <td>{row.pieces}</td>
                  <td>{row.status === "returned" ? "—" : money(row.sales)}</td>
                  <td>
                    {row.status === "returned" ? "—" : money(row.productsCost)}
                    {row.costState === "estimated" && <span className="admin-flag warn">تقديرية</span>}
                    {row.costState === "missing" && <span className="admin-flag warn">ناقصة {row.missingLines} منتج</span>}
                  </td>
                  <td>{row.status === "returned" ? "—" : <span className={row.margin < 0 ? "admin-negative" : ""}>{money(row.margin)}</span>}</td>
                  <td>
                    {row.status === "returned" ? "—" : money(row.expenseShare)}
                    {row.status !== "returned" && row.expenseShare === 0 && (
                      <span className="admin-flag warn" title="نصيب الأوردر بيتحسب من المصروفات اللي متوزعة على يوم الأوردر">{row.pieces === 0 ? "كل قطعه رجعت" : `مفيش مصروفات متوزعة على يوم ${dayLabel(row.day, true)}`}</span>
                    )}
                  </td>
                  <td>{row.status === "returned" && !row.courierCharges && !row.shippingGain ? "—" : <strong className={row.netProfit < 0 ? "admin-negative" : ""}>{money(row.netProfit)}</strong>}{row.courierCharges > 0 && <small className="admin-muted"> (منها − {money(row.courierCharges)} شركة الشحن)</small>}{row.shippingGain > 0 && <small className="admin-positive"> (+ {money(row.shippingGain)} فرق الشحن)</small>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="admin-total-row">
                <th scope="row" colSpan={4}>الإجمالي{filtered ? " (الأوردرات اللي ظاهرة)" : ""} · {rows.length} أوردر{returnedCount > 0 && <small className="admin-muted"> (منهم {returnedCount} مرتجع مش محسوب في البيع)</small>}</th>
                <td>{sold((row) => row.pieces)}</td>
                <td>{money(sold((row) => row.sales))}</td>
                <td>{money(sold((row) => row.productsCost))}</td>
                <td><span className={margin < 0 ? "admin-negative" : ""}>{money(margin)}</span></td>
                <td>{money(sold((row) => row.expenseShare))}</td>
                <td><strong className={net < 0 ? "admin-negative" : ""}>{money(net)}</strong>{sum((row) => row.courierCharges) > 0 && <small className="admin-muted"> (منها − {money(sum((row) => row.courierCharges))} شركة الشحن)</small>}{sum((row) => row.shippingGain) > 0 && <small className="admin-positive"> (+ {money(sum((row) => row.shippingGain))} فرق الشحن)</small>}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="admin-muted small">التاريخ هو يوم الأوردر. الأوردر اللي موجود في الموقع وفي تيليجرام بيتحسب مرة واحدة من الموقع. &quot;تقديرية&quot; = اتأكد قبل تسجيل سعر المصنع، فمحسوب بالسعر الحالي. هامش الربح = المبيعات − تكلفة المنتجات. نصيب الأوردر من المصروفات = مصروفات شهره (من غير شراء البضاعة) ÷ القطع المتباعة في الشهر × قطع الأوردر. لو الأوردر في شهر مفيهوش مصروفات متسجلة (مثلًا المصروفات متسجلة بتاريخ الشهر اللي بعده)، نصيبه بيبقى صفر. المكسب الصافي = هامش الربح − نصيبه من المصروفات، وبيتحدث لوحده مع كل مصروف أو أوردر جديد في نفس الشهر.</p>
    </section>
  );
}

// ── Add / edit a product (shown on the site for sale) ─────────────────────

type ProductForm = { name: string; category: CatalogCategory; price: string; imageAlt: string; maxWeightKg: string; hidden: boolean; factory: string; cost: string };

function ProductDialog({ product, factories, onNewFactory, onClose, onSaved }: {
  product: ProductRow | null;
  factories: string[];
  onNewFactory: () => Promise<string | null>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const api = useFinanceApi();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const editing = product !== null;
  /** A product from the code: name, description, size and hidden only (price from the table, photo stays). */
  const builtIn = editing && !product.custom;
  const [form, setForm] = useState<ProductForm>(() => ({
    name: product?.name ?? "",
    category: product?.category ?? "abayas",
    price: product?.price != null ? String(product.price) : "",
    imageAlt: product?.imageAlt ?? "",
    maxWeightKg: product?.maxWeightKg != null ? String(product.maxWeightKg) : "",
    hidden: product?.hidden ?? false,
    factory: product?.factory ?? factories[0] ?? "",
    cost: product?.cost != null ? String(product.cost) : "",
  }));
  const [photo, setPhoto] = useState<{ base64: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const set = <K extends keyof ProductForm>(field: K, value: ProductForm[K]) => setForm((current) => ({ ...current, [field]: value }));
  const offerOnly = form.category === "winter-pajamas" || form.category === "wearable-blankets";
  const categoryPrice = categoryPrices[form.category];

  async function choosePhoto(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      const base64 = await photoToBase64(file);
      setPhoto({ base64, preview: `data:image/jpeg;base64,${base64}` });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نقرا الصورة.");
    }
  }

  async function restore() {
    if (!product || !window.confirm("ترجّعي الاسم والوصف والمقاس والإظهار زي ما كانوا في الأول؟")) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/products/${product.productId}`, { method: "PATCH", body: JSON.stringify({ restore: true }) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نرجّع المنتج.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!editing && !photo) {
      setError("ارفعي صورة المنتج.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body = {
        name: form.name,
        category: form.category,
        price: form.price.trim() === "" ? null : Number(form.price),
        imageAlt: form.imageAlt,
        maxWeightKg: hasWeightFit(form.category) && form.maxWeightKg.trim() ? Number(form.maxWeightKg) : null,
        hidden: form.hidden,
        ...(photo ? { image: photo.base64 } : {}),
        ...(!editing ? { factory: form.factory, cost: form.cost.trim() === "" ? null : Number(form.cost) } : {}),
      };
      if (editing) await api(`/api/admin/products/${product.productId}`, { method: "PATCH", body: JSON.stringify(body) });
      else await api("/api/admin/products", { method: "POST", body: JSON.stringify(body) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ المنتج.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog" dir="rtl" aria-labelledby="product-dialog-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="product-dialog-title" className="admin-dialog-plain-title">{editing ? `تعديل ${product.name}` : "إضافة منتج جديد للموقع"}</h2>
            <p className="admin-muted">{editing ? <span dir="ltr">{product.productId}</span> : "المنتج هيظهر على الموقع للبيع (إلا لو علّمتي إخفاء)، وبكود ثابت بيتربط بيه في الأوردرات والحسابات."}</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        <div className="admin-product-form">
          <label className={`admin-photo-pick${builtIn ? " fixed" : ""}`}>
            {photo || product?.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview of the chosen photo
              <img src={photo?.preview ?? product?.image} alt="" />
            ) : (
              <span><ImagePlus size={26} aria-hidden="true" /> ارفعي صورة المنتج</span>
            )}
            {!builtIn && <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void choosePhoto(event.target.files?.[0])} aria-label="صورة المنتج" />}
            {!builtIn && (photo || product?.image) && <small>دوسي لتغيير الصورة</small>}
          </label>

          <div className="admin-edit-grid">
            <label className="admin-field wide"><span>اسم المنتج</span><input value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="مثلاً: عباية قطيفة كحلي بتطريز ذهبي" /></label>
            <label className="admin-field"><span>القسم</span>
              <select value={form.category} disabled={editing} onChange={(event) => set("category", event.target.value as CatalogCategory)}>
                {categoryOrder.map((category) => <option key={category} value={category}>{categoryInfo[category].singular}</option>)}
              </select>
            </label>
            {!builtIn && (
              <label className="admin-field"><span>سعر البيع للقطعة (ج.م)</span>
                <input type="number" min={1} inputMode="numeric" value={form.price} onChange={(event) => set("price", event.target.value)} placeholder={offerOnly ? (categoryPrice ? `فاضي = ${categoryPrice}` : "فاضي = ضمن العرض بس") : (categoryPrice ? String(categoryPrice) : "")} />
              </label>
            )}
            {hasWeightFit(form.category) && (
              <label className="admin-field"><span>المقاس: One Size لحد كام كيلو</span>
                <input type="number" min={30} max={200} inputMode="numeric" value={form.maxWeightKg} onChange={(event) => set("maxWeightKg", event.target.value)} placeholder="فاضي = 85–90" />
              </label>
            )}
            <label className="admin-field wide"><span>الوصف (بيظهر للعميلة لما تفتح المنتج)</span><textarea rows={2} value={form.imageAlt} onChange={(event) => set("imageAlt", event.target.value)} placeholder="مثلاً: عباية كحلي طويلة بتطريز ذهبي على الصدر" /></label>
            {!editing && (
              <>
                <label className="admin-field"><span>المصنع</span>
                  <select value={form.factory} onChange={async (event) => {
                    if (event.target.value !== "__new") return set("factory", event.target.value);
                    const name = await onNewFactory();
                    if (name) set("factory", name);
                  }}>
                    {[...new Set([...factories, form.factory].filter(Boolean))].map((name) => <option key={name} value={name}>{name}</option>)}
                    <option value="__new">＋ مصنع جديد…</option>
                  </select>
                </label>
                <label className="admin-field"><span>سعر المصنع للقطعة (ج.م)</span><input type="number" min={0} inputMode="decimal" value={form.cost} onChange={(event) => set("cost", event.target.value)} placeholder="اختياري" /></label>
              </>
            )}
            <label className="admin-check wide"><input type="checkbox" checked={form.hidden} onChange={(event) => set("hidden", event.target.checked)} /> إخفاء من الموقع (يتحفظ بس مايظهرش للعميلات)</label>
          </div>
          {editing && <p className="admin-muted small">{builtIn ? "سعر البيع بيتعدل من القلم ✏️ في عمود سعر البيع، والمصنع وسعر المصنع من زرار \"تعديل السعر\". القسم والصورة ثابتين." : "المصنع وسعر المصنع بيتعدلوا من جدول المنتجات. القسم ثابت لأن كود المنتج مربوط بيه."}</p>}
          {builtIn && product.edited && <p className="admin-muted small">المنتج ده متعدّل من هنا. <button type="button" className="admin-restore" disabled={busy} onClick={() => void restore()}>رجّعي الأصلي</button></p>}
        </div>

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={busy} onClick={() => void save()}>{busy ? "جاري الحفظ…" : editing ? "حفظ التعديل" : "إضافة المنتج للموقع"}</button>
        </footer>
      </div>
    </dialog>
  );
}

// ── Pricing calculator ────────────────────────────────────────────────────

function PricingCalculator({ products, report }: { products: ProductRow[]; report: FinanceReport }) {
  const soldPieces = report.orders.filter((row) => row.status === "confirmed" || row.status === "delivered").reduce((sum, row) => sum + row.pieces, 0);
  const [expenses, setExpenses] = useState(String(report.totals.expenses || ""));
  const [pieces, setPieces] = useState(String(soldPieces || ""));
  const [percent, setPercent] = useState("30");
  const [onlyMine, setOnlyMine] = useState(false);
  const input = { expenses: Number(expenses) || 0, pieces: Math.max(0, Math.round(Number(pieces) || 0)), profitPercent: Number(percent) || 0 };
  const rows = pricingRows(products.filter((product) => !product.hidden || product.cost !== null), input).filter((row) => !onlyMine || row.currentProfitPercent < input.profitPercent);
  const missing = products.filter((product) => !product.hidden && product.cost === null).length;
  const share = input.pieces > 0 ? input.expenses / input.pieces : 0;

  return (
    <section className="admin-panel" id="fin-calculator">
      <div className="admin-panel-head">
        <h2><Calculator size={18} aria-hidden="true" /> حاسبة التسعير والهامش</h2>
      </div>
      <div className="admin-calc-inputs">
        <label className="admin-field"><span>المصروفات اللي هتتوزع (ج.م)</span><input type="number" min={0} value={expenses} onChange={(event) => setExpenses(event.target.value)} /></label>
        <label className="admin-field"><span>على كام قطعة؟</span><input type="number" min={0} value={pieces} onChange={(event) => setPieces(event.target.value)} /></label>
        <label className="admin-field"><span>هامش الربح اللي عايزاه (%)</span><input type="number" min={0} value={percent} onChange={(event) => setPercent(event.target.value)} /></label>
        <div className="admin-calc-share">
          <span>كل قطعة بتشيل من المصروفات</span>
          <strong>{money(share)}</strong>
        </div>
      </div>
      <p className="admin-muted small">
        المصروفات والقطع متعبّية تلقائيًا من الفترة المختارة فوق ({money(report.totals.expenses)} مصروفات مخصومة، {soldPieces} قطعة اتباعت في أوردرات مؤكدة) — غيّريهم براحتك، مثلاً حطي مصروفات الشهر وعدد القطع اللي متوقعة تبيعيها.
        الهامش محسوب على التكلفة الكاملة للقطعة (سعر المصنع + نصيبها من المصروفات)، والسعر المقترح مقرّب لأقرب ٥ ج.م لفوق.
      </p>
      <label className="admin-check"><input type="checkbox" checked={onlyMine} onChange={(event) => setOnlyMine(event.target.checked)} /> اعرضي بس المنتجات اللي هامشها الحالي أقل من {input.profitPercent}%</label>
      {rows.length === 0 ? <p className="admin-muted empty">{missing > 0 ? 'سجّلي سعر المصنع للمنتجات من صفحة "المنتجات والأسعار" علشان الحاسبة تشتغل.' : "مفيش منتجات بالاختيار ده."}</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>المنتج</th><th>سعر المصنع</th><th>نصيبها من المصروفات</th><th>التكلفة الكاملة</th><th>السعر الحالي</th><th>المكسب الحالي في القطعة</th><th>السعر المقترح ({input.profitPercent}%)</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.productId}>
                  <td>{row.name}</td>
                  <td>{money(row.cost)}</td>
                  <td>{money(row.expenseShare)}</td>
                  <td><strong>{money(row.fullCost)}</strong></td>
                  <td>{money(row.currentPrice)}{row.inOfferOnly && <small className="admin-muted"> (في العرض)</small>}</td>
                  <td><span className={row.currentProfit < 0 ? "admin-negative" : row.currentProfitPercent < input.profitPercent ? "admin-warn" : "admin-positive"}>{money(row.currentProfit)} · {row.currentProfitPercent}%</span></td>
                  <td><strong className="admin-suggested">{money(row.suggestedPrice)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing > 0 && rows.length > 0 && <p className="admin-muted small">{missing} منتج مالوش سعر مصنع لسه ومش ظاهر في الحاسبة.</p>}
      <p className="admin-muted small">قطع العرض بتتحسب بسعر القطعة جوه العرض ({money(offerPiecePrice())} = سعر العرض ÷ عدد قطعه). الحاسبة للتخطيط بس ومش بتغيّر أسعار الموقع.</p>
    </section>
  );
}
