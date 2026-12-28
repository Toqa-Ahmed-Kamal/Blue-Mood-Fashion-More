"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, BadgeCheck, Check, CheckCircle2, ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown, Copy, FileText, Package, PackageX, PhoneCall, PackageCheck, Pencil, RefreshCw, RotateCcw, Send, Truck, Undo2, X, XCircle } from "lucide-react";

import { OrderEditDialog } from "@/components/admin/order-edit-dialog";
import { OrderEditHistory } from "@/components/order-edit-history";
import { InvoiceDialog } from "@/components/order-invoice";
import { RefusalDialog, RefusalNote } from "@/components/admin/order-refusal";
import { ReturnsBox, ReturnsDialog } from "@/components/admin/order-returns";
import { ShipmentBox, ShipmentDialog, TripsDialog, type OrderWindowProps } from "@/components/admin/order-shipment";
import { WhatsAppLink, WhatsAppMenu } from "@/components/admin/whatsapp-link";
import { MARGIN_PRESETS, NET_PROFIT_PRESETS, ORDER_FACTS, ORDER_SHORTCUTS, STATUS_CHOICES, areaOptions, countValues, courierCollection, courierText, governorateOptions, matchesChoice, matchesHours, matchesMargin, matchesNetProfit, matchesPlace, matchesReason, matchesSearch, matchesTime, matchesCompany, offerKindOf, withEdit, type FactChoice, type MarginRange, type OrderFact, type ReasonFilter, type UnifiedOrder } from "@/lib/all-orders";
import { isCancelReason, type CancelReason, type CourierStep, type OrderStatus } from "@/lib/analytics-report";
import { CancelReasonsDialog } from "@/components/admin/cancel-reasons-dialog";
import { useCancelReasons } from "@/components/admin/use-cancel-reasons";
import { confirmationMessage, orderMessage, unavailableMessage, weightMessage, whatsappChatUrl } from "@/lib/customer-whatsapp";
import { formatPercent, profitMarginPercent } from "@/lib/profit-margin";
import { formatEGP } from "@/lib/format";
import { bmInvoice } from "@/lib/order-invoice-data";
import { refusalReasonLabel } from "@/lib/order-refusal";
import { netReturned, returnedAmount, swapValue } from "@/lib/order-returns";
import { chargesTotal, knownCompanies } from "@/lib/shipment";
import { productImage } from "@/lib/quantity-summary";
import { findProduct, offerPieceCount, hasWeightFit } from "@/lib/site-data";

const STATUS_LABELS: Record<OrderStatus, string> = { submitted: "مستني تأكيد", confirmed: "بيع مؤكد", delivered: "تم الاستلام", cancelled: "اتلغى", returned: "مرتجع" };
const PAGE_SIZE = 30;
const FOLD_KEY = "bm-admin-orders-folded";
const cairoTime = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" }) : "—");

/** Hours of the day for the time-of-day filter: 0 → "12 بالليل", 13 → "1 الضهر"… */
const HOURS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 5 ? "بالليل" : hour < 12 ? "الصبح" : hour < 16 ? "الضهر" : hour < 19 ? "العصر" : "بالليل"}`,
}));
const OFFER_KINDS = [
  { id: "", label: "كل العروض" },
  { id: "winter", label: "عرض الشتاء" },
  { id: "christmas", label: "عرض الكريسماس" },
  { id: "none", label: "من غير عرض (قطع منفردة)" },
] as const;

/** `showMoney`: the profit filters (the API leaves out each order's profit for users without "الفلوس"). */
export function AllOrdersTab({ showMoney = true }: { showMoney?: boolean }) {
  const router = useRouter();
  const [orders, setOrders] = useState<UnifiedOrder[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Status: any of the ticked ones. Steps: each "has" / "has not" / either. All filters work together.
  const [statuses, setStatuses] = useState<OrderStatus[]>([]);
  // Status pressed twice: every order but that status.
  const [notStatuses, setNotStatuses] = useState<OrderStatus[]>([]);
  const [facts, setFacts] = useState<FactChoice>({});
  const [reason, setReason] = useState<ReasonFilter>("");
  const cancelReasons = useCancelReasons();
  const [source, setSource] = useState<"" | "site" | "telegram">("");
  const [query, setQuery] = useState("");
  // From / to: a calendar with the time (Cairo). Hours: a time of day on any day (e.g. 8 to 11 at night).
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [hourFrom, setHourFrom] = useState("");
  const [hourTo, setHourTo] = useState("");
  const [trafficSource, setTrafficSource] = useState("");
  const [campaign, setCampaign] = useState("");
  const [offerKind, setOfferKind] = useState("");
  // Place filter: governorate key, then an area ("" = any).
  const [governorate, setGovernorate] = useState("");
  const [area, setArea] = useState("");
  // هامش الربح filter: a preset, or "custom" with the owner's own numbers.
  const [marginPreset, setMarginPreset] = useState("");
  const [marginMin, setMarginMin] = useState("");
  const [marginMax, setMarginMax] = useState("");
  // صافي المكسب filter: the same, on the net profit.
  const [netPreset, setNetPreset] = useState("");
  const [netMin, setNetMin] = useState("");
  const [netMax, setNetMax] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  // Shipping company: its name, "none" (no company yet) or "" (any).
  const [courierCompany, setCourierCompany] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const resetPage = () => setLimit(PAGE_SIZE);
  // Small cards: one button folds every card to the customer, phone, pieces and total (remembered); each card's
  // own arrow folds or opens that card alone.
  const [foldAll, setFoldAll] = useState(false);
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let saved = false;
    try {
      saved = window.localStorage.getItem(FOLD_KEY) === "folded";
    } catch {
      saved = false;
    }
    // Reading the saved choice after mount keeps server and browser markup identical.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setFoldAll(true);
  }, []);
  function toggleFoldAll() {
    const next = !foldAll;
    setFoldAll(next);
    setFlipped(new Set());
    try {
      window.localStorage.setItem(FOLD_KEY, next ? "folded" : "open");
    } catch {
      // Not remembered; still folds.
    }
  }
  function toggleFold(orderId: string) {
    setFlipped((current) => {
      const next = new Set(current);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/all-orders", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نجيب الأوردرات.");
        return;
      }
      setError("");
      setOrders(result.orders);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // Loading the orders when the section opens is the intended side effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const marginRange = useMemo<MarginRange>(() => {
    if (marginPreset !== "custom") return MARGIN_PRESETS.find((preset) => preset.id === marginPreset)?.range ?? { min: null, max: null };
    const number = (text: string) => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));
    return { min: number(marginMin), max: number(marginMax) };
  }, [marginPreset, marginMin, marginMax]);
  const netRange = useMemo<MarginRange>(() => {
    if (netPreset !== "custom") return NET_PROFIT_PRESETS.find((preset) => preset.id === netPreset)?.range ?? { min: null, max: null };
    const number = (text: string) => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));
    return { min: number(netMin), max: number(netMax) };
  }, [netPreset, netMin, netMax]);
  // Lists to choose from: counted over the orders shown by source and archive, before the other filters.
  const base = useMemo(() => (orders ?? []).filter((order) => (!source || order.source === source) && (showArchived || !order.archived)), [orders, source, showArchived]);
  const governorates = useMemo(() => governorateOptions(base), [base]);
  // Areas work alone too: without a governorate every area is listed (with its governorate).
  const areas = useMemo(() => areaOptions(base, governorate), [base, governorate]);
  const areaMissing = base.filter((order) => matchesPlace(order, governorate, "none")).length;
  const trafficSources = useMemo(() => countValues(base.map((order) => order.trafficSource)), [base]);
  const campaigns = useMemo(() => countValues(base.map((order) => order.campaign)), [base]);
  const companies = useMemo(() => countValues(base.map((order) => order.shipment?.company ?? "")), [base]);
  const noCompany = base.filter((order) => !order.shipment?.company).length;
  // Every filter except status and steps (those show their own counts on the chips).
  const scoped = useMemo(() => base.filter((order) =>
    matchesCompany(order, courierCompany)
    && matchesPlace(order, governorate, area)
    && matchesTime(order, dateFrom, dateTo)
    && matchesHours(order, hourFrom, hourTo)
    && (!trafficSource || order.trafficSource === trafficSource)
    && (!campaign || order.campaign === campaign)
    && (!offerKind || offerKindOf(order) === offerKind)
    && matchesSearch(order, query)
    && matchesMargin(order, marginRange)
    && matchesNetProfit(order, netRange)), [base, courierCompany, governorate, area, dateFrom, dateTo, hourFrom, hourTo, trafficSource, campaign, offerKind, query, marginRange, netRange]);
  const netActive = netRange.min !== null || netRange.max !== null;
  const marginActive = marginRange.min !== null || marginRange.max !== null || netActive;
  const cancelledOnly = statuses.length > 0 && statuses.every((status) => status === "cancelled");
  const rows = scoped.filter((order) => matchesChoice(order, statuses, facts) && !notStatuses.includes(order.status) && (!cancelledOnly || matchesReason(order, reason)));
  const shown = rows.slice(0, limit);
  const actions = useOrderActions({ orders, setOrders, reload: () => void load(), setError, showMoney });
  const statusCount = (status: OrderStatus) => scoped.filter((order) => (notStatuses.includes(status) ? order.status !== status : order.status === status) && matchesChoice(order, [], facts)).length;
  const factCount = (fact: OrderFact, wanted: boolean) => scoped.filter((order) => matchesChoice(order, statuses, { ...facts, [fact]: wanted }) && !notStatuses.includes(order.status)).length;
  const activeCount = statuses.length + notStatuses.length + Object.values(facts).filter((value) => value !== undefined).length
    + [query.trim(), dateFrom || dateTo, hourFrom || hourTo, trafficSource, campaign, offerKind, courierCompany, governorate, area, source, marginPreset, netPreset, cancelledOnly ? reason : ""].filter(Boolean).length;

  /** Either → this status → every status but it → either (like the shipping and payment chips). */
  function toggleStatus(status: OrderStatus) {
    if (statuses.includes(status)) {
      setStatuses((current) => current.filter((item) => item !== status));
      setNotStatuses((current) => [...current, status]);
    } else if (notStatuses.includes(status)) {
      setNotStatuses((current) => current.filter((item) => item !== status));
    } else {
      setStatuses((current) => [...current, status]);
    }
    resetPage();
  }
  /** Either → has → has not → either. */
  function cycleFact(fact: OrderFact) {
    setFacts((current) => {
      const next = { ...current };
      if (current[fact] === undefined) next[fact] = true;
      else if (current[fact] === true) next[fact] = false;
      else delete next[fact];
      return next;
    });
    resetPage();
  }
  function applyShortcut(id: string) {
    const shortcut = ORDER_SHORTCUTS.find((item) => item.id === id);
    if (!shortcut) return;
    setStatuses(shortcut.statuses);
    setNotStatuses([]);
    setFacts(shortcut.facts);
    resetPage();
  }
  function clearAll() {
    setStatuses([]); setNotStatuses([]); setFacts({}); setReason(""); setSource(""); setQuery("");
    setDateFrom(""); setDateTo(""); setHourFrom(""); setHourTo(""); setTrafficSource(""); setCampaign(""); setOfferKind(""); setCourierCompany("");
    setGovernorate(""); setArea(""); setMarginPreset(""); setMarginMin(""); setMarginMax(""); setNetPreset(""); setNetMin(""); setNetMax("");
    resetPage();
  }

  return (
    <section className="admin-panel">
      <div className="admin-panel-head">
        <h2>كل الأوردرات {orders && `(${base.length})`}</h2>
        <div className="orders-head-actions">
          <button type="button" className="admin-chip orders-fold-all" onClick={toggleFoldAll} aria-pressed={foldAll}>
            {foldAll ? <><ChevronsUpDown size={15} aria-hidden="true" /> كبّري كل الأوردرات</> : <><ChevronsDownUp size={15} aria-hidden="true" /> صغّري كل الأوردرات</>}
          </button>
          <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} className={loading ? "spin" : undefined} /></button>
        </div>
      </div>

      <div className="orders-filterbar">
        <input type="search" className="admin-search orders-search" placeholder="بحث: رقم الطلب، الاسم، الموبايل، العنوان، المنتج" value={query} onChange={(event) => { setQuery(event.target.value); resetPage(); }} aria-label="بحث" />

        <div className="orders-filter-row">
          <span className="orders-filter-title">الحالة <small>دوسة: الحالة دي · دوستين: كل الحالات إلا هي · تالت دوسة: تتشال</small></span>
          <div className="orders-chips" role="group" aria-label="الحالة">
            {STATUS_CHOICES.map((item) => {
              const on = statuses.includes(item.id);
              const not = notStatuses.includes(item.id);
              return (
                <button key={item.id} type="button" className={`orders-chip status-${item.id}${on ? " on" : not ? " off" : ""}`} aria-pressed={on || not} onClick={() => toggleStatus(item.id)}>
                  {on && <Check size={14} aria-hidden="true" />}
                  {not && <X size={14} aria-hidden="true" />}
                  <span className="orders-chip-label">{not ? `مش ${item.label}` : item.label}</span>
                  <span className="orders-chip-count">{statusCount(item.id)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="orders-filter-row">
          <span className="orders-filter-title">الشحن والدفع <small>دوسة: حصل · دوستين: لسه ما حصلش · تالت دوسة: تتشال</small></span>
          <div className="orders-chips" role="group" aria-label="الشحن والدفع">
            {ORDER_FACTS.map((item) => {
              const state = facts[item.id];
              return (
                <button key={item.id} type="button" className={`orders-chip fact${state === true ? " on" : state === false ? " off" : ""}`} aria-pressed={state !== undefined} onClick={() => cycleFact(item.id)}>
                  {state === true && <Check size={14} aria-hidden="true" />}
                  {state === false && <X size={14} aria-hidden="true" />}
                  <span className="orders-chip-label">{state === false ? item.no : item.yes}</span>
                  <span className="orders-chip-count">{factCount(item.id, state !== false)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="orders-filter-row">
          <span className="orders-filter-title">الوقت <small>من يوم وساعة لحد يوم وساعة، أو ساعات معينة في أي يوم</small></span>
          <div className="orders-time">
            <div className="orders-time-group">
              <label><span>من (يوم وساعة)</span><input type="datetime-local" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); resetPage(); }} aria-label="من يوم وساعة" /></label>
              <label><span>لحد (يوم وساعة)</span><input type="datetime-local" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); resetPage(); }} aria-label="لحد يوم وساعة" /></label>
            </div>
            <div className="orders-time-group">
              <label><span>وقت اليوم من الساعة</span>
                <select value={hourFrom} onChange={(event) => { setHourFrom(event.target.value); resetPage(); }} aria-label="من الساعة">
                  <option value="">أي ساعة</option>
                  {HOURS.map((hour) => <option key={hour.value} value={hour.value}>{hour.label}</option>)}
                </select>
              </label>
              <label><span>لحد الساعة</span>
                <select value={hourTo} onChange={(event) => { setHourTo(event.target.value); resetPage(); }} aria-label="لحد الساعة">
                  <option value="">أي ساعة</option>
                  {HOURS.map((hour) => <option key={hour.value} value={hour.value}>{hour.label} (لآخرها)</option>)}
                </select>
              </label>
            </div>
          </div>
        </div>

        <div className="orders-filter-grid">
          <label className="orders-field"><span>اختصارات جاهزة</span>
            <select value="" onChange={(event) => applyShortcut(event.target.value)} aria-label="اختصارات جاهزة">
              <option value="">اختاري…</option>
              {ORDER_SHORTCUTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="orders-field"><span>المحافظة</span>
            <select value={governorate} onChange={(event) => { setGovernorate(event.target.value); setArea(""); resetPage(); }} aria-label="المحافظة">
              <option value="">كل المحافظات</option>
              {governorates.map((item) => <option key={item.key} value={item.key}>{item.label} ({item.count})</option>)}
            </select>
          </label>
          <label className="orders-field"><span>المنطقة</span>
            <select value={area} onChange={(event) => { setArea(event.target.value); resetPage(); }} aria-label="المنطقة">
              <option value="">كل المناطق</option>
              {areas.map((item) => <option key={item.key} value={item.key}>{item.label} ({item.count})</option>)}
              {areaMissing > 0 && <option value="none">من غير منطقة ({areaMissing})</option>}
            </select>
          </label>
          <label className="orders-field"><span>العرض</span>
            <select value={offerKind} onChange={(event) => { setOfferKind(event.target.value); resetPage(); }} aria-label="العرض">
              {OFFER_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="orders-field"><span>شركة الشحن</span>
            <select value={courierCompany} onChange={(event) => { setCourierCompany(event.target.value); resetPage(); }} aria-label="شركة الشحن">
              <option value="">كل الشركات</option>
              {companies.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}
              {noCompany > 0 && <option value="none">من غير شركة ({noCompany})</option>}
            </select>
          </label>
          <label className="orders-field"><span>مصدر الزيارة</span>
            <select value={trafficSource} onChange={(event) => { setTrafficSource(event.target.value); resetPage(); }} aria-label="مصدر الزيارة">
              <option value="">كل المصادر</option>
              {trafficSources.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}
            </select>
          </label>
          <label className="orders-field"><span>الحملة</span>
            <select value={campaign} onChange={(event) => { setCampaign(event.target.value); resetPage(); }} aria-label="الحملة">
              <option value="">كل الحملات</option>
              {campaigns.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}
            </select>
          </label>
          <label className="orders-field"><span>جاي منين</span>
            <select value={source} onChange={(event) => { setSource(event.target.value as typeof source); resetPage(); }} aria-label="المصدر">
              <option value="">الموقع وتيليجرام</option>
              <option value="site">أوردرات الموقع بس</option>
              <option value="telegram">تيليجرام القديمة بس</option>
            </select>
          </label>
          {cancelledOnly && (
            <label className="orders-field"><span>سبب الإلغاء</span>
              <select value={reason} onChange={(event) => { setReason(event.target.value as ReasonFilter); resetPage(); }} aria-label="سبب الإلغاء">
                <option value="">كل الأسباب</option>
                {cancelReasons.all.map((item) => ({ item, count: scoped.filter((order) => order.status === "cancelled" && matchesReason(order, item.id)).length }))
                  .filter(({ item, count }) => !item.removed || count > 0 || reason === item.id)
                  .map(({ item, count }) => <option key={item.id} value={item.id}>{item.label}{item.removed ? " (اتمسح)" : ""} ({count})</option>)}
                <option value="none">من غير سبب ({scoped.filter((order) => order.status === "cancelled" && matchesReason(order, "none")).length})</option>
              </select>
              <button type="button" className="orders-link-btn" onClick={actions.openReasons}><Pencil size={13} /> ضيفي أو عدّلي الأسباب</button>
            </label>
          )}
          {showMoney && (
            <label className="orders-field"><span>هامش الربح</span>
              <select value={marginPreset} onChange={(event) => { setMarginPreset(event.target.value); resetPage(); }} aria-label="هامش الربح">
                {MARGIN_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </label>
          )}
          {showMoney && marginPreset === "custom" && (
            <div className="orders-field orders-pair">
              <label><span>هامش من</span><input type="number" inputMode="numeric" value={marginMin} onChange={(event) => { setMarginMin(event.target.value); resetPage(); }} placeholder="أي رقم" /></label>
              <label><span>لأقل من</span><input type="number" inputMode="numeric" value={marginMax} onChange={(event) => { setMarginMax(event.target.value); resetPage(); }} placeholder="أي رقم" /></label>
            </div>
          )}
          {showMoney && (
            <label className="orders-field"><span>صافي المكسب</span>
              <select value={netPreset} onChange={(event) => { setNetPreset(event.target.value); resetPage(); }} aria-label="صافي المكسب">
                {NET_PROFIT_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </label>
          )}
          {showMoney && netPreset === "custom" && (
            <div className="orders-field orders-pair">
              <label><span>صافي من</span><input type="number" inputMode="numeric" value={netMin} onChange={(event) => { setNetMin(event.target.value); resetPage(); }} placeholder="أي رقم" /></label>
              <label><span>لأقل من</span><input type="number" inputMode="numeric" value={netMax} onChange={(event) => { setNetMax(event.target.value); resetPage(); }} placeholder="أي رقم" /></label>
            </div>
          )}
        </div>

        <div className="orders-filter-foot">
          <strong role="status">{orders ? `${rows.length} أوردر` : "…"}</strong>
          {activeCount > 0 && <span className="admin-muted">{activeCount} فلتر شغال</span>}
          <label className="admin-check"><input type="checkbox" checked={showArchived} onChange={(event) => { setShowArchived(event.target.checked); resetPage(); }} /> اعرضي المؤرشف</label>
          {activeCount > 0 && <button type="button" className="admin-chip" onClick={clearAll}><X size={14} /> امسحي كل الفلاتر</button>}
        </div>
      </div>
      {orders && marginActive && (
        <p className="admin-muted small" role="status">
          {rows.length} أوردر · إجمالي هامش الربح {formatEGP(rows.reduce((sum, order) => sum + (order.money?.margin ?? 0), 0))} · إجمالي صافي المكسب {formatEGP(Math.round(rows.reduce((sum, order) => sum + (order.money?.netProfit ?? 0), 0)))} · الأوردرات الملغية والمرتجعة مش بتظهر مع الفلتر ده (مالهاش مكسب).
        </p>
      )}

      {error && <p className="admin-error" role="alert">{error}</p>}
      {!orders && !error && <p className="admin-muted">جاري التحميل…</p>}
      {orders && rows.length === 0 && <p className="admin-muted empty">مفيش أوردرات بالاختيار ده.</p>}

      <div className="admin-orders">
        {shown.map((order) => actions.card(order, { folded: foldAll !== flipped.has(order.orderId), onToggle: () => toggleFold(order.orderId) }))}
      </div>
      {rows.length > shown.length && (
        <button type="button" className="admin-more" onClick={() => setLimit((current) => current + PAGE_SIZE)}>اعرضي {Math.min(PAGE_SIZE, rows.length - shown.length)} أوردر كمان ({rows.length - shown.length} باقيين)</button>
      )}
      {actions.dialogs}
      <p className="admin-muted small">أوردرات الموقع والأوردرات القديمة من تيليجرام في مكان واحد، وكل أوردر مرة واحدة. أي تغيير هنا (الحالة أو الديبوزيت أو تعديل المنتجات) بيتحفظ في نفس الأوردر وبيظهر في باقي الأقسام والحسابات.</p>
    </section>
  );
}

type OrdersUpdate = (update: (current: UnifiedOrder[] | null) => UnifiedOrder[] | null) => void;

/**
 * Everything an order card can do (status, deposit, steps, cancel reason, edit, returns, shipping) and the windows
 * it opens, for any list of orders: "كل الأوردرات" and the order window of "شركات الشحن" share it.
 */
function useOrderActions({ orders, setOrders, reload, setError, showMoney }: { orders: UnifiedOrder[] | null; setOrders: OrdersUpdate; reload: () => void; setError: (message: string) => void; showMoney: boolean }) {
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const router = useRouter();
  const [busyId, setBusyId] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  // Pieces refused at the door (she kept the rest): "قطع رجعت" opens with them.
  const [returnStart, setReturnStart] = useState<{ pieces: { modelId: string; quantity: number }[]; note: string } | undefined>(undefined);
  const [refusingId, setRefusingId] = useState<string | null>(null);
  const [tripsId, setTripsId] = useState<string | null>(null);
  const [shippingId, setShippingId] = useState<string | null>(null);
  const [costingId, setCostingId] = useState<string | null>(null);
  const costing = costingId ? orders?.find((order) => order.orderId === costingId) ?? null : null;
  const editing = editingId ? orders?.find((order) => order.orderId === editingId) ?? null : null;
  const returning = returningId ? orders?.find((order) => order.orderId === returningId) ?? null : null;
  const refusing = refusingId ? orders?.find((order) => order.orderId === refusingId) ?? null : null;
  const tripsOrder = tripsId ? orders?.find((order) => order.orderId === tripsId) ?? null : null;

  /** Sends a status or deposit change to the right API (site order or imported Telegram order), then updates the row. */
  async function change(order: UnifiedOrder, body: { status?: OrderStatus; awaitingReply?: boolean; deposit?: number | null; courier?: { step: CourierStep; done: boolean }; cancelReason?: CancelReason | null }) {
    setBusyId(order.orderId);
    setError("");
    try {
      const url = order.source === "site" ? `/api/admin/orders/${order.orderId}` : `/api/admin/old-orders/${order.orderId}`;
      const payload = order.source === "site" && body.status ? { status: body.status, confirmedValue: null } : body;
      const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ.");
        return;
      }
      const saved = result.order as { status?: OrderStatus; awaitingReplyAt?: string | null; deposit?: UnifiedOrder["deposit"]; courier?: UnifiedOrder["courier"]; cancelReason?: CancelReason | null };
      // A new status changes the order's profit and its month's expense share: fetch the numbers again.
      if (body.status) void reload();
      setOrders((current) => current?.map((item) => item.orderId === order.orderId
        ? {
          ...item,
          ...(saved.status ? { status: saved.status } : body.status ? { status: body.status } : {}),
          ...("deposit" in body ? { deposit: saved.deposit ?? null } : {}),
          ...("awaitingReply" in body ? { awaitingReplyAt: saved.awaitingReplyAt ?? null } : {}),
          ...("courier" in body ? { courier: saved.courier ?? null } : {}),
          ...("cancelReason" in body ? { cancelReason: saved.cancelReason ?? null } : {}),
        }
        : item) ?? null);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setBusyId("");
    }
  }

  function askDeposit(order: UnifiedOrder) {
    const answer = window.prompt(`مبلغ الديبوزيت لتأكيد حجز ${order.orderId} (ج.م) — سيبيها فاضية لإلغاء الديبوزيت:`, order.deposit ? String(order.deposit.amount) : "");
    if (answer === null) return;
    const digits = answer.replace(/[^\d.]/g, "");
    void change(order, { deposit: digits ? Number(digits) : null });
  }

  function removeDeposit(order: UnifiedOrder) {
    if (!order.deposit) return;
    if (!window.confirm(`تشيلي الديبوزيت (${formatEGP(order.deposit.amount)}) من ${order.orderId}؟`)) return;
    void change(order, { deposit: null });
  }

  const card = (order: UnifiedOrder, fold?: Fold) => <UnifiedOrderCard key={order.orderId} order={order} fold={fold} busy={busyId === order.orderId} showMoney={showMoney} onStatus={(status) => void change(order, { status })} onDeposit={() => askDeposit(order)} onRemoveDeposit={() => removeDeposit(order)} onEdit={() => setEditingId(order.orderId)} onReturns={() => { setReturnStart(undefined); setReturningId(order.orderId); }} onRefuse={() => setRefusingId(order.orderId)} onTrips={() => setTripsId(order.orderId)} onShipment={() => setShippingId(order.orderId)} onCourier={(step, done) => void change(order, { courier: { step, done } })} onAwaiting={(on) => void change(order, { awaitingReply: on })} onCancelReason={(cancelReason) => void change(order, { cancelReason })} onManageReasons={() => setReasonsOpen(true)} onCosts={() => setCostingId(order.orderId)} />;
  const dialogs = (
    <>
      {reasonsOpen && <CancelReasonsDialog onClose={() => setReasonsOpen(false)} />}
      {costing && <FactoryCostDialog order={costing} onClose={() => setCostingId(null)} onSaved={() => { setCostingId(null); reload(); }} />}
      {shippingId && orders?.some((order) => order.orderId === shippingId) && (
        <ShipmentDialog
          order={orders.find((order) => order.orderId === shippingId)!}
          companies={knownCompanies(orders)}
          showMoney={showMoney}
          onClose={() => setShippingId(null)}
          onSaved={(shipment) => {
            const id = shippingId;
            setShippingId(null);
            // Shown at once; the reload brings the order's new net profit.
            setOrders((current) => current?.map((item) => (item.orderId === id ? { ...item, shipment } : item)) ?? null);
            reload();
          }}
        />
      )}
      {tripsOrder && (
        <TripsDialog
          order={tripsOrder}
          showMoney={showMoney}
          onClose={() => setTripsId(null)}
          onSaved={(shipment) => {
            setTripsId(null);
            setOrders((current) => current?.map((item) => (item.orderId === tripsOrder.orderId ? { ...item, shipment } : item)) ?? null);
            reload();
          }}
        />
      )}
      {refusing && (
        <RefusalDialog
          order={refusing}
          onClose={() => setRefusingId(null)}
          onSaved={({ status, refusal }) => {
            setRefusingId(null);
            setOrders((current) => current?.map((item) => (item.orderId === refusing.orderId ? { ...item, status, refusal, cancelReason: null } : item)) ?? null);
            // Only some pieces came back: record them as piece returns now.
            if (refusal && !refusal.whole) {
              setReturnStart({ pieces: refusal.pieces, note: `رفضت الاستلام: ${refusalReasonLabel(refusal.reason)}` });
              setReturningId(refusing.orderId);
            }
            reload();
          }}
        />
      )}
      {returning && (
        <ReturnsDialog
          order={returning}
          start={returnStart}
          onClose={() => { setReturningId(null); setReturnStart(undefined); }}
          onSaved={(returns) => {
            setReturningId(null);
            setReturnStart(undefined);
            // Shown at once; the reload brings the order's new value and profit.
            setOrders((current) => current?.map((item) => (item.orderId === returning.orderId ? { ...item, value: Math.max(0, item.value + netReturned(item.returns) - netReturned(returns)), returns } : item)) ?? null);
            reload();
          }}
        />
      )}
      {editing && (
        <OrderEditDialog
          order={editing}
          onClose={() => setEditingId(null)}
          onSaved={(_saved, edit) => {
            setEditingId(null);
            // Shown at once; the reload then brings the stored copy (and keeps every total in step).
            setOrders((current) => current?.map((item) => (item.orderId === editing.orderId ? withEdit(item, edit) : item)) ?? null);
            reload();
          }}
        />
      )}
    </>
  );
  return { card, dialogs, openReasons: () => setReasonsOpen(true) };
}

/** "شركات الشحن": one order in a window in the middle of the screen, the same card as "كل الأوردرات" (every button). */
export function OrderWindow({ orderId, orders, showMoney, onClose, onOrdersChange, onReload }: OrderWindowProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const actions = useOrderActions({ orders, setOrders: onOrdersChange, reload: onReload, setError, showMoney });
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const order = orders.find((item) => item.orderId === orderId);
  return (
    <>
    {/* Only its own close: the edit / returns / shipping windows opened from it close on their own. */}
    <dialog ref={dialogRef} className="admin-dialog couriers-order-dialog order-window" dir="rtl" aria-label={`الأوردر ${orderId}`} onClose={(event) => { if (event.target === event.currentTarget) onClose(); }} onCancel={(event) => { if (event.target !== event.currentTarget) event.stopPropagation(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <h2><span className="mono" dir="ltr">{orderId}</span></h2>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>
        <div className="admin-dialog-body">
          {error && <p className="admin-error" role="alert">{error}</p>}
          {order ? <div className="admin-orders">{actions.card(order)}</div> : <p className="admin-muted">الأوردر ده مش موجود.</p>}
        </div>
      </div>
    </dialog>
    {actions.dialogs}
    </>
  );
}

/**
 * "ناقص سعر مصنع": the order's products with no factory price, each with a box for its price per piece. The price is
 * saved on the product (like in "المنتجات والأسعار"), so it counts for this order and every other order of it.
 */
function FactoryCostDialog({ order, onClose, onSaved }: { order: UnifiedOrder; onClose: () => void; onSaved: () => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const missing = order.money?.missingProducts ?? [];
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const nameOf = (id: string) => {
    const product = order.products.find((item) => item.modelId === id);
    return product?.name ?? findProduct(id)?.name ?? id;
  };

  async function save() {
    const filled = missing.filter((id) => (prices[id] ?? "").trim() !== "");
    if (filled.length === 0) return setError("اكتبي سعر المصنع لمنتج واحد على الأقل.");
    if (filled.some((id) => !(Number(prices[id]) >= 0) || !Number.isFinite(Number(prices[id])))) return setError("سعر المصنع لازم يبقى رقم صفر أو أكتر.");
    setSaving(true);
    setError("");
    try {
      for (const id of filled) {
        const response = await fetch(`/api/admin/finance/costs/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cost: Number(prices[id]) }) });
        if (response.status === 401) return router.replace("/admin/login");
        if (response.status === 403) return setError("حفظ سعر المصنع محتاج صلاحية \"المنتجات\".");
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.success) return setError(result?.error?.message ?? `مقدرناش نحفظ سعر ${nameOf(id)}.`);
      }
      onSaved();
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-cost-dialog" dir="rtl" aria-labelledby="order-cost-title" onClose={(event) => { if (event.target === event.currentTarget) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-cost-title">سعر المصنع</h2>
            <p className="admin-muted">السعر بيتحفظ على المنتج نفسه، فبيتحسب في الأوردر ده وفي كل أوردرات المنتج اللي ملهاش سعر مصنع.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>
        <div className="admin-dialog-body">
          {missing.length === 0 ? <p className="admin-muted">كل منتجات الأوردر ليها سعر مصنع.</p> : missing.map((id) => (
            <label key={id} className="admin-field order-cost-row">
              <span>{nameOf(id)} <small className="admin-muted" dir="ltr">{id}</small></span>
              <input type="number" min={0} inputMode="decimal" placeholder="سعر القطعة من المصنع (ج.م)" value={prices[id] ?? ""} aria-label={`سعر المصنع لـ ${nameOf(id)}`} onChange={(event) => { setError(""); setPrices((current) => ({ ...current, [id]: event.target.value })); }} />
            </label>
          ))}
        </div>
        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving || missing.length === 0} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ سعر المصنع"}</button>
        </footer>
      </div>
    </dialog>
  );
}

/** Copies text; falls back to a hidden textarea where the clipboard API is not allowed. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  }
}

function CourierCopyButton({ order }: { order: UnifiedOrder }) {
  const [state, setState] = useState<"" | "done" | "failed">("");
  const collection = courierCollection(order);
  async function copy() {
    setState((await copyText(courierText(order))) ? "done" : "failed");
    window.setTimeout(() => setState(""), 2500);
  }
  const note = collection.amount === null
    ? "الشحن لسه متحددش ومحافظتها مالهاش سعر شحن — التحصيل هيتنسخ فاضي، اكتبيه بإيدك."
    : collection.shippingGuessed ? `الشحن لسه متحددش؛ التحصيل محسوب بشحن ${order.governorate} (${formatEGP(collection.shippingFee ?? 0)}).` : "";
  return (
    <button type="button" className={`courier-copy${state === "done" ? " good" : ""}`} onClick={() => void copy()} disabled={!order.hasCustomer} title={note || "ينسخ الاسم والتليفون والعنوان والتحصيل والمحتوى ومتاح المعاينة"}>
      {state === "done" ? <><Check size={15} /> اتنسخت</> : state === "failed" ? "مقدرناش ننسخ" : <><Copy size={15} /> بيانات لشركة الشحن</>}
      {note && state === "" && <span className="courier-copy-warn" aria-hidden="true">!</span>}
    </button>
  );
}

/** The card's reason list: its last choice opens "أسباب الإلغاء" (not a reason id: has "_"). */
const MANAGE_REASONS = "__manage";

/** A card folded small (customer, phone, pieces, total) or open; no `fold` = always open, with no arrow. */
type Fold = { folded: boolean; onToggle: () => void };

function UnifiedOrderCard({ order, fold, busy, showMoney, onRefuse, onTrips, onStatus, onDeposit, onRemoveDeposit, onEdit, onReturns, onShipment, onCourier, onAwaiting, onCancelReason, onManageReasons, onCosts }: { order: UnifiedOrder; fold?: Fold; busy: boolean; showMoney: boolean; onRefuse: () => void; onTrips: () => void; onCosts?: () => void; onAwaiting: (on: boolean) => void; onStatus: (status: OrderStatus) => void; onDeposit: () => void; onRemoveDeposit: () => void; onEdit: () => void; onReturns: () => void; onShipment: () => void; onCourier: (step: CourierStep, done: boolean) => void; onCancelReason: (reason: CancelReason | null) => void; onManageReasons: () => void }) {
  const cancelReasons = useCancelReasons();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const chat = (text: string) => (order.phone ? whatsappChatUrl(order.phone, text) : null);
  const remaining = order.deposit && order.total !== null ? Math.max(0, order.total - netReturned(order.returns) - order.deposit.amount) : null;
  const packed = Boolean(order.courier?.packedAt);
  const notified = Boolean(order.courier?.notifiedAt);
  const handed = Boolean(order.courier?.handedAt);
  const shippingOpen = order.status === "submitted" || order.status === "confirmed";
  const sold = order.status === "confirmed" || order.status === "delivered";
  const returnedByLine = (() => {
    // Which lines the returned pieces come from (same rule as the totals: first lines of that product first).
    const left = new Map<string, number>();
    for (const item of order.returns) left.set(item.modelId, (left.get(item.modelId) ?? 0) + item.quantity);
    return order.products.map((line) => {
      const back = Math.min(line.quantity, left.get(line.modelId) ?? 0);
      left.set(line.modelId, (left.get(line.modelId) ?? 0) - back);
      return back;
    });
  })();
  const back = returnedAmount(order.returns);
  const swapped = swapValue(order.returns);
  const [invoice, setInvoice] = useState(false);
  const total = order.total === null ? `${formatEGP(order.value)} + الشحن` : formatEGP(order.total);
  if (fold?.folded) {
    return (
      <article className={`admin-order admin-order-folded status-${order.status}`}>
        <button type="button" className="admin-order-fold" onClick={fold.onToggle} aria-expanded={false} aria-label={`اعرضي كل تفاصيل الأوردر ${order.orderId}`} title="اعرضي كل التفاصيل"><ChevronDown size={18} aria-hidden="true" /></button>
        <div className="admin-order-folded-body">
          <div className="admin-order-folded-who">
            <strong>{order.customerName || "—"}</strong>
            {order.phone ? <a href={`tel:${order.phone}`} dir="ltr">{order.phone}</a> : <span>—</span>}
            <small className="mono admin-muted" dir="ltr">{order.orderId}</small>
            <span className={`status ${order.status}`}>{STATUS_LABELS[order.status]}</span>
          </div>
          <p className="admin-order-folded-items">{order.products.map((product) => `${product.name}${product.quantity > 1 ? ` × ${product.quantity}` : ""}`).join(" · ") || "—"}</p>
        </div>
        <strong className="admin-order-folded-total">{total}</strong>
      </article>
    );
  }
  return (
    <article className={`admin-order status-${order.status}`}>
      <header className="admin-order-head">
        <div>
          {fold && <button type="button" className="admin-order-fold" onClick={fold.onToggle} aria-expanded aria-label={`صغّري الأوردر ${order.orderId}`} title="صغّري الأوردر"><ChevronUp size={18} aria-hidden="true" /></button>}
          <strong dir="ltr" className="mono">{order.orderId}</strong>
          <span className="admin-muted" dir="ltr">{cairoTime(order.createdAt)}</span>
          <span className={`status ${order.status}`}>{STATUS_LABELS[order.status]}</span>
          {order.awaitingReplyAt && <span className="admin-courier awaiting" title={cairoTime(order.awaitingReplyAt)}><PhoneCall size={14} aria-hidden="true" /> كلمت العميل ومستني رده</span>}
          {order.deposit && <span className="admin-deposit"><BadgeCheck size={14} aria-hidden="true" /> ديبوزيت {formatEGP(order.deposit.amount)}</span>}
          {handed ? <span className="admin-courier handed" title={cairoTime(order.courier?.handedAt ?? "")}><Truck size={14} aria-hidden="true" /> راح لشركة الشحن</span>
            : <>
              {packed && (order.status === "submitted" || order.status === "confirmed") && <span className="admin-courier packed" title={cairoTime(order.courier?.packedAt ?? "")}><Package size={14} aria-hidden="true" /> اتجهز للشحن</span>}
              {notified && <span className="admin-courier" title={cairoTime(order.courier?.notifiedAt ?? "")}><Send size={14} aria-hidden="true" /> اتبلغت شركة الشحن</span>}
            </>}
          {order.returns.length > 0 && <span className="admin-courier returned"><Undo2 size={14} aria-hidden="true" /> مرتجع جزئي</span>}
          {order.archived && <small className="admin-muted">مؤرشف</small>}
        </div>
        <div className="admin-order-source">
          <span className={`admin-source-badge ${order.source}`}>{order.source === "site" ? "الموقع" : "تيليجرام"}</span>
          {order.origin && <small> · {order.origin}</small>}
        </div>
      </header>

      <div className="admin-order-body">
        <section className="admin-order-customer" aria-label="بيانات العميلة">
          {order.hasCustomer ? (
            <dl className="admin-dl">
              <div><dt>الاسم</dt><dd>{order.customerName || "—"}</dd></div>
              <div><dt>الموبايل</dt><dd dir="ltr">{order.phone ? <a href={`tel:${order.phone}`}>{order.phone}</a> : "—"}{order.alternatePhone && <> · <a href={`tel:${order.alternatePhone}`}>{order.alternatePhone}</a></>}</dd></div>
              <div><dt>المحافظة / المنطقة</dt><dd>{[order.governorate, order.area].filter(Boolean).join(" — ") || "—"}</dd></div>
              <div className="wide"><dt>العنوان</dt><dd>{order.address || "—"}</dd></div>
              {order.notes && <div className="wide"><dt>ملاحظات</dt><dd className="pre">{order.notes}</dd></div>}
              <div className="wide">
                <WhatsAppMenu options={[
                  { label: "✅ تأكيد الطلب والتوصيل (إنستا باي)", href: chat(confirmationMessage({ name: order.customerName, orderId: order.orderId, shippingCost: order.shippingCost })) },
                  { label: "⚖️ سؤال عن الوزن", href: chat(weightMessage({ name: order.customerName, orderId: order.orderId })) },
                  { label: "💬 رسالة عادية", href: chat(orderMessage({ name: order.customerName, orderId: order.orderId })) },
                ]} />
              </div>
            </dl>
          ) : (
            <p className="admin-muted small">بيانات العميلة مش متسجلة للأوردر ده. ارفعي ملف تيليجرام في &quot;الأوردرات القديمة&quot; علشان تتكمل. المحافظة: {order.governorate || "—"}</p>
          )}
        </section>

        <section className="admin-order-items" aria-label="المنتجات">
          <p className="admin-order-offer">{order.offerName}</p>
          <ul>
            {order.products.map((product, index) => {
              const image = productImage(product.modelId);
              const catalog = findProduct(product.modelId);
              return (
                <li key={`${product.modelId}-${index}`} className={returnedByLine[index] >= product.quantity ? "returned" : undefined}>
                  {image ? (
                    <a href={image} target="_blank" rel="noreferrer" className="admin-order-thumb" aria-label={`صورة ${product.name}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- small admin thumbnail */}
                      <img src={image} alt="" width={56} height={56} loading="lazy" />
                    </a>
                  ) : <span className="admin-order-thumb missing" title="الصورة مش متاحة">مفيش صورة</span>}
                  <div>
                    <strong>{product.name}</strong>
                    {product.size && <small>{product.size}</small>}
                    {returnedByLine[index] > 0 && <span className="order-return-mark">رجعت {returnedByLine[index]}{returnedByLine[index] < product.quantity ? ` · خدت ${product.quantity - returnedByLine[index]}` : " · مش محسوبة"}</span>}
                  </div>
                  <span className="qty">× {product.quantity}</span>
                  <span className="price">{product.unitPrice === null ? "ضمن العرض" : formatEGP(product.unitPrice * product.quantity)}</span>
                  {order.phone && (
                    <WhatsAppLink compact href={chat(unavailableMessage({ name: order.customerName, orderId: order.orderId, productName: product.name, productId: product.modelId, origin, category: catalog?.category }))} label={`${product.name} مش متوفر — ابعتي بدائل`} />
                  )}
                  {order.phone && hasWeightFit(catalog?.category) && (
                    <WhatsAppLink compact text="وزنها؟" href={chat(weightMessage({ name: order.customerName, orderId: order.orderId, productName: product.name, productId: product.modelId }))} label={`اسألي عن وزنها علشان ${product.name}`} />
                  )}
                </li>
              );
            })}
          </ul>
          {order.offerPrice > 0 && (() => {
            const slots = offerPieceCount(order.offerName);
            const inOffer = order.products.filter((product) => product.unitPrice === null).reduce((sum, product) => sum + product.quantity, 0);
            return inOffer < slots && order.products.some((product) => product.unitPrice !== null) ? (
              <p className="admin-flag warn">العرض {slots} قطع وفيه {inOffer} بس ضمن العرض، والباقي محسوب بسعره. لو دول بدل قطع من العرض: &quot;تعديل الأوردر&quot; وامسحي سعرهم.</p>
            ) : null;
          })()}
          <dl className="admin-totals">
            <div><dt>الشحن</dt><dd>{order.shippingCost === null ? "لسه هيتأكد" : formatEGP(order.shippingCost)}</dd></div>
            <div className="grand"><dt>الإجمالي</dt><dd>{total}</dd></div>
            {order.returns.length > 0 && <div><dt>قطع رجعت</dt><dd>− {formatEGP(back)}</dd></div>}
            {swapped > 0 && <div><dt>قطع خدتها بدلها</dt><dd>+ {formatEGP(swapped)}</dd></div>}
            {order.returns.length > 0 && order.total !== null && <div className="grand"><dt>بعد المرتجع</dt><dd>{formatEGP(Math.max(0, order.total - back + swapped))}</dd></div>}
            {order.deposit && <div><dt>ديبوزيت مدفوع</dt><dd>− {formatEGP(order.deposit.amount)}</dd></div>}
            {remaining !== null && <div className="grand"><dt>الباقي عند الاستلام</dt><dd>{formatEGP(remaining)}</dd></div>}
          </dl>
          <RefusalNote order={order} />
          <ReturnsBox order={order} />
          <ShipmentBox order={order} showMoney={showMoney} />
          <OrderMoneyBox order={order} onCosts={onCosts} />
        </section>
      </div>
      <OrderEditHistory edits={order.edits} />
      {invoice && <InvoiceDialog data={bmInvoice(order)} onClose={() => setInvoice(false)} />}

      <footer className="admin-order-actions actions">
        <button type="button" disabled={busy || !order.editable} onClick={onEdit} title={order.editable ? "تبديل أو إضافة أو شيل منتجات، وتعديل البيانات والشحن" : "تفاصيل الأوردر مش متسجلة علشان يتعدل"}><Pencil size={15} /> تعديل الأوردر</button>
        <button type="button" disabled={busy} onClick={onDeposit} className={order.deposit ? "deposit-on" : undefined}><BadgeCheck size={15} /> {order.deposit ? "تعديل الديبوزيت" : "تأكيد بديبوزيت"}</button>
        {order.deposit && <button type="button" disabled={busy} className="danger" onClick={onRemoveDeposit} title="لو اتحط بالغلط"><XCircle size={15} /> شيل الديبوزيت</button>}
        {order.status !== "confirmed" && order.status !== "delivered" && <button type="button" disabled={busy} onClick={() => onStatus("confirmed")} title="بيع مؤكد"><CheckCircle2 size={16} /> تأكيد</button>}
        {order.status === "confirmed" && <button type="button" disabled={busy} className="good" onClick={() => onStatus("delivered")} title="العميلة استلمت"><PackageCheck size={16} /> تم الاستلام</button>}
        {sold && <button type="button" disabled={busy} className={order.returns.length ? "courier-on returned" : undefined} onClick={onReturns} title="العميلة رجّعت قطعة أو أكتر وخدت الباقي"><Undo2 size={16} /> {order.returns.length ? `قطع رجعت (${order.returns.reduce((sum, item) => sum + item.quantity, 0)})` : "رجّعت قطعة"}</button>}
        {(sold || order.status === "returned") && <button type="button" disabled={busy} className={order.refusal ? "danger courier-on returned" : "danger"} onClick={onRefuse} title="الأوردر راح للعميلة ورفضت تستلمه (مش إلغاء): السبب، والقطعة لو السبب فيها"><PackageX size={16} /> {order.refusal ? "رفضت الاستلام ✓" : order.status === "returned" ? "سبب رفض الاستلام" : "راح للعميلة ورفضت الاستلام"}</button>}
        {order.status !== "cancelled" && order.status !== "returned" && order.status !== "delivered" && <button type="button" disabled={busy} className="danger" onClick={() => onStatus("cancelled")} title="إلغاء"><XCircle size={16} /> إلغاء</button>}
        {order.status === "cancelled" && (
          <select className={`admin-cancel-reason${order.cancelReason ? "" : " empty"}`} disabled={busy} value={order.cancelReason ?? ""} onChange={(event) => { if (event.target.value === MANAGE_REASONS) return onManageReasons(); onCancelReason(isCancelReason(event.target.value) ? event.target.value : null); }} aria-label="سبب الإلغاء">
            <option value="">اختاري سبب الإلغاء…</option>
            {cancelReasons.all.filter((item) => !item.removed || item.id === order.cancelReason).map((item) => <option key={item.id} value={item.id}>{item.label}{item.removed ? " (اتمسح)" : ""}</option>)}
            {order.cancelReason && !cancelReasons.all.some((item) => item.id === order.cancelReason) && <option value={order.cancelReason}>{order.cancelReason}</option>}
            <option value={MANAGE_REASONS}>＋ ضيفي أو عدّلي الأسباب…</option>
          </select>
        )}
        {shippingOpen && <button type="button" disabled={busy} className={order.awaitingReplyAt ? "courier-on awaiting" : undefined} aria-pressed={Boolean(order.awaitingReplyAt)} onClick={() => onAwaiting(!order.awaitingReplyAt)} title={order.awaitingReplyAt ? `من ${cairoTime(order.awaitingReplyAt)} — دوسي علشان تشيليها` : "كلمتي العميل ومستنية رده. العلامة بتتشال لوحدها لما الحالة تتغير."}><PhoneCall size={15} /> {order.awaitingReplyAt ? "مستني رد العميل ✓" : "كلمت العميل ومستني رده"}</button>}
        {order.status !== "submitted" && <button type="button" disabled={busy} onClick={() => onStatus("submitted")} title="رجوع لمستني تأكيد" aria-label="رجوع لمستني تأكيد"><RotateCcw size={15} /></button>}
        <span className="admin-order-actions-break" aria-hidden="true" />
        <CourierCopyButton order={order} />
        <button type="button" onClick={() => setInvoice(true)} title="فاتورة للعميلة: صورة أو PDF"><FileText size={15} /> فاتورة</button>
        {order.status === "delivered" && <button type="button" disabled={busy} className={order.shipment?.trips?.length ? "courier-on" : undefined} onClick={onTrips} title="العميلة بدّلت قطعة وطلعلها مشوار شحن تاني: شركته وشحنه وفلوسه"><ArrowLeftRight size={15} /> {order.shipment?.trips?.length ? `مشوار تبديل (${order.shipment.trips.length})` : "مشوار تبديل"}</button>}
        <button type="button" disabled={busy} className={order.shipment?.company ? "courier-on" : undefined} onClick={onShipment} title="الشركة، الخصومات (زيادة وزن / مرتجع) واللي حصّلتيه منها"><Truck size={15} /> {order.shipment?.company ? `شحن: ${order.shipment.company}` : "شركة الشحن"}</button>
        {shippingOpen && (
          <>
            <button type="button" disabled={busy} className={packed ? "courier-on packed" : undefined} aria-pressed={packed} onClick={() => onCourier("packed", !packed)} title={packed ? `اتجهز ${cairoTime(order.courier?.packedAt ?? "")} — دوسي علشان تلغي` : "الأوردر اتجهز واتغلف لشركة الشحن"}>
              <Package size={15} /> {packed ? "اتجهز للشحن ✓" : "اتجهز للشحن"}
            </button>
            <button type="button" disabled={busy} className={notified ? "courier-on" : undefined} aria-pressed={notified} onClick={() => onCourier("notified", !notified)} title={notified ? `اتبلغت ${cairoTime(order.courier?.notifiedAt ?? "")} — دوسي علشان تلغي` : "بعتي البيانات لشركة الشحن"}>
              <Send size={15} /> {notified ? "اتبلغت شركة الشحن ✓" : "بلّغت شركة الشحن"}
            </button>
            <button type="button" disabled={busy} className={handed ? "courier-on" : undefined} aria-pressed={handed} onClick={() => onCourier("handed", !handed)} title={handed ? `راح ${cairoTime(order.courier?.handedAt ?? "")} — دوسي علشان تلغي` : "المندوب استلم الأوردر"}>
              <Truck size={15} /> {handed ? "راح لشركة الشحن ✓" : "راح لشركة الشحن"}
            </button>
          </>
        )}
      </footer>
    </article>
  );
}

/** "مكسب الأوردر": what the order brings after the factory cost and its share of the month's expenses. */
function OrderMoneyBox({ order, onCosts }: { order: UnifiedOrder; onCosts?: () => void }) {
  const charges = chargesTotal(order.shipment);
  if (order.status === "returned") return <p className="admin-order-money-note">{charges > 0 ? <>مرتجع: مالوش بيع، وخسارة شركة الشحن <strong className="admin-negative">− {formatEGP(charges)}</strong> اتخصمت من المكسب.</> : "مرتجع: مالوش مكسب (شحن المرتجع يتكتب من زرار شركة الشحن)."}</p>;
  if (order.status === "cancelled") return null;
  const money = order.money;
  if (!money) return null;
  const cost = money.costState === "missing"
    ? onCosts && money.missingProducts.length > 0
      ? <button type="button" className="admin-flag warn order-cost-missing" onClick={onCosts} title="دوسي علشان تكتبي سعر المصنع">ناقص سعر مصنع {money.missingLines} منتج · ضيفيه</button>
      : <span className="admin-flag warn">ناقص سعر مصنع {money.missingLines} منتج</span> : money.costState === "estimated" ? <span className="admin-flag warn">بسعر المصنع الحالي</span> : null;
  return (
    <section className={`admin-order-money${money.expected ? " expected" : ""}`} aria-label="مكسب الأوردر">
      <h4>{money.expected ? "مكسب الأوردر لو اتأكد (متوقع)" : "مكسب الأوردر"}</h4>
      <dl>
        <div><dt>البيع (من غير الشحن)</dt><dd>{formatEGP(money.sales)}</dd></div>
        <div><dt>تكلفة المنتجات {cost}</dt><dd>− {formatEGP(money.productsCost)}</dd></div>
        <div className="sub"><dt>هامش الربح <small className="admin-order-money-pct"><bdi dir="ltr">{formatPercent(profitMarginPercent(money.margin, money.sales))}</bdi> من سعر المنتجات</small></dt><dd className={money.margin < 0 ? "admin-negative" : undefined}>{formatEGP(money.margin)}</dd></div>
        <div><dt>نصيبه من المصروفات <small>({formatEGP(money.perPiece)} للقطعة)</small>{money.perPiece === 0 && <span className="admin-flag warn">{money.spreads === 0 ? "مفيش مصروفات متوزعة على يوم الأوردر" : "المصروفات المتوزعة على يومه لسه ملهاش قطع مباعة"}</span>}</dt><dd>− {formatEGP(money.expenseShare)}</dd></div>
        {money.courierCharges > 0 && <div><dt>خصومات شركة الشحن</dt><dd>− {formatEGP(money.courierCharges)}</dd></div>}
        {money.shippingGain > 0 && <div><dt>مكسب من فرق الشحن</dt><dd className="admin-positive">+ {formatEGP(money.shippingGain)}</dd></div>}
        <div className="grand"><dt>{money.netProfit < 0 ? "خسارة الأوردر" : "مكسبك الصافي"} <small className="admin-order-money-pct"><bdi dir="ltr">{formatPercent(profitMarginPercent(money.netProfit, money.sales))}</bdi> من سعر المنتجات</small></dt><dd className={money.netProfit < 0 ? "admin-negative" : "admin-positive"}>{money.netProfit < 0 ? `− ${formatEGP(-money.netProfit)}` : formatEGP(money.netProfit)}</dd></div>
      </dl>
    </section>
  );
}
