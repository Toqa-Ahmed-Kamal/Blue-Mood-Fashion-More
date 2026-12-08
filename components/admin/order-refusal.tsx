"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PackageX, X } from "lucide-react";

import type { UnifiedOrder } from "@/lib/all-orders";
import type { OrderStatus } from "@/lib/analytics-report";
import { REFUSAL_REASONS, isPieceReason, refusalReasonLabel, type Refusal, type RefusalReason } from "@/lib/order-refusal";

/** Ordered pieces per product (an order can list the same product on two lines). */
function orderedPieces(order: Pick<UnifiedOrder, "products">) {
  const map = new Map<string, { name: string; size: string; quantity: number }>();
  for (const line of order.products) {
    const before = map.get(line.modelId);
    map.set(line.modelId, { name: before?.name ?? line.name, size: before?.size ?? line.size, quantity: (before?.quantity ?? 0) + line.quantity });
  }
  return map;
}

/** On the order card: she refused it at the door, why, and which pieces. */
export function RefusalNote({ order }: { order: Pick<UnifiedOrder, "refusal" | "products"> }) {
  const refusal = order.refusal;
  if (!refusal) return null;
  const names = orderedPieces(order);
  return (
    <p className="order-refusal-note">
      <PackageX size={15} aria-hidden="true" /> <strong>راح للعميلة ورفضت الاستلام:</strong> {refusalReasonLabel(refusal.reason)}
      {refusal.pieces.length > 0 && <> ({refusal.pieces.map((piece) => `${names.get(piece.modelId)?.name ?? piece.modelId} × ${piece.quantity}`).join("، ")})</>}
      {" · "}{refusal.whole ? "رجع الأوردر كله" : "رجّعت القطع دي بس وخدت الباقي"}
    </p>
  );
}

type Saved = { status: OrderStatus; refusal: Refusal | null };

/**
 * "راح للعميلة ورفضت الاستلام": the reason; for a piece reason, which pieces and whether the whole order came back
 * or only those pieces. Whole → the order becomes returned; only some → delivered, and the caller opens "قطع رجعت".
 */
export function RefusalDialog({ order, onClose, onSaved }: { order: UnifiedOrder; onClose: () => void; onSaved: (saved: Saved) => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pieces = [...orderedPieces(order).entries()];
  const current = order.refusal;
  const [reason, setReason] = useState<RefusalReason | "">(current?.reason ?? "");
  const [chosen, setChosen] = useState<Record<string, number>>(() => Object.fromEntries((current?.pieces ?? (pieces.length === 1 ? [{ modelId: pieces[0][0], quantity: 1 }] : [])).map((piece) => [piece.modelId, piece.quantity])));
  const [whole, setWhole] = useState<boolean | null>(current ? current.whole : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const pieceReason = reason !== "" && isPieceReason(reason);
  const picked = Object.entries(chosen).filter(([, count]) => count > 0);
  const total = pieces.reduce((sum, [, piece]) => sum + piece.quantity, 0);
  const pickedCount = picked.reduce((sum, [, count]) => sum + count, 0);

  async function save() {
    if (!reason) return setError("اختاري السبب.");
    if (pieceReason && picked.length === 0) return setError("اختاري القطعة.");
    if (pieceReason && whole === null && pickedCount < total) return setError("رجّعت الأوردر كله ولا القطع دي بس؟");
    setSaving(true);
    setError("");
    try {
      const url = order.source === "site" ? `/api/admin/orders/${order.orderId}` : `/api/admin/old-orders/${order.orderId}`;
      const refusal = { reason, pieces: pieceReason ? picked.map(([modelId, quantity]) => ({ modelId, quantity })) : [], whole: pieceReason ? whole ?? true : true };
      const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refusal }) });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ.");
        return;
      }
      onSaved({ status: result.order.status as OrderStatus, refusal: (result.order.refusal ?? null) as Refusal | null });
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="admin-dialog order-refusal-dialog" dir="rtl" aria-labelledby="order-refusal-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-refusal-title">راح للعميلة ورفضت الاستلام <span dir="ltr" className="mono">{order.orderId}</span></h2>
            <p className="admin-muted">ده مش إلغاء: الأوردر خرج ورجعلك. لو رجع كله بيتحسب مرتجع ويرجع المخزن، ولو رجّعت قطع بس وخدت الباقي، بيتحسب اتسلم والقطع دي بتتسجل في &quot;قطع رجعت&quot;.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        <div className="admin-dialog-body">
          <section className="admin-detail">
            <h3>رفضت ليه؟</h3>
            <div className="order-refusal-choices" role="radiogroup" aria-label="سبب رفض الاستلام">
              {REFUSAL_REASONS.map((item) => (
                <label key={item.id} className={reason === item.id ? "active" : undefined}>
                  <input type="radio" name="refusal-reason" checked={reason === item.id} onChange={() => { setError(""); setReason(item.id); }} /> {item.label}
                </label>
              ))}
            </div>
          </section>

          {pieceReason && (
            <section className="admin-detail">
              <h3>{reason === "small-size" ? "أنهي قطعة مقاسها صغير؟" : "أنهي قطعة معجبتهاش؟"}</h3>
              <ul className="order-refusal-pieces">
                {pieces.map(([modelId, piece]) => {
                  const count = chosen[modelId] ?? 0;
                  return (
                    <li key={modelId}>
                      <label>
                        <input type="checkbox" checked={count > 0} onChange={(event) => { setError(""); setChosen((rows) => ({ ...rows, [modelId]: event.target.checked ? 1 : 0 })); }} />
                        <strong>{piece.name}</strong>{piece.size && <small className="admin-muted"> · {piece.size}</small>} <span className="admin-muted">(في الأوردر {piece.quantity})</span>
                      </label>
                      {count > 0 && piece.quantity > 1 && (
                        <label className="admin-field qty">
                          <span>كام قطعة؟</span>
                          <input type="number" inputMode="numeric" min={1} max={piece.quantity} value={count} onChange={(event) => setChosen((rows) => ({ ...rows, [modelId]: Math.max(1, Math.min(piece.quantity, Math.round(Number(event.target.value) || 1))) }))} />
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
              {pickedCount > 0 && pickedCount < total && (
                <fieldset className="order-refusal-whole">
                  <legend>رجّعت إيه؟</legend>
                  <label><input type="radio" name="refusal-whole" checked={whole === true} onChange={() => { setError(""); setWhole(true); }} /> رجّعت الأوردر كله</label>
                  <label><input type="radio" name="refusal-whole" checked={whole === false} onChange={() => { setError(""); setWhole(false); }} /> رجّعت القطع دي بس وخدت الباقي</label>
                </fieldset>
              )}
              {pickedCount > 0 && pickedCount >= total && <p className="admin-muted small">دي كل قطع الأوردر، فالأوردر كله هيتحسب مرتجع.</p>}
              {whole === false && pickedCount < total && <p className="admin-muted small">بعد الحفظ هتتفتحلك &quot;قطع رجعت&quot; بالقطع دي، علشان تراجعي المبلغ اللي هيتخصم وتحفظي.</p>}
            </section>
          )}
        </div>

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>إلغاء</button>
          <button type="button" className="admin-primary" disabled={saving} onClick={() => void save()}>{saving ? "جاري الحفظ…" : "حفظ"}</button>
        </footer>
      </div>
    </dialog>
  );
}
