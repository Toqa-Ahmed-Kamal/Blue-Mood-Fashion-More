"use client";

// "أسماء وأرقام العملاء": every order as one line, customer name and phone only (newest first), with a search and a
// copy button. Same permission as the orders ("الأوردرات"); the data comes from the all-orders API.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, RefreshCw, Search } from "lucide-react";

import type { UnifiedOrder } from "@/lib/all-orders";

type Row = { orderId: string; name: string; phone: string };

const digits = (value: string) => value.replace(/\D/g, "");

export function ContactsTab() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [missing, setMissing] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/all-orders", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) throw new Error(result?.error?.message ?? "مقدرناش نحمل الأوردرات.");
      const orders = (result.orders as UnifiedOrder[]).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
      const known = orders.filter((order) => order.hasCustomer && (order.customerName || order.phone));
      setRows(known.map((order) => ({ orderId: order.orderId, name: order.customerName, phone: order.phone })));
      setMissing(orders.length - known.length);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحمل الأوردرات.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // Loading the list when the tab opens is the intended side effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text || !rows) return rows ?? [];
    const number = digits(text);
    return rows.filter((row) => row.name.toLowerCase().includes(text) || (number !== "" && digits(row.phone).includes(number)));
  }, [rows, query]);

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(shown.map((row) => `${row.name}\t${row.phone}`).join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("المتصفح منع النسخ. حدّدي الجدول وانسخيه بإيدك.");
    }
  }

  return (
    <section className="admin-panel contacts-tab" dir="rtl">
      <header className="admin-panel-head">
        <div>
          <h2>أسماء وأرقام العملاء</h2>
          <p className="admin-muted">كل أوردر في سطر: اسم العميلة ورقمها بس، الأحدث الأول.</p>
        </div>
        <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} /></button>
      </header>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {!rows && !error && <p className="admin-muted">جاري التحميل…</p>}
      {rows && (
        <>
          <div className="admin-filters">
            <label className="contacts-search">
              <Search size={16} aria-hidden />
              <input type="search" value={query} placeholder="دوري بالاسم أو الرقم" aria-label="بحث بالاسم أو الرقم" onChange={(event) => setQuery(event.target.value)} />
            </label>
            <span className="admin-muted">{shown.length} أوردر</span>
            <button type="button" className="admin-chip" disabled={shown.length === 0} onClick={() => void copyAll()}><Copy size={14} /> {copied ? "اتنسخ ✓" : "نسخ الأسماء والأرقام"}</button>
          </div>
          {shown.length === 0 ? <p className="admin-muted empty">{rows.length === 0 ? "مفيش أوردرات فيها اسم أو رقم." : "مفيش نتيجة للبحث ده."}</p> : (
            <div className="admin-table-wrap">
              <table className="admin-table contacts-table">
                <thead><tr><th>#</th><th>الاسم</th><th>الرقم</th></tr></thead>
                <tbody>
                  {shown.map((row, index) => (
                    <tr key={row.orderId}>
                      <td className="admin-muted">{index + 1}</td>
                      <td>{row.name || "—"}</td>
                      <td>{row.phone ? <a href={`tel:${digits(row.phone)}`} dir="ltr">{row.phone}</a> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {missing > 0 && <p className="admin-muted small">{missing} أوردر من غير اسم ولا رقم مش ظاهرين هنا.</p>}
        </>
      )}
    </section>
  );
}
