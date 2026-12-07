"use client";

// Orders and customers of a store other than Blue Mood: filters, deposit, shipping steps, ready WhatsApp messages,
// the shipping company's text, pieces given back, cancel reasons, and one row per customer. Texts are neutral.
import { useCallback, useEffect, useRef, useState } from "react";

import { OrderEditHistory } from "@/components/order-edit-history";
import { InvoiceDialog } from "@/components/order-invoice";
import { money, orderDate, send } from "@/components/platform/shop-admin-common";
import type { OrderEditEntry } from "@/lib/order-history";
import { shopInvoice } from "@/lib/order-invoice-data";
import { CANCEL_REASONS, ORDER_STATUSES, STATUS_LABELS, canAwaitReply, isCancelReason, whatsappLink, type CancelReason, type OrderLine, type ShopCourier, type ShopCustomer, type ShopDeposit, type ShopOrderStatus, type ShopReturn } from "@/lib/shop-orders";
import { NO_FILTERS, ORDER_FACTS, cancelReasonLabel, collectAmount, courierText, customerList, matchesOrder, orderMessages, returnedAmount, returnedByLine, type OrderFact, type OrderFilters } from "@/lib/shop-order-tools";

export type AdminOrder = {
  number: number;
  createdAt: string;
  updatedAt: string;
  status: ShopOrderStatus;
  lines: OrderLine[];
  subtotal: number;
  shippingFee: number | null;
  total: number;
  governorate: string;
  note?: string;
  awaitingReplyAt?: string;
  deposit?: ShopDeposit;
  courier?: ShopCourier;
  cancelReason?: CancelReason;
  returns?: ShopReturn[];
  customer: ShopCustomer | null;
  /** What the order looked like before each edit (oldest first). */
  edits?: OrderEditEntry[];
};
type ProductChoice = { id: string; name: string; price: number; sizes: string[]; colors: string[]; stock: number | null; soldOut: boolean };
type OrdersData = { orders: AdminOrder[]; newCount: number; products: ProductChoice[]; governorates: string[] };

const lineKey = (line: { productId: string; size: string; color: string }) => `${line.productId}|${line.size}|${line.color}`;
const optionsOf = (line: { size: string; color: string }) => [line.size, line.color].filter(Boolean).join(" · ");

function useOrders(onCount?: (count: number) => void) {
  const [data, setData] = useState<OrdersData | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    const result = await send<OrdersData>("/api/admin/shop/orders", "GET");
    if (result.ok) {
      setData(result.data);
      onCount?.(result.data.newCount);
    } else setError(result.message);
  }, [onCount]);
  useEffect(() => {
    // Loads once when the tab opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  return { data, setData, error, setError, load };
}

function Loading({ error, onRetry }: { error: string; onRetry: () => void }) {
  return error ? (
    <div className="platform-notice">
      <p className="neutral-error">{error}</p>
      <button type="button" className="platform-secondary" onClick={onRetry}>إعادة المحاولة</button>
    </div>
  ) : (
    <p className="neutral-muted shop-empty">جارٍ التحميل…</p>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ── Orders ───────────────────────────────────────────────────────────────────

export function OrdersTab({ onCount, storeName }: { onCount: (count: number) => void; storeName: string }) {
  const { data, setData, error, setError, load } = useOrders(onCount);
  const [filters, setFilters] = useState<OrderFilters>(NO_FILTERS);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<AdminOrder | null>(null);
  const [returning, setReturning] = useState<AdminOrder | null>(null);
  const [depositFor, setDepositFor] = useState<AdminOrder | null>(null);
  const [busy, setBusy] = useState(0);
  const [copied, setCopied] = useState(0);

  if (!data) return <Loading error={error} onRetry={() => void load()} />;
  const orders = data.orders;

  function replace(order: AdminOrder) {
    // The answer leaves the lines' costs out (staff may change orders): keep the ones already shown.
    setData((current) => current && { ...current, orders: current.orders.map((item) => (item.number === order.number ? { ...order, lines: order.lines.map((line, index) => ({ ...line, cost: item.lines[index]?.cost ?? line.cost })) } : item)) });
  }

  async function patch(order: AdminOrder, body: Record<string, unknown>, reload = false) {
    setBusy(order.number);
    setError("");
    const result = await send<{ order: AdminOrder }>(`/api/admin/shop/orders/${order.number}`, "PATCH", body);
    setBusy(0);
    if (!result.ok) {
      setError(`طلب رقم ${order.number}: ${result.message}`);
      return false;
    }
    replace(result.data.order);
    // Stock or the new-orders count changed: refresh the products the edit window uses, and the count.
    if (reload) void load();
    return true;
  }

  const set = (change: Partial<OrderFilters>) => setFilters((current) => ({ ...current, ...change }));
  const setFact = (fact: OrderFact, value: string) => setFilters((current) => ({ ...current, facts: { ...current.facts, [fact]: value === "" ? undefined : value === "yes" } }));
  const statusCounts = new Map<string, number>();
  for (const order of orders) if (matchesOrder(order, filters, "statuses")) statusCounts.set(order.status, (statusCounts.get(order.status) ?? 0) + 1);
  const shown = orders.filter((order) => matchesOrder(order, filters));
  const filtering = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const allStatuses = filters.statuses.length === 0;

  return (
    <section className="shop-section">
      <div className="platform-toolbar">
        <input type="search" placeholder="بحث برقم الطلب أو الاسم أو الموبايل" aria-label="بحث في الطلبات" value={filters.query} onChange={(event) => set({ query: event.target.value })} />
        <button type="button" className="platform-secondary" aria-expanded={more} onClick={() => setMore((value) => !value)}>{more ? "إخفاء الفلاتر" : "فلاتر أكثر"}</button>
        <button type="button" className="platform-secondary" onClick={() => void load()}>تحديث</button>
      </div>
      <div className="shop-status-filter" role="group" aria-label="حالة الطلب">
        <button type="button" aria-pressed={allStatuses} onClick={() => set({ statuses: [] })}>الكل ({orders.filter((order) => matchesOrder(order, filters, "statuses")).length})</button>
        {ORDER_STATUSES.map((item) => {
          const on = filters.statuses.includes(item);
          return (
            <button key={item} type="button" aria-pressed={on} onClick={() => set({ statuses: on ? filters.statuses.filter((value) => value !== item) : [...filters.statuses, item], reason: item === "cancelled" && on ? "" : filters.reason })}>
              {STATUS_LABELS[item]} ({statusCounts.get(item) ?? 0})
            </button>
          );
        })}
      </div>
      {more && (
        <div className="shop-filters" role="group" aria-label="فلاتر الطلبات">
          {ORDER_FACTS.map((fact) => (
            <label key={fact.id}>
              {fact.yes}
              <select value={filters.facts[fact.id] === undefined ? "" : filters.facts[fact.id] ? "yes" : "no"} onChange={(event) => setFact(fact.id, event.target.value)}>
                <option value="">الكل</option>
                <option value="yes">{fact.yes}</option>
                <option value="no">{fact.no}</option>
              </select>
            </label>
          ))}
          <label>
            المحافظة
            <select value={filters.governorate} onChange={(event) => set({ governorate: event.target.value })}>
              <option value="">كل المحافظات</option>
              {data.governorates.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            سبب الإلغاء
            <select value={filters.reason} onChange={(event) => set({ reason: isCancelReason(event.target.value) ? event.target.value : "" })}>
              <option value="">كل الأسباب</option>
              {CANCEL_REASONS.map((reason) => <option key={reason.id} value={reason.id}>{reason.label}</option>)}
            </select>
          </label>
          <label>من<input type="date" value={filters.from} onChange={(event) => set({ from: event.target.value })} /></label>
          <label>إلى<input type="date" value={filters.to} onChange={(event) => set({ to: event.target.value })} /></label>
        </div>
      )}
      {filtering && (
        <p className="shop-filter-summary">
          {shown.length} طلب مطابق
          <button type="button" className="neutral-link" onClick={() => setFilters(NO_FILTERS)}>مسح الفلاتر</button>
        </p>
      )}
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {orders.length === 0 ? (
        <p className="platform-empty">لا توجد طلبات بعد. تظهر هنا الطلبات التي يرسلها العملاء من صفحة المتجر.</p>
      ) : shown.length === 0 ? (
        <p className="platform-empty">لا توجد طلبات مطابقة.</p>
      ) : (
        <ul className="shop-orders">
          {shown.map((order) => (
            <OrderCard
              key={order.number}
              order={order}
              storeName={storeName}
              busy={busy === order.number}
              copied={copied === order.number}
              onStatus={(status) => void patch(order, { status }, true)}
              onPatch={(body, reload) => void patch(order, body, reload)}
              onEdit={() => setEditing(order)}
              onReturns={() => setReturning(order)}
              onDeposit={() => setDepositFor(order)}
              onCopy={async () => {
                if (order.customer && (await copyText(courierText(order, order.customer)))) {
                  setCopied(order.number);
                  setTimeout(() => setCopied(0), 2000);
                }
              }}
            />
          ))}
        </ul>
      )}
      {editing && (
        <OrderEditDialog
          order={editing}
          products={data.products}
          governorates={data.governorates}
          onClose={() => setEditing(null)}
          onSaved={(order) => {
            replace(order);
            setEditing(null);
            void load();
          }}
        />
      )}
      {returning && (
        <ReturnsDialog
          order={returning}
          onClose={() => setReturning(null)}
          onSave={async (returns) => {
            if (await patch(returning, { returns }, true)) setReturning(null);
          }}
        />
      )}
      {depositFor && (
        <DepositDialog
          order={depositFor}
          onClose={() => setDepositFor(null)}
          onSave={async (amount) => {
            if (await patch(depositFor, { deposit: amount })) setDepositFor(null);
          }}
        />
      )}
    </section>
  );
}

type CardProps = {
  order: AdminOrder;
  storeName: string;
  busy: boolean;
  copied: boolean;
  onStatus: (status: ShopOrderStatus) => void;
  onPatch: (body: Record<string, unknown>, reload?: boolean) => void;
  onEdit: () => void;
  onReturns: () => void;
  onDeposit: () => void;
  onCopy: () => void;
};

function OrderCard({ order, storeName, busy, copied, onStatus, onPatch, onEdit, onReturns, onDeposit, onCopy }: CardProps) {
  const customer = order.customer;
  const open = canAwaitReply(order.status);
  const packed = Boolean(order.courier?.packedAt);
  const notified = Boolean(order.courier?.notifiedAt);
  const back = returnedByLine(order);
  const backAmount = returnedAmount(order);
  const collect = collectAmount(order);
  const messages = customer ? orderMessages(storeName, order, customer) : [];
  const piecesBack = (order.returns ?? []).reduce((sum, item) => sum + item.quantity, 0);
  const [invoice, setInvoice] = useState(false);
  return (
    <li className={`shop-order shop-order-${order.status}`}>
      <div className="shop-order-head">
        <strong>طلب رقم {order.number}</strong>
        <span className="neutral-muted">{orderDate(order.createdAt)}</span>
        <select aria-label={`حالة الطلب ${order.number}`} value={order.status} disabled={busy} onChange={(event) => onStatus(event.target.value as ShopOrderStatus)}>
          {ORDER_STATUSES.map((item) => <option key={item} value={item}>{STATUS_LABELS[item]}</option>)}
        </select>
      </div>
      <div className="shop-badges">
        {order.awaitingReplyAt && open && <span className="shop-awaiting" title={orderDate(order.awaitingReplyAt)}>تم الاتصال، بانتظار الرد</span>}
        {order.deposit && <span className="shop-badge good">عربون {money(order.deposit.amount)}</span>}
        {packed && open && <span className="shop-badge" title={orderDate(order.courier?.packedAt ?? "")}>تم التجهيز للشحن</span>}
        {notified && open && <span className="shop-badge" title={orderDate(order.courier?.notifiedAt ?? "")}>تم إبلاغ شركة الشحن</span>}
        {piecesBack > 0 && <span className="shop-badge warn">مرتجع {piecesBack} قطعة</span>}
        {order.status === "cancelled" && order.cancelReason && <span className="shop-badge bad">{cancelReasonLabel(order.cancelReason)}</span>}
      </div>
      {customer ? (
        <div className="shop-order-customer">
          <strong>{customer.name}</strong>
          <span>
            <a href={`tel:${customer.phone}`} dir="ltr">{customer.phone}</a>
          </span>
          <span>{customer.governorate} – {customer.area}</span>
          <span>{customer.address}</span>
          {customer.notes && <span className="neutral-muted">ملاحظات: {customer.notes}</span>}
          <details className="shop-wa">
            <summary>رسائل واتساب جاهزة</summary>
            <ul>
              {messages.map((message) => {
                const href = whatsappLink(customer.phone, message.text);
                return href ? <li key={message.id}><a href={href} target="_blank" rel="noopener noreferrer">{message.label}</a></li> : null;
              })}
            </ul>
          </details>
        </div>
      ) : (
        <p className="neutral-error">تعذر فتح بيانات العميل.</p>
      )}
      <ul className="shop-order-lines">
        {order.lines.map((line) => {
          const given = Math.min(line.quantity, back.get(lineKey(line)) ?? 0);
          back.set(lineKey(line), (back.get(lineKey(line)) ?? 0) - given);
          return (
            <li key={lineKey(line)}>
              <span>{line.name}{optionsOf(line) && ` (${optionsOf(line)})`}{given > 0 && <small className="shop-returned"> · رجع {given}</small>}</span>
              <span>{line.quantity} × {money(line.price)}</span>
            </li>
          );
        })}
      </ul>
      {order.note && <p className="shop-order-note">ملاحظة داخلية: {order.note}</p>}
      <div className="shop-order-total">
        <span>التوصيل: {order.shippingFee === null ? "يُحدد مع العميل" : order.shippingFee === 0 ? "مجاني" : money(order.shippingFee)}</span>
        <strong>الإجمالي: {money(order.total)}</strong>
      </div>
      {(order.deposit || backAmount > 0) && order.status !== "cancelled" && (
        <div className="shop-order-total shop-collect">
          {order.deposit && <span>العربون: {money(order.deposit.amount)}</span>}
          {backAmount > 0 && <span>المرتجع: {money(backAmount)}</span>}
          <strong>المطلوب تحصيله: {money(collect)}</strong>
        </div>
      )}
      <OrderEditHistory edits={order.edits ?? []} />
      {invoice && <InvoiceDialog data={shopInvoice(order, customer, storeName)} onClose={() => setInvoice(false)} />}
      <div className="shop-order-actions">
        <button type="button" className="platform-secondary" disabled={busy || Boolean(order.returns?.length)} title={order.returns?.length ? "على الطلب مرتجع: يلزم حذفه قبل التعديل." : undefined} onClick={onEdit}>تعديل</button>
        {open && (
          <button type="button" className="platform-secondary" disabled={busy} aria-pressed={Boolean(order.awaitingReplyAt)} onClick={() => onPatch({ awaitingReply: !order.awaitingReplyAt })} title="تُزال العلامة تلقائيًا عند تغيير حالة الطلب.">
            {order.awaitingReplyAt ? "إزالة علامة الانتظار" : "تم الاتصال، بانتظار الرد"}
          </button>
        )}
        {order.status !== "cancelled" && (
          <button type="button" className="platform-secondary" disabled={busy} onClick={onDeposit}>{order.deposit ? "تعديل العربون" : "عربون"}</button>
        )}
        {open && (
          <>
            <button type="button" className="platform-secondary" disabled={busy} aria-pressed={packed} onClick={() => onPatch({ courier: { step: "packed", done: !packed } })}>{packed ? "تم التجهيز ✓" : "تم التجهيز للشحن"}</button>
            <button type="button" className="platform-secondary" disabled={busy} aria-pressed={notified} onClick={() => onPatch({ courier: { step: "notified", done: !notified } })}>{notified ? "تم إبلاغ الشحن ✓" : "تم إبلاغ شركة الشحن"}</button>
          </>
        )}
        <button type="button" className="platform-secondary" onClick={() => setInvoice(true)}>فاتورة</button>
        {customer && order.status !== "cancelled" && <button type="button" className="platform-secondary" disabled={busy} onClick={onCopy}>{copied ? "تم النسخ ✓" : "نسخ بيانات الشحن"}</button>}
        {order.status === "delivered" && <button type="button" className="platform-secondary" disabled={busy} onClick={onReturns}>{piecesBack ? `المرتجع (${piecesBack})` : "مرتجع"}</button>}
        {order.status === "cancelled" && (
          <select aria-label={`سبب إلغاء الطلب ${order.number}`} disabled={busy} value={order.cancelReason ?? ""} onChange={(event) => onPatch({ cancelReason: event.target.value || null })}>
            <option value="">سبب الإلغاء…</option>
            {CANCEL_REASONS.map((reason) => <option key={reason.id} value={reason.id}>{reason.label}</option>)}
          </select>
        )}
      </div>
    </li>
  );
}

const closedItself = (onClose: () => void) => (event: React.SyntheticEvent<HTMLDialogElement>) => {
  if (event.target === event.currentTarget) onClose();
};

function DepositDialog({ order, onClose, onSave }: { order: AdminOrder; onClose: () => void; onSave: (amount: number | null) => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [amount, setAmount] = useState(order.deposit ? String(order.deposit.amount) : "");
  const [busy, setBusy] = useState(false);
  async function save(value: number | null) {
    setBusy(true);
    await onSave(value);
    setBusy(false);
  }
  return (
    <dialog ref={ref} className="shop-dialog shop-dialog-small" onClose={closedItself(onClose)} aria-labelledby="shop-deposit-title">
      <form className="neutral-form" onSubmit={(event) => { event.preventDefault(); void save(Number(amount)); }}>
        <h2 id="shop-deposit-title">عربون الطلب رقم {order.number}</h2>
        <label>
          المبلغ المدفوع مقدمًا (ج.م)
          <input type="number" min={1} max={order.total} step={1} required value={amount} onChange={(event) => setAmount(event.target.value)} />
          <small className="neutral-muted">يُخصم من المبلغ الذي تحصّله شركة الشحن. إجمالي الطلب {money(order.total)}.</small>
        </label>
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy}>حفظ</button>
          {order.deposit && <button type="button" className="platform-danger" disabled={busy} onClick={() => void save(null)}>حذف العربون</button>}
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>إلغاء</button>
        </div>
      </form>
    </dialog>
  );
}

function ReturnsDialog({ order, onClose, onSave }: { order: AdminOrder; onClose: () => void; onSave: (returns: { productId: string; size: string; color: string; quantity: number }[]) => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [counts, setCounts] = useState<Record<string, string>>(() => Object.fromEntries([...returnedByLine(order)].map(([key, value]) => [key, String(value)])));
  const [busy, setBusy] = useState(false);
  const amount = order.lines.reduce((sum, line) => sum + Math.min(line.quantity, Number(counts[lineKey(line)]) || 0) * line.price, 0);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    await onSave(order.lines.map((line) => ({ productId: line.productId, size: line.size, color: line.color, quantity: Math.max(0, Math.min(line.quantity, Math.floor(Number(counts[lineKey(line)]) || 0))) })).filter((line) => line.quantity > 0));
    setBusy(false);
  }
  return (
    <dialog ref={ref} className="shop-dialog" onClose={closedItself(onClose)} aria-labelledby="shop-returns-title">
      <form className="neutral-form" onSubmit={submit}>
        <h2 id="shop-returns-title">مرتجع الطلب رقم {order.number}</h2>
        <p className="neutral-muted">عدد القطع التي أرجعها العميل من كل منتج. ترجع القطع للمخزون، وتُخصم من المبيعات والمبلغ المطلوب تحصيله. اكتب 0 لإلغاء المرتجع.</p>
        <ul className="shop-edit-lines">
          {order.lines.map((line) => (
            <li key={lineKey(line)}>
              <span>{line.name}{optionsOf(line) && ` (${optionsOf(line)})`} · {line.quantity} × {money(line.price)}</span>
              <input aria-label={`المرتجع من ${line.name}`} type="number" min={0} max={line.quantity} value={counts[lineKey(line)] ?? "0"} onChange={(event) => setCounts((current) => ({ ...current, [lineKey(line)]: event.target.value }))} />
            </li>
          ))}
        </ul>
        <p className="shop-order-total"><span>قيمة المرتجع</span><strong>{money(amount)}</strong></p>
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy}>حفظ المرتجع</button>
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>إلغاء</button>
        </div>
      </form>
    </dialog>
  );
}

// ── Customers ────────────────────────────────────────────────────────────────

export function CustomersTab() {
  const { data, error, load } = useOrders();
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  if (!data) return <Loading error={error} onRetry={() => void load()} />;
  const rows = customerList(data.orders);
  const needle = query.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const shown = needle ? rows.filter((row) => row.name.toLowerCase().includes(needle) || (digits.length >= 3 && row.phone.includes(digits)) || row.governorate.includes(needle)) : rows;
  const missing = data.orders.filter((order) => !order.customer).length;

  function download() {
    const cell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
    const csv = ["الاسم,الموبايل,المحافظة,المنطقة,عدد الطلبات,طلبات مباعة,طلبات ملغاة,إجمالي المشتريات,آخر طلب", ...shown.map((row) => [row.name, row.phone, row.governorate, row.area, row.orders, row.sold, row.cancelled, row.spent, row.lastOrderAt.slice(0, 10)].map(cell).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "customers.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="shop-section">
      <div className="platform-toolbar">
        <input type="search" placeholder="بحث بالاسم أو الموبايل أو المحافظة" aria-label="بحث في العملاء" value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="platform-secondary" disabled={!shown.length} onClick={async () => { if (await copyText(shown.map((row) => `${row.name} — ${row.phone}`).join("\n"))) { setCopied(true); setTimeout(() => setCopied(false), 2000); } }}>{copied ? "تم النسخ ✓" : "نسخ الأسماء والأرقام"}</button>
        <button type="button" className="platform-secondary" disabled={!shown.length} onClick={download}>تنزيل ملف Excel</button>
      </div>
      <p className="neutral-muted">{shown.length} عميل{missing > 0 ? ` · ${missing} طلب تعذر فتح بيانات العميل فيه` : ""}</p>
      {rows.length === 0 ? (
        <p className="platform-empty">لا يوجد عملاء بعد. يظهر هنا كل من أرسل طلبًا من صفحة المتجر.</p>
      ) : (
        <div className="shop-table-wrap">
          <table className="shop-table">
            <thead>
              <tr><th>الاسم</th><th>الموبايل</th><th>المكان</th><th>الطلبات</th><th>المشتريات</th><th>آخر طلب</th></tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.phone}>
                  <td>{row.name}</td>
                  <td><a href={`tel:${row.phone}`} dir="ltr">{row.phone}</a></td>
                  <td>{row.governorate}{row.area && ` – ${row.area}`}</td>
                  <td>{row.orders}{row.cancelled > 0 && <small className="neutral-muted"> ({row.cancelled} ملغي)</small>}</td>
                  <td>{money(row.spent)}</td>
                  <td>رقم {row.lastOrder} · {orderDate(row.lastOrderAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── Edit an order ────────────────────────────────────────────────────────────

type EditLine = { productId: string; size: string; color: string; quantity: number; name: string; price: number };

function OrderEditDialog({ order, products, governorates, onClose, onSaved }: { order: AdminOrder; products: ProductChoice[]; governorates: string[]; onClose: () => void; onSaved: (order: AdminOrder) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [lines, setLines] = useState<EditLine[]>(() => order.lines.map((line) => ({ productId: line.productId, size: line.size, color: line.color, quantity: line.quantity, name: line.name, price: line.price })));
  const [customer, setCustomer] = useState<ShopCustomer>(() => order.customer ?? { name: "", phone: "", governorate: order.governorate, area: "", address: "", notes: "" });
  const [fee, setFee] = useState(order.shippingFee === null ? "" : String(order.shippingFee));
  const [note, setNote] = useState(order.note ?? "");
  const [adding, setAdding] = useState({ productId: "", size: "", color: "", quantity: "1" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const picked = products.find((product) => product.id === adding.productId);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const setField = (name: keyof ShopCustomer) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setCustomer((current) => ({ ...current, [name]: event.target.value }));

  function add() {
    if (!picked) return;
    if (picked.sizes.length && !adding.size) return setError("يرجى اختيار المقاس.");
    if (picked.colors.length && !adding.color) return setError("يرجى اختيار اللون.");
    const quantity = Math.max(1, Math.min(20, Math.floor(Number(adding.quantity)) || 1));
    setError("");
    setLines((current) => {
      const same = current.find((line) => line.productId === picked.id && line.size === adding.size && line.color === adding.color);
      if (same) return current.map((line) => (line === same ? { ...line, quantity: Math.min(20, line.quantity + quantity) } : line));
      return [...current, { productId: picked.id, size: adding.size, color: adding.color, quantity, name: picked.name, price: picked.price }];
    });
    setAdding({ productId: "", size: "", color: "", quantity: "1" });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await send<{ order: AdminOrder }>(`/api/admin/shop/orders/${order.number}`, "PUT", { lines: lines.map(({ productId, size, color, quantity }) => ({ productId, size, color, quantity })), customer, shippingFee: fee, note });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(result.data.order);
  }

  return (
    <dialog ref={ref} className="shop-dialog" onClose={(event) => event.target === event.currentTarget && onClose()} aria-labelledby="shop-order-edit-title">
      <form className="neutral-form" onSubmit={submit}>
        <h2 id="shop-order-edit-title">تعديل الطلب رقم {order.number}</h2>
        <fieldset className="shop-photos">
          <legend>المنتجات</legend>
          <ul className="shop-edit-lines">
            {lines.map((line, index) => (
              <li key={`${line.productId}|${line.size}|${line.color}`}>
                <span>{line.name}{(line.size || line.color) && ` (${[line.size, line.color].filter(Boolean).join(" · ")})`} · {money(line.price)}</span>
                <span className="sf-qty" role="group" aria-label={`الكمية: ${line.name}`}>
                  <button type="button" aria-label="إنقاص" onClick={() => setLines((current) => current.map((item, i) => (i === index ? { ...item, quantity: Math.max(1, item.quantity - 1) } : item)))}>−</button>
                  <span>{line.quantity}</span>
                  <button type="button" aria-label="زيادة" onClick={() => setLines((current) => current.map((item, i) => (i === index ? { ...item, quantity: Math.min(20, item.quantity + 1) } : item)))}>+</button>
                </span>
                <button type="button" className="neutral-link shop-remove" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>حذف</button>
              </li>
            ))}
          </ul>
          <div className="shop-add-line">
            <select aria-label="إضافة منتج" value={adding.productId} onChange={(event) => setAdding({ productId: event.target.value, size: "", color: "", quantity: "1" })}>
              <option value="">إضافة منتج…</option>
              {products.map((product) => (
                <option key={product.id} value={product.id} disabled={product.soldOut}>{product.name} · {money(product.price)}{product.soldOut ? " (نفدت الكمية)" : product.stock !== null ? ` (المتاح ${product.stock})` : ""}</option>
              ))}
            </select>
            {picked && picked.sizes.length > 0 && (
              <select aria-label="المقاس" value={adding.size} onChange={(event) => setAdding((current) => ({ ...current, size: event.target.value }))}>
                <option value="">المقاس</option>
                {picked.sizes.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            )}
            {picked && picked.colors.length > 0 && (
              <select aria-label="اللون" value={adding.color} onChange={(event) => setAdding((current) => ({ ...current, color: event.target.value }))}>
                <option value="">اللون</option>
                {picked.colors.map((color) => <option key={color} value={color}>{color}</option>)}
              </select>
            )}
            {picked && <input aria-label="الكمية" type="number" min={1} max={20} value={adding.quantity} onChange={(event) => setAdding((current) => ({ ...current, quantity: event.target.value }))} />}
            {picked && <button type="button" className="platform-secondary" onClick={add}>إضافة</button>}
          </div>
        </fieldset>
        <div className="shop-row">
          <label>الاسم<input required value={customer.name} onChange={setField("name")} /></label>
          <label>رقم الموبايل<input required dir="ltr" inputMode="tel" value={customer.phone} onChange={setField("phone")} /></label>
          <label>
            المحافظة
            <select required value={customer.governorate} onChange={setField("governorate")}>
              <option value="">اختر المحافظة</option>
              {governorates.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>المدينة / المنطقة<input required value={customer.area} onChange={setField("area")} /></label>
        </div>
        <label>العنوان بالتفصيل<textarea required rows={2} value={customer.address} onChange={setField("address")} /></label>
        <label>ملاحظات العميل<input value={customer.notes} onChange={setField("notes")} /></label>
        <div className="shop-row">
          <label>
            سعر التوصيل (ج.م)
            <input type="number" min={0} step={1} value={fee} onChange={(event) => setFee(event.target.value)} />
            <small className="neutral-muted">اتركه فارغًا إذا لم يُحدد بعد.</small>
          </label>
          <label>
            ملاحظة داخلية
            <input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
            <small className="neutral-muted">لا تظهر للعميل.</small>
          </label>
        </div>
        <p className="shop-order-total"><span>المنتجات: {money(subtotal)}</span><strong>الإجمالي: {money(subtotal + (Number(fee) || 0))}</strong></p>
        {error && <p className="neutral-error" role="alert">{error}</p>}
        <div className="platform-actions">
          <button type="submit" className="neutral-button" disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ التعديل"}</button>
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>إلغاء</button>
        </div>
      </form>
    </dialog>
  );
}
