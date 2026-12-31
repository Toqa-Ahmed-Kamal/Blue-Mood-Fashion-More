"use client";

// "الجرد": every product as a card (big photo, name), a box for the pieces counted and a confirm button.
// Each confirm saves a count (lib/stock-count.ts → the stock follows that number). A person with only "الجرد"
// sees this page alone: no stock numbers, orders or money, only the last count of each product.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Search } from "lucide-react";

import { catalog, categoryInfo, categoryOrder, type CatalogProduct } from "@/lib/site-data";

type LastCount = { quantity: number; at: string };

const cairoTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fold = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();

export function StockCountTab() {
  const router = useRouter();
  const [counts, setCounts] = useState<Record<string, LastCount> | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch("/api/admin/inventory/count", { cache: "no-store" });
        if (response.status === 401) return router.replace("/admin/login");
        const result = await response.json().catch(() => null);
        if (!alive) return;
        if (!response.ok || !result?.success) return setError(result?.error?.message ?? "مقدرناش نحمل الجرد.");
        setCounts(result.counts ?? {});
      } catch {
        if (alive) setError("مفيش اتصال. جرب تاني.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [router]);

  // Every product still in the dashboard (a deleted one is gone), by section, in the store's order.
  const sections = useMemo(() => {
    const key = fold(query);
    return categoryOrder
      .map((category) => ({
        category,
        label: categoryInfo[category].label,
        products: catalog.filter((product) => product.category === category && !product.removed && (!key || fold(product.name).includes(key))),
      }))
      .filter((section) => section.products.length > 0);
  }, [query]);
  const total = sections.reduce((sum, section) => sum + section.products.length, 0);
  const counted = counts ? sections.reduce((sum, section) => sum + section.products.filter((product) => counts[product.id]).length, 0) : 0;

  return (
    <section className="admin-panel stock-count" aria-labelledby="stock-count-title">
      <div className="admin-panel-head">
        <div>
          <h2 id="stock-count-title">الجرد</h2>
          <p className="admin-muted">اكتب كام قطعة موجودة فعلًا من كل منتج ودوس &quot;تأكيد&quot;. المخزون بيتظبط على العدد ده من دلوقتي.</p>
        </div>
        {counts && <span className="admin-muted small">{counted} من {total} منتج اتجردوا قبل كده</span>}
      </div>
      <label className="stock-count-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="دوّر على منتج بالاسم" aria-label="دوّر على منتج" />
      </label>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {!counts && !error && <p className="admin-muted">جاري التحميل…</p>}
      {counts && total === 0 && <p className="admin-muted">مفيش منتج بالاسم ده.</p>}
      {counts && sections.map((section) => (
        <section key={section.category} className="stock-count-section" aria-label={section.label}>
          <h3>{section.label} <small className="admin-muted">({section.products.length})</small></h3>
          <div className="stock-count-grid">
            {section.products.map((product) => (
              <CountCard key={product.id} product={product} last={counts[product.id] ?? null} onSaved={(count) => setCounts((current) => ({ ...(current ?? {}), [product.id]: count }))} />
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}

function CountCard({ product, last, onSaved }: { product: CatalogProduct; last: LastCount | null; onSaved: (count: LastCount) => void }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const inputId = `count-${product.id}`;

  async function save(event: FormEvent) {
    event.preventDefault();
    const text = value.trim();
    if (!/^\d+$/.test(text)) return setMessage({ ok: false, text: "اكتب عدد القطع (رقم صحيح، صفر أو أكتر)." });
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/inventory/count", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: product.id, quantity: Number(text) }) });
      if (response.status === 401) return router.replace("/admin/login");
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) return setMessage({ ok: false, text: result?.error?.message ?? "مقدرناش نحفظ. جرب تاني." });
      onSaved({ quantity: result.count.quantity, at: result.count.at });
      setValue("");
      setMessage({ ok: true, text: `اتحفظ: ${result.count.quantity} قطعة` });
    } catch {
      setMessage({ ok: false, text: "مفيش اتصال. جرب تاني." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={`stock-count-card${last ? " counted" : ""}`} onSubmit={(event) => void save(event)}>
      <div className="stock-count-photo">
        {/* eslint-disable-next-line @next/next/no-img-element -- product photo, shown as it is */}
        {product.image ? <img src={product.image} alt={product.imageAlt || product.name} loading="lazy" /> : <span className="missing" aria-hidden="true">؟</span>}
        {product.hidden && <span className="stock-count-tag">مش ظاهر في الموقع</span>}
      </div>
      <label className="stock-count-name" htmlFor={inputId}>{product.name}</label>
      <small className="admin-muted stock-count-last">{last ? `آخر جرد: ${last.quantity} قطعة · ${cairoTime(last.at)}` : "لسه متجردش"}</small>
      <div className="stock-count-row">
        <input id={inputId} type="number" inputMode="numeric" min={0} step={1} value={value} placeholder="عدد القطع" onChange={(event) => { setValue(event.target.value); setMessage(null); }} disabled={saving} />
        <button type="submit" className="admin-primary" disabled={saving || value.trim() === ""}>{saving ? "بيحفظ…" : "تأكيد"}</button>
      </div>
      {message && <p className={message.ok ? "stock-count-ok" : "admin-error small"} role={message.ok ? "status" : "alert"}>{message.ok && <CheckCircle2 size={15} aria-hidden="true" />} {message.text}</p>}
    </form>
  );
}
