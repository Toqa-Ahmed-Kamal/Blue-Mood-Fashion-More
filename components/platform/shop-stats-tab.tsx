"use client";

// Charts of a store other than Blue Mood: visits, orders and sales per day, where visitors came from, and the
// most viewed products (dashboard tab "الإحصائيات").
import { useCallback, useEffect, useState } from "react";

import { money, presetRange, send } from "@/components/platform/shop-admin-common";
import type { VisitsReport } from "@/lib/shop-visits";

type Report = Omit<VisitsReport, "products"> & { products: { productId: string; name: string; views: number }[] };
type Metric = "visits" | "orders" | "sales";
const METRICS: { id: Metric; label: string }[] = [
  { id: "visits", label: "الزيارات" },
  { id: "orders", label: "الطلبات" },
  { id: "sales", label: "المبيعات" },
];

const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" });

/** Bars for one value per day (SVG, scales to the card). */
function DayBars({ days, metric }: { days: Report["days"]; metric: Metric }) {
  const values = days.map((day) => day[metric]);
  const top = Math.max(1, ...values);
  const width = 640;
  const height = 180;
  const step = width / Math.max(1, days.length);
  const bar = Math.max(2, step * 0.7);
  const label = (value: number) => (metric === "sales" ? money(value) : String(value));
  return (
    <figure className="shop-chart">
      <svg viewBox={`0 0 ${width} ${height + 24}`} role="img" aria-label={`${METRICS.find((item) => item.id === metric)?.label} لكل يوم`} preserveAspectRatio="none">
        {days.map((day, index) => {
          const h = (day[metric] / top) * height;
          // Days run right to left like the page.
          const x = width - (index + 1) * step + (step - bar) / 2;
          return (
            <g key={day.day}>
              <rect x={x} y={height - h} width={bar} height={Math.max(h, day[metric] ? 1 : 0)} rx={2} className="shop-chart-bar">
                <title>{`${shortDay(day.day)}: ${label(day[metric])}`}</title>
              </rect>
              {(days.length <= 14 || index % Math.ceil(days.length / 10) === 0) && (
                <text x={x + bar / 2} y={height + 16} textAnchor="middle" className="shop-chart-label">{shortDay(day.day)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="neutral-muted">أعلى يوم: {label(top === 1 && values.every((value) => value === 0) ? 0 : top)}</figcaption>
    </figure>
  );
}

function ShareBars({ rows }: { rows: { name: string; value: number }[] }) {
  const top = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="shop-share">
      {rows.map((row) => (
        <li key={row.name}>
          <span>{row.name}</span>
          <span className="shop-share-bar"><span style={{ width: `${(row.value / top) * 100}%` }} /></span>
          <strong>{row.value}</strong>
        </li>
      ))}
    </ul>
  );
}

export function StatsTab() {
  const [range, setRange] = useState(() => presetRange("30"));
  const [report, setReport] = useState<Report | null>(null);
  const [metric, setMetric] = useState<Metric>("visits");
  const [error, setError] = useState("");

  const load = useCallback(async (from: string, to: string) => {
    setError("");
    const result = await send<{ report: Report }>(`/api/admin/shop/stats?from=${from}&to=${to}`, "GET");
    if (result.ok) setReport(result.data.report);
    else setError(result.message);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(range.from, range.to);
  }, [load, range]);

  return (
    <section className="shop-section">
      <div className="platform-toolbar">
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("30"))}>آخر 30 يوم</button>
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("this"))}>الشهر ده</button>
        <button type="button" className="platform-secondary" onClick={() => setRange(presetRange("last"))}>الشهر اللي فات</button>
        <label>من <input type="date" value={range.from} onChange={(event) => event.target.value && setRange((current) => ({ ...current, from: event.target.value }))} /></label>
        <label>لـ <input type="date" value={range.to} onChange={(event) => event.target.value && setRange((current) => ({ ...current, to: event.target.value }))} /></label>
      </div>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {!report && !error && <p className="neutral-muted shop-empty">جارٍ التحميل…</p>}
      {report && (
        <>
          <div className="shop-kpis">
            <div><span>الزيارات</span><strong>{report.totals.visits}</strong></div>
            <div><span>زوار مختلفين (تقريبًا)</span><strong>{report.totals.visitors}</strong></div>
            <div><span>فتحوا السلة</span><strong>{report.totals.carts}</strong></div>
            <div><span>الطلبات</span><strong>{report.totals.orders}</strong></div>
            <div><span>نسبة الطلب من الزيارات</span><strong>{report.totals.conversion}%</strong></div>
            <div><span>المبيعات (من غير الشحن)</span><strong>{money(report.totals.sales)}</strong></div>
          </div>
          <div className="platform-card">
            <div className="shop-chart-head">
              <h2>كل يوم</h2>
              <div role="group" aria-label="اختاري الرقم" className="shop-chart-switch">
                {METRICS.map((item) => (
                  <button key={item.id} type="button" aria-pressed={metric === item.id} className={metric === item.id ? "active" : ""} onClick={() => setMetric(item.id)}>{item.label}</button>
                ))}
              </div>
            </div>
            <DayBars days={report.days} metric={metric} />
            <p className="neutral-muted shop-money-note">الزيارات بتتحسب من يوم ما الخاصية دي اشتغلت. الطلبات الملغية مش محسوبة في الطلبات ولا المبيعات.</p>
          </div>
          <div className="platform-grid">
            <div className="platform-card">
              <h2>جايين منين</h2>
              {report.sources.length === 0 ? <p className="neutral-muted">لسه مفيش زيارات في الفترة دي.</p> : <ShareBars rows={report.sources.map((row) => ({ name: row.label, value: row.visits }))} />}
            </div>
            <div className="platform-card">
              <h2>أكتر منتجات اتشافت</h2>
              {report.products.length === 0 ? <p className="neutral-muted">لسه محدش فتح صفحة منتج في الفترة دي.</p> : <ShareBars rows={report.products.map((row) => ({ name: row.name, value: row.views }))} />}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
