"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Undo2, X } from "lucide-react";

import type { UnifiedOrder } from "@/lib/all-orders";
import { formatEGP } from "@/lib/format";
import { RETURN_OUTCOMES, RETURN_STATES, RETURN_VIAS, isReturnOutcome, isReturnState, isReturnVia, netReturned, returnDifference, returnStateLabel, returnedAmount, returnedByModel, returnedPieces, swapLines, type PieceReturn, type ReturnOutcome, type ReturnState, type ReturnVia } from "@/lib/order-returns";
import { catalog, categoryInfo, categoryOrder, findProduct, priceOf } from "@/lib/site-data";

const cairoTime = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" }) : "—");
const piecesText = (count: number) => (count === 1 ? "قطعة" : count === 2 ? "قطعتين" : `${count} قطع`);

/** Ordered pieces per product (an order can list the same product on two lines). */
function orderedPieces(order: Pick<UnifiedOrder, "products">) {
  const map = new Map<string, { name: string; quantity: number; unitPrice: number | null }>();
  for (const line of order.products) {
    const before = map.get(line.modelId);
    map.set(line.modelId, { name: before?.name ?? line.name, quantity: (before?.quantity ?? 0) + line.quantity, unitPrice: before?.unitPrice ?? line.unitPrice });
  }
  return map;
}

/** On the order card: what she ordered, what she kept, and every piece she gave back with where it is now. */
export function ReturnsBox({ order }: { order: UnifiedOrder }) {
  if (order.returns.length === 0) return null;
  const ordered = order.products.reduce((sum, line) => sum + line.quantity, 0);
  const back = returnedPieces(order.returns);
  const names = orderedPieces(order);
  const swappedPieces = swapLines(order.returns).reduce((sum, line) => sum + line.quantity, 0);
  return (
    <section className="order-returns" aria-label="قطع رجعت">
      <h4><Undo2 size={15} aria-hidden="true" /> مرتجع جزئي</h4>
      <p className="order-returns-story">طلبت {piecesText(ordered)} · خدت {piecesText(Math.max(0, ordered - back))} · رجّعت {piecesText(back)}{swappedPieces > 0 && <> · خدت بدلها {piecesText(swappedPieces)}</>}</p>
      <ul>
        {order.returns.map((item) => (
          <li key={item.id} className={`state-${item.state}`}>
            <strong>{names.get(item.modelId)?.name ?? item.modelId}</strong>
            <span>× {item.quantity}</span>
            <span className={`order-return-state ${item.state}`} title={`من ${cairoTime(item.stateAt)}`}>{returnStateLabel(item.state, true)}</span>
            <span className="price">− {formatEGP(item.amount)}</span>
            <small className="admin-muted">اتسجل {cairoTime(item.at)}{item.note && ` · ${item.note}`}</small>
            <ReturnOutcomeNote item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What she got for the piece (refund / another piece) and the money difference, with who handled it. */
function ReturnOutcomeNote({ item }: { item: PieceReturn }) {
  const difference = returnDifference(item);
  const via = item.via === "me" ? "انتي مباشرة" : "عن طريق شركة الشحن";
  const money = difference > 0 ? <>العميلة دفعت فرق <strong className="admin-positive">{formatEGP(difference)}</strong></> : difference < 0 ? <>رجعلها <strong className="admin-negative">{formatEGP(-difference)}</strong></> : <>من غير فرق فلوس</>;
  return (
    <p className="order-return-outcome">
      {item.outcome === "exchange" && item.swap
        ? <>استبدلتها بـ <strong>{findProduct(item.swap.modelId)?.name ?? item.swap.modelId}</strong> × {item.swap.quantity} ({formatEGP(item.swap.price)}) · </>
        : <>رجّعتلها فلوسها · </>}
      {money}{difference !== 0 && <> · {via}</>}
    </p>
  );
}

type Draft = { key: number; id: string; modelId: string; quantity: string; amount: string; state: ReturnState; note: string; auto: boolean; outcome: ReturnOutcome; via: ReturnVia; swapModel: string; swapQuantity: string; swapPrice: string; swapAuto: boolean };

const swapPriceOf = (modelId: string, quantity: string) => {
  const product = findProduct(modelId);
  const price = product ? priceOf(product) : null;
  const count = Number(quantity);
  return price === null || !Number.isInteger(count) ? "" : String(price * count);
};
const draftDifference = (row: Pick<Draft, "outcome" | "amount" | "swapPrice">) => {
  const amount = row.amount.trim() === "" ? 0 : Number(row.amount);
  const price = row.swapPrice.trim() === "" ? 0 : Number(row.swapPrice);
  return row.outcome === "exchange" ? price - amount : -amount;
};

/**
 * "قطع رجعت": she received the order and gave some pieces back. The order keeps all its pieces; these are
 * marked as returned (not counted), with what comes off the order and where each piece is now.
 */
/** `start`: pieces to add as new rows when it opens (she refused them at the door: back with the shipping company, refunded through it). */
export function ReturnsDialog({ order, onClose, onSaved, start }: { order: UnifiedOrder; onClose: () => void; onSaved: (returns: PieceReturn[]) => void; start?: { pieces: { modelId: string; quantity: number }[]; note: string } }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pieces = orderedPieces(order);
  const choices = [...pieces.entries()];
  // Keys for new rows start after the rows the dialog opens with.
  const nextKey = useRef(order.returns.length + (start?.pieces.length ?? 0) + 1);
  const autoAmount = (modelId: string, quantity: string) => {
    const price = pieces.get(modelId)?.unitPrice;
    const count = Number(quantity);
    return price === null || price === undefined || !Number.isInteger(count) ? "" : String(price * count);
  };
  const blank = (key: number): Draft => {
    const modelId = choices.length === 1 ? choices[0][0] : "";
    return { key, id: "", modelId, quantity: "1", amount: autoAmount(modelId, "1"), state: "with_customer", note: "", auto: true, outcome: "refund", via: "me", swapModel: "", swapQuantity: "1", swapPrice: "", swapAuto: true };
  };
  const [rows, setRows] = useState<Draft[]>(() => start
    ? [
      ...order.returns.map((item, index) => ({ key: index, id: item.id, modelId: item.modelId, quantity: String(item.quantity), amount: String(item.amount), state: item.state, note: item.note, auto: false, outcome: item.outcome ?? "refund", via: item.via ?? "courier", swapModel: item.swap?.modelId ?? "", swapQuantity: String(item.swap?.quantity ?? 1), swapPrice: item.swap ? String(item.swap.price) : "", swapAuto: !item.swap }) as Draft),
      ...start.pieces.map((piece, index): Draft => ({ ...blank(order.returns.length + index), modelId: piece.modelId, quantity: String(piece.quantity), amount: autoAmount(piece.modelId, String(piece.quantity)), state: "with_courier", via: "courier", note: start.note })),
    ]
    : order.returns.length
    ? order.returns.map((item, index) => ({ key: index, id: item.id, modelId: item.modelId, quantity: String(item.quantity), amount: String(item.amount), state: item.state, note: item.note, auto: false, outcome: item.outcome ?? "refund", via: item.via ?? "courier", swapModel: item.swap?.modelId ?? "", swapQuantity: String(item.swap?.quantity ?? 1), swapPrice: item.swap ? String(item.swap.price) : "", swapAuto: !item.swap }))
    : [blank(0)]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const setRow = (key: number, change: Partial<Draft>) => { setError(""); setRows((current) => current.map((row) => {
    if (row.key !== key) return row;
    const next = { ...row, ...change };
    if (next.auto && ("modelId" in change || "quantity" in change)) next.amount = autoAmount(next.modelId, next.quantity);
    if (next.swapAuto && ("swapModel" in change || "swapQuantity" in change)) next.swapPrice = swapPriceOf(next.swapModel, next.swapQuantity);
    return next;
  })); };

  const list = rows.map((row) => ({
    id: row.id || undefined, modelId: row.modelId, quantity: Number(row.quantity), amount: row.amount.trim() === "" ? 0 : Number(row.amount), state: row.state, note: row.note,
    outcome: row.outcome, via: row.via,
    ...(row.outcome === "exchange" ? { swap: { modelId: row.swapModel, quantity: Number(row.swapQuantity), price: row.swapPrice.trim() === "" ? null : Number(row.swapPrice) } } : {}),
  }));
  const back = returnedByModel(list.map((item) => ({ ...item, quantity: Number.isInteger(item.quantity) ? item.quantity : 0 })) as PieceReturn[]);
  const ordered = order.products.reduce((sum, line) => sum + line.quantity, 0);
  const backCount = [...back.values()].reduce((sum, count) => sum + count, 0);
  const amount = returnedAmount(list.map((item) => ({ ...item, amount: Number.isFinite(item.amount) ? item.amount : 0 })) as PieceReturn[]);
  const swapped = list.reduce((sum, item) => sum + ("swap" in item && item.swap && Number.isFinite(item.swap.price) ? Number(item.swap.price) : 0), 0);
  const before = Math.max(0, order.value + netReturned(order.returns));
  const difference = rows.reduce((sum, row) => sum + (Number.isFinite(draftDifference(row)) ? draftDifference(row) : 0), 0);
  const tooMany = [...back.entries()].find(([modelId, count]) => count > (pieces.get(modelId)?.quantity ?? 0));

  async function save() {
    if (list.some((item) => !item.modelId)) return setError("اختاري القطعة اللي رجعت.");
    if (list.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1)) return setError("عدد القطع لازم يبقى ١ أو أكتر.");
    if (tooMany) return setError(`${pieces.get(tooMany[0])?.name ?? "القطعة"}: اللي رجع أكتر من اللي في الأوردر.`);
    if (list.some((item) => !Number.isFinite(item.amount) || item.amount < 0)) return setError("المبلغ اللي هيتخصم لازم يبقى رقم صفر أو أكتر.");
    if (rows.some((row) => row.outcome === "exchange" && !row.swapModel)) return setError("اختاري القطعة اللي خدتها بدلها.");
    if (rows.some((row) => row.outcome === "exchange" && (row.swapPrice.trim() === "" || !(Number(row.swapPrice) >= 0)))) return setError("اكتبي سعر القطعة اللي خدتها بدلها.");
    setSaving(true);
    setError("");
    try {
      const url = order.source === "site" ? `/api/admin/orders/${order.orderId}` : `/api/admin/old-orders/${order.orderId}`;
      const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ returns: list }) });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ.");
        return;
      }
      onSaved((result.order?.returns ?? []) as PieceReturn[]);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-returns-dialog" dir="rtl" aria-labelledby="order-returns-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-returns-title">قطع رجعت <span dir="ltr" className="mono">{order.orderId}</span></h2>
            <p className="admin-muted">القطع دي هتفضل مكتوبة في الأوردر (علشان تبقى عارفة طلبت إيه من الأول)، بس مش هتتحسب في البيع ولا المكسب، وترجع المخزن لما تختاري &quot;وصلتنا ورجعت المخزن&quot;. لو استبدلتها بقطعة تانية، القطعة الجديدة بتتحسب بيع وتتخصم من المخزن، والفرق بيتحسب بالزيادة أو بالنقصان.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        <div className="admin-dialog-body">
          <section className="admin-detail">
            <h3>الأوردر من الأول</h3>
            <ul className="order-returns-ordered">
              {choices.map(([modelId, piece]) => {
                const count = back.get(modelId) ?? 0;
                return (
                  <li key={modelId}>
                    <strong>{piece.name}</strong> × {piece.quantity}
                    {count > 0 && <span className={`order-return-mark${count > piece.quantity ? " bad" : ""}`}>رجع {count}{count < piece.quantity ? ` · خدت ${piece.quantity - count}` : ""}</span>}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="admin-detail">
            <h3>اللي رجع</h3>
            {rows.length === 0 && <p className="admin-muted small">مفيش قطع راجعة. لو اتسجلت بالغلط واتمسحت كلها، دوسي حفظ.</p>}
            <div className="order-returns-rows">
              {rows.map((row, index) => (
                <div className="order-returns-row" key={row.key}>
                  <label className="admin-field product">
                    <span>القطعة {index + 1}</span>
                    <select value={row.modelId} onChange={(event) => setRow(row.key, { modelId: event.target.value })}>
                      <option value="">اختاري القطعة…</option>
                      {choices.map(([modelId, piece]) => <option key={modelId} value={modelId}>{piece.name}</option>)}
                    </select>
                  </label>
                  <label className="admin-field qty">
                    <span>العدد</span>
                    <input type="number" inputMode="numeric" min={1} max={pieces.get(row.modelId)?.quantity ?? 20} value={row.quantity} onChange={(event) => setRow(row.key, { quantity: event.target.value })} />
                  </label>
                  <label className="admin-field price">
                    <span>هيتخصم (ج.م)</span>
                    <input type="number" inputMode="decimal" min={0} value={row.amount} placeholder={pieces.get(row.modelId)?.unitPrice === null ? "قطعة من العرض" : "0"} onChange={(event) => setRow(row.key, { amount: event.target.value, auto: false })} />
                  </label>
                  <label className="admin-field state">
                    <span>القطعة فين دلوقتي؟</span>
                    <select value={row.state} onChange={(event) => { if (isReturnState(event.target.value)) setRow(row.key, { state: event.target.value }); }}>
                      {RETURN_STATES.map((state) => <option key={state.id} value={state.id}>{state.label}</option>)}
                    </select>
                  </label>
                  <label className="admin-field note">
                    <span>ملاحظة (اختياري)</span>
                    <input value={row.note} maxLength={200} placeholder="مثلاً: المقاس صغير" onChange={(event) => setRow(row.key, { note: event.target.value })} />
                  </label>
                  <button type="button" className="admin-icon-btn danger" onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))} aria-label={`امسحي القطعة ${index + 1} من المرتجع`}><Trash2 size={16} /></button>
                  <fieldset className="order-return-settle wide">
                    <legend>خدت إيه بدلها؟</legend>
                    <div className="order-return-choices">
                      {RETURN_OUTCOMES.map((item) => (
                        <label key={item.id}><input type="radio" name={`outcome-${row.key}`} checked={row.outcome === item.id} onChange={() => { if (isReturnOutcome(item.id)) setRow(row.key, { outcome: item.id }); }} /> {item.label}</label>
                      ))}
                    </div>
                    {row.outcome === "exchange" && (
                      <div className="order-return-swap">
                        <label className="admin-field product">
                          <span>القطعة اللي خدتها بدلها</span>
                          <select value={row.swapModel} onChange={(event) => setRow(row.key, { swapModel: event.target.value })}>
                            <option value="">— اختاري من منتجات الموقع —</option>
                            {categoryOrder.map((category) => (
                              <optgroup key={category} label={categoryInfo[category].label}>
                                {catalog.filter((item) => item.category === category && (!item.hidden || item.id === row.swapModel)).map((item) => {
                                  const price = priceOf(item);
                                  return <option key={item.id} value={item.id}>{item.name} — {price === null ? "ضمن العروض" : formatEGP(price)}</option>;
                                })}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                        <label className="admin-field qty">
                          <span>العدد</span>
                          <input type="number" inputMode="numeric" min={1} max={20} value={row.swapQuantity} onChange={(event) => setRow(row.key, { swapQuantity: event.target.value })} />
                        </label>
                        <label className="admin-field price">
                          <span>سعرها (ج.م)</span>
                          <input type="number" inputMode="decimal" min={0} value={row.swapPrice} placeholder="اكتبي السعر" onChange={(event) => setRow(row.key, { swapPrice: event.target.value, swapAuto: false })} />
                        </label>
                      </div>
                    )}
                    {(() => {
                      const value = draftDifference(row);
                      if (!Number.isFinite(value) || value === 0) return row.outcome === "exchange" && row.swapModel ? <p className="order-return-diff">نفس السعر: مفيش فرق فلوس.</p> : null;
                      return (
                        <>
                          <p className={`order-return-diff ${value > 0 ? "plus" : "minus"}`}>{value > 0 ? <>العميلة هتدفع فرق <strong>{formatEGP(value)}</strong></> : <>هترجّعي للعميلة <strong>{formatEGP(-value)}</strong></>}</p>
                          <label className="admin-field via">
                            <span>{value > 0 ? "الفرق اتدفع لمين؟" : "الفلوس رجعتلها عن طريق مين؟"}</span>
                            <select value={row.via} onChange={(event) => { if (isReturnVia(event.target.value)) setRow(row.key, { via: event.target.value }); }}>
                              {RETURN_VIAS.map((item) => <option key={item.id} value={item.id}>{item.id === "me" ? (value > 0 ? "ليا أنا مباشرة (كاش / تحويل)" : item.label) : value > 0 ? "لشركة الشحن (حصّلته مع المندوب)" : "شركة الشحن (المندوب رجّعهالها / خصمها من التحصيل)"}</option>)}
                            </select>
                          </label>
                        </>
                      );
                    })()}
                  </fieldset>
                  {row.modelId && pieces.get(row.modelId)?.unitPrice === null && row.amount.trim() === "" && (
                    <p className="admin-flag warn wide">القطعة دي من العرض ومالهاش سعر لوحدها: اكتبي المبلغ اللي اتخصم من العميلة (أو صفر لو دفعت العرض كامل).</p>
                  )}
                </div>
              ))}
            </div>
            <button type="button" className="admin-chip" onClick={() => setRows((current) => [...current, blank(nextKey.current++)])}><Plus size={14} /> قطعة كمان رجعت</button>
            <dl className="admin-totals">
              <div><dt>طلبت</dt><dd>{piecesText(ordered)}</dd></div>
              <div><dt>رجّعت</dt><dd>{piecesText(backCount)}</dd></div>
              <div><dt>قيمة الأوردر قبل المرتجع</dt><dd>{formatEGP(before)}</dd></div>
              <div><dt>هيتخصم</dt><dd>− {formatEGP(amount)}</dd></div>
              {swapped > 0 && <div><dt>قطع خدتها بدلها</dt><dd>+ {formatEGP(swapped)}</dd></div>}
              <div className="grand"><dt>قيمة الأوردر بعد المرتجع</dt><dd>{formatEGP(Math.max(0, before - amount + swapped))}</dd></div>
              {difference !== 0 && <div className="grand"><dt>{difference > 0 ? "العميلة تدفع فرق" : "يرجع للعميلة"}</dt><dd>{formatEGP(Math.abs(difference))}</dd></div>}
            </dl>
          </section>
        </div>

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ المرتجع"}</button>
        </footer>
      </div>
    </dialog>
  );
}
