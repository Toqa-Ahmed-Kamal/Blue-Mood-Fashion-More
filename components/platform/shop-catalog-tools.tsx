"use client";

// Product order, stock log and pricing calculator of a store other than Blue Mood (its dashboard).
import { useEffect, useRef, useState } from "react";

import { money, orderDate, send } from "@/components/platform/shop-admin-common";
import type { ShopCategory, ShopProduct } from "@/lib/shop";
import { pricingRows } from "@/lib/shop-pricing";

// ── Product order ────────────────────────────────────────────────────────────

/** Puts the products of one section (or all) in the order they show on the store's pages. */
export function ProductOrderDialog({ products, categories, onClose, onSaved }: { products: ShopProduct[]; categories: ShopCategory[]; onClose: () => void; onSaved: (products: ShopProduct[]) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState(categories[0]?.id ?? "");
  const [ids, setIds] = useState<string[]>(() => products.filter((product) => !categories[0] || product.categoryId === categories[0].id).map((product) => product.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const byId = new Map(products.map((product) => [product.id, product]));

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  function pick(id: string) {
    setSection(id);
    setSaved(false);
    setIds(products.filter((product) => (id === "" ? true : id === "none" ? !categories.some((category) => category.id === product.categoryId) : product.categoryId === id)).map((product) => product.id));
  }

  function move(index: number, by: number) {
    const to = index + by;
    if (to < 0 || to >= ids.length) return;
    setSaved(false);
    setIds((current) => {
      const next = [...current];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setError("");
    const result = await send<{ products: ShopProduct[] }>("/api/admin/shop/products/order", "PUT", { ids });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSaved(true);
    onSaved(result.data.products);
  }

  return (
    <dialog ref={ref} className="shop-dialog" onClose={(event) => event.target === event.currentTarget && onClose()} aria-labelledby="shop-order-title">
      <div className="neutral-form">
        <h2 id="shop-order-title">ترتيب المنتجات</h2>
        <p className="neutral-muted">رتّبي المنتجات بالأسهم زي ما تحبي تظهر في المتجر، وبعدين احفظي. المنتجات الجديدة اللي هتضيفيها بعد كده بتظهر الأول لحد ما ترتبيها.</p>
        <label>
          القسم
          <select value={section} onChange={(event) => pick(event.target.value)}>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            <option value="none">بدون قسم</option>
            <option value="">كل المنتجات</option>
          </select>
        </label>
        {ids.length === 0 ? (
          <p className="neutral-muted">مفيش منتجات في القسم ده.</p>
        ) : (
          <ol className="shop-order-list">
            {ids.map((id, index) => (
              <li key={id}>
                <span className="shop-order-place">{index + 1}</span>
                <span className="shop-order-name">{byId.get(id)?.name ?? id}{byId.get(id)?.hidden ? " (مخفي)" : ""}</span>
                <button type="button" className="platform-secondary" disabled={index === 0} aria-label="لفوق" onClick={() => move(index, -1)}>↑</button>
                <button type="button" className="platform-secondary" disabled={index === ids.length - 1} aria-label="لتحت" onClick={() => move(index, 1)}>↓</button>
              </li>
            ))}
          </ol>
        )}
        {error && <p className="neutral-error" role="alert">{error}</p>}
        {saved && <p className="shop-saved" role="status">اتحفظ الترتيب.</p>}
        <div className="platform-actions">
          <button type="button" className="neutral-button" disabled={busy || ids.length < 2} onClick={() => void save()}>{busy ? "جارٍ الحفظ…" : "حفظ الترتيب"}</button>
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>قفل</button>
        </div>
      </div>
    </dialog>
  );
}

// ── Stock log ────────────────────────────────────────────────────────────────

type Move = { at: string; productId: string; name: string; change: number; after: number | null; label: string; ref: string; by: string };

/** Every change to a counted product's pieces: orders, cancels, returns, edits and counts by hand. */
export function StockLogDialog({ products, onClose }: { products: ShopProduct[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [productId, setProductId] = useState("");
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  useEffect(() => {
    let stopped = false;
    void send<{ moves: Move[] }>(`/api/admin/shop/stock-log${productId ? `?productId=${productId}` : ""}`, "GET").then((result) => {
      if (stopped) return;
      if (result.ok) {
        setError("");
        setMoves(result.data.moves);
      } else setError(result.message);
    });
    return () => {
      stopped = true;
    };
  }, [productId]);

  const counted = products.filter((product) => product.stock !== null);

  return (
    <dialog ref={ref} className="shop-dialog shop-dialog-wide" onClose={(event) => event.target === event.currentTarget && onClose()} aria-labelledby="shop-stock-title">
      <div className="neutral-form">
        <h2 id="shop-stock-title">سجل المخزون</h2>
        <p className="neutral-muted">كل حركة في عدد القطع من دلوقتي ورايح: أوردر جديد، إلغاء، مرتجع، تعديل أوردر، أو عدد اتغيّر بإيدك. بيظهر بس للمنتجات اللي عددها متسجل.</p>
        <label>
          المنتج
          <select value={productId} onChange={(event) => setProductId(event.target.value)}>
            <option value="">كل المنتجات</option>
            {counted.map((product) => <option key={product.id} value={product.id}>{product.name} (فاضل {product.stock})</option>)}
          </select>
        </label>
        {error && <p className="neutral-error" role="alert">{error}</p>}
        {!moves && !error && <p className="neutral-muted">جارٍ التحميل…</p>}
        {moves && moves.length === 0 && <p className="neutral-muted">مفيش حركات متسجلة لسه.</p>}
        {moves && moves.length > 0 && (
          <div className="shop-table-wrap">
            <table className="shop-table">
              <thead><tr><th>الوقت</th><th>المنتج</th><th>التغيير</th><th>فاضل</th><th>السبب</th></tr></thead>
              <tbody>
                {moves.map((move, index) => (
                  <tr key={`${move.at}-${move.productId}-${index}`}>
                    <td>{orderDate(move.at)}</td>
                    <td>{move.name}</td>
                    <td className={move.change < 0 ? "shop-minus" : "shop-plus"}>{move.change > 0 ? `+${move.change}` : move.change}</td>
                    <td>{move.after ?? "—"}</td>
                    <td>{move.label}{move.ref && ` · أوردر #${move.ref}`}{move.by && <small className="neutral-muted"> · {move.by}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="platform-actions">
          <button type="button" className="platform-secondary" onClick={() => ref.current?.close()}>قفل</button>
        </div>
      </div>
    </dialog>
  );
}

// ── Pricing calculator ───────────────────────────────────────────────────────

export type PricingProduct = { id: string; name: string; cost: number | null; price: number; hidden: boolean };

/** What one piece really costs with its share of the period's expenses, and the price for the wanted profit. */
export function PricingCalculator({ products, expenses: periodExpenses, soldPieces }: { products: PricingProduct[]; expenses: number; soldPieces: number }) {
  const [expenses, setExpenses] = useState(String(periodExpenses || ""));
  const [pieces, setPieces] = useState(String(soldPieces || ""));
  const [percent, setPercent] = useState("30");
  const [onlyLow, setOnlyLow] = useState(false);
  const input = { expenses: Number(expenses) || 0, pieces: Math.max(0, Math.round(Number(pieces) || 0)), profitPercent: Number(percent) || 0 };
  const rows = pricingRows(products, input).filter((row) => !onlyLow || row.profitPercent < input.profitPercent);
  const missing = products.filter((product) => !product.hidden && product.cost === null).length;
  const share = input.pieces > 0 ? input.expenses / input.pieces : 0;

  return (
    <div className="platform-card">
      <h2>حاسبة التسعير والهامش</h2>
      <div className="shop-calc-inputs">
        <label>المصروفات اللي هتتوزع (ج.م)<input type="number" min={0} value={expenses} onChange={(event) => setExpenses(event.target.value)} /></label>
        <label>على كام قطعة؟<input type="number" min={0} value={pieces} onChange={(event) => setPieces(event.target.value)} /></label>
        <label>هامش الربح اللي عايزاه (%)<input type="number" min={0} value={percent} onChange={(event) => setPercent(event.target.value)} /></label>
        <div className="shop-calc-share"><span>كل قطعة بتشيل من المصروفات</span><strong>{money(Math.round(share * 100) / 100)}</strong></div>
      </div>
      <p className="neutral-muted">
        المصروفات والقطع متعبّية من الفترة المختارة فوق ({money(periodExpenses)} مصروفات، {soldPieces} قطعة اتباعت)، وتقدري تغيّريهم. الهامش محسوب على التكلفة الكاملة للقطعة (التكلفة + نصيبها من المصروفات)، والسعر المقترح مقرّب لأقرب ٥ ج.م لفوق. الحاسبة للتخطيط بس ومش بتغيّر أي سعر.
      </p>
      <label className="shop-check"><input type="checkbox" checked={onlyLow} onChange={(event) => setOnlyLow(event.target.checked)} /> اعرضي بس المنتجات اللي هامشها أقل من {input.profitPercent}%</label>
      {rows.length === 0 ? (
        <p className="neutral-muted">{missing > 0 ? "سجّلي تكلفة القطعة في المنتجات علشان الحاسبة تشتغل." : "مفيش منتجات بالاختيار ده."}</p>
      ) : (
        <div className="shop-table-wrap">
          <table className="shop-table">
            <thead><tr><th>المنتج</th><th>التكلفة</th><th>نصيبها من المصروفات</th><th>التكلفة الكاملة</th><th>السعر الحالي</th><th>المكسب في القطعة</th><th>السعر المقترح ({input.profitPercent}%)</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.productId}>
                  <td>{row.name}</td>
                  <td>{money(row.cost)}</td>
                  <td>{money(row.expenseShare)}</td>
                  <td><strong>{money(row.fullCost)}</strong></td>
                  <td>{money(row.price)}</td>
                  <td className={row.profit < 0 ? "shop-minus" : row.profitPercent < input.profitPercent ? "shop-warn" : "shop-plus"}>{money(row.profit)} · {row.profitPercent}%</td>
                  <td><strong>{money(row.suggestedPrice)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing > 0 && rows.length > 0 && <p className="neutral-muted">{missing} منتج لسه مالوش تكلفة ومش ظاهر في الحاسبة.</p>}
    </div>
  );
}
