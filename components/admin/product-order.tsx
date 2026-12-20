"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, GripVertical, RefreshCw, RotateCcw, Save } from "lucide-react";

import { orderableCategories } from "@/lib/product-order";
import { catalog, categoryInfo, isSoldOut, type CatalogCategory, type CatalogProduct, type ProductOrder } from "@/lib/site-data";

function useOrderApi() {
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

/** The section's products the owner can place: shown and hidden ones, not deleted or waiting for approval. */
const productsOf = (category: CatalogCategory) => catalog.filter((product) => product.category === category && !product.removed && !product.pending);

/** The section in its saved order, the way the store shows it: products not in the saved list come first. */
function arrange(category: CatalogCategory, saved: string[] | undefined) {
  const products = productsOf(category);
  if (!saved || saved.length === 0) return products;
  const rank = new Map(saved.map((id, index) => [id, index]));
  return products
    .map((product, index) => ({ product, index, rank: rank.get(product.id) ?? -1 }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.product);
}

/** "ترتيب المنتجات": the owner picks which products come first in each store section, and their order. */
export function ProductOrderTab() {
  const api = useOrderApi();
  const [order, setOrder] = useState<ProductOrder | null>(null);
  const [category, setCategory] = useState<CatalogCategory>(orderableCategories.includes("winter-pajamas") ? "winter-pajamas" : orderableCategories[0]);
  const [list, setList] = useState<CatalogProduct[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [dragged, setDragged] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOrder((await api("/api/admin/product-order")).order ?? {});
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نجيب الترتيب.");
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    // Loading the saved order when the section opens is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    if (!order) return;
    // The list follows the saved order whenever the section or the saved order changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setList(arrange(category, order[category]));
    setDirty(false);
  }, [order, category]);

  const saved = order?.[category];
  const savedIds = useMemo(() => new Set(saved ?? []), [saved]);

  function chooseCategory(next: CatalogCategory) {
    if (next === category) return;
    if (dirty && !window.confirm("في ترتيب متغير ومتحفظش. تسيبيه وتروحي للقسم التاني؟")) return;
    setNote("");
    setError("");
    setCategory(next);
  }

  function moveTo(from: number, to: number) {
    const target = Math.max(0, Math.min(list.length - 1, to));
    if (from === target) return;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(target, 0, item);
    setList(next);
    setDirty(true);
    setNote("");
  }

  async function save(ids: string[], done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await api("/api/admin/product-order", { method: "PUT", body: JSON.stringify({ category, ids }) });
      setOrder((current) => {
        const next = { ...current };
        if (ids.length === 0) delete next[category];
        else next[category] = ids;
        return next;
      });
      setNote(done);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  const shownCount = list.filter((product) => !product.hidden).length;
  return (
    <section className="admin-panel product-order" id="product-order">
      <div className="admin-panel-head">
        <h2>ترتيب المنتجات</h2>
        <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} className={loading ? "spin" : undefined} /></button>
      </div>
      <p className="admin-muted small">
        اختاري القسم، وحركي المنتجات بالأسهم أو اكتبي رقم المكان أو اسحبيها بالماوس، وبعدين دوسي &quot;حفظ الترتيب&quot;. الموقع بيمشي على الترتيب ده خلال ثواني.
        المنتج اللي نفذت كميته بيفضل في آخر القسم على الموقع لحد ما يرجع، والمنتج الجديد اللي لسه ماترتبش بيظهر في أول القسم لحد ما تحطيه في مكانه.
      </p>

      <div className="admin-order-filters" role="tablist" aria-label="القسم">
        {orderableCategories.map((item) => (
          <button key={item} type="button" role="tab" aria-selected={item === category} className={`admin-filter-chip${item === category ? " active" : ""}`} onClick={() => chooseCategory(item)}>
            {categoryInfo[item].label} <span>{productsOf(item).filter((product) => !product.hidden).length}</span>
          </button>
        ))}
      </div>

      {error && <p className="admin-error" role="alert">{error}</p>}
      {note && <p className="admin-note" role="status">{note}</p>}

      <div className="product-order-bar">
        <span className="admin-muted small">{categoryInfo[category].label}: {shownCount} ظاهر على الموقع{list.length > shownCount ? ` · ${list.length - shownCount} مخفي` : ""}{saved ? "" : " · لسه على الترتيب الأصلي"}</span>
        <div className="product-order-actions">
          <button type="button" className="admin-primary" disabled={!dirty || busy || !order} onClick={() => void save(list.map((product) => product.id), "اتحفظ الترتيب. الموقع هيتحدث خلال ثواني.")}><Save size={15} /> حفظ الترتيب</button>
          {dirty && <button type="button" className="admin-chip" disabled={busy} onClick={() => { setList(arrange(category, saved)); setDirty(false); }}>إلغاء التغيير</button>}
          {saved && !dirty && <button type="button" className="admin-chip" disabled={busy} onClick={() => { if (window.confirm("ترجعي القسم ده للترتيب الأصلي؟")) void save([], "رجع القسم للترتيب الأصلي."); }}><RotateCcw size={14} /> الترتيب الأصلي</button>}
        </div>
      </div>

      {order === null ? <p className="admin-muted">جاري التحميل…</p> : list.length === 0 ? <p className="admin-muted">مفيش منتجات في القسم ده.</p> : (
        <ol className="product-order-list">
          {list.map((product, index) => (
            <li
              key={product.id}
              className={`${product.hidden ? "is-hidden" : ""}${dragged === product.id ? " is-dragged" : ""}`}
              draggable={!busy}
              onDragStart={(event) => { setDragged(product.id); event.dataTransfer.effectAllowed = "move"; }}
              onDragEnd={() => setDragged(null)}
              onDragOver={(event) => { if (dragged) event.preventDefault(); }}
              onDrop={(event) => {
                event.preventDefault();
                const from = list.findIndex((item) => item.id === dragged);
                if (from !== -1) moveTo(from, index);
                setDragged(null);
              }}
            >
              <GripVertical size={16} className="product-order-grip" aria-hidden="true" />
              <input
                className="product-order-pos"
                type="number"
                min={1}
                max={list.length}
                defaultValue={index + 1}
                key={`${product.id}-${index}`}
                aria-label={`مكان ${product.name}`}
                disabled={busy}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                onBlur={(event) => {
                  const wanted = Number(event.currentTarget.value);
                  if (Number.isInteger(wanted) && wanted >= 1) moveTo(index, wanted - 1);
                  else event.currentTarget.value = String(index + 1);
                }}
              />
              {/* eslint-disable-next-line @next/next/no-img-element -- small thumbnail of the store's own photo */}
              <img src={product.image} alt="" loading="lazy" className="product-order-thumb" />
              <span className="product-order-name">
                {product.name}
                <span className="product-order-flags">
                  {product.hidden && <span className="product-order-flag muted">مخفي</span>}
                  {isSoldOut(product.id) && <span className="product-order-flag warn">نفذ</span>}
                  {saved && !savedIds.has(product.id) && <span className="product-order-flag new">جديد</span>}
                </span>
              </span>
              <span className="product-order-moves">
                <button type="button" className="admin-chip" disabled={busy || index === 0} onClick={() => moveTo(index, 0)} aria-label="لأول القسم" title="لأول القسم"><ArrowUpToLine size={14} /></button>
                <button type="button" className="admin-chip" disabled={busy || index === 0} onClick={() => moveTo(index, index - 1)} aria-label="لفوق" title="لفوق"><ArrowUp size={14} /></button>
                <button type="button" className="admin-chip" disabled={busy || index === list.length - 1} onClick={() => moveTo(index, index + 1)} aria-label="لتحت" title="لتحت"><ArrowDown size={14} /></button>
                <button type="button" className="admin-chip" disabled={busy || index === list.length - 1} onClick={() => moveTo(index, list.length - 1)} aria-label="لآخر القسم" title="لآخر القسم"><ArrowDownToLine size={14} /></button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
