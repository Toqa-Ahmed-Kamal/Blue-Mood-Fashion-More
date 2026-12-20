"use client";

// "أسباب الإلغاء": add, rename, remove and bring back the cancel reasons. A removed reason stays named on its orders.
import { useEffect, useRef, useState } from "react";
import { Check, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";

import type { CancelReasonItem } from "@/lib/analytics-report";
import { CANCEL_REASON_LABEL_MAX } from "@/lib/cancel-reasons";
import { setCancelReasons, useCancelReasons } from "@/components/admin/use-cancel-reasons";

type Change = { action: "add"; label: string } | { action: "rename"; id: string; label: string } | { action: "remove" | "restore"; id: string };

export function CancelReasonsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { all } = useCancelReasons();
  const [newLabel, setNewLabel] = useState("");
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function send(change: Change) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/cancel-reasons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const result = (await response.json().catch(() => null)) as { success?: boolean; reasons?: CancelReasonItem[]; error?: { message?: string } } | null;
      if (response.status === 403) return setError("تعديل أسباب الإلغاء محتاج صلاحية \"الأوردرات\".");
      if (!response.ok || !result?.success || !result.reasons) return setError(result?.error?.message ?? "مقدرناش نحفظ. جربي تاني.");
      setCancelReasons(result.reasons);
      return true;
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setBusy(false);
    }
  }

  const active = all.filter((item) => !item.removed);
  const removed = all.filter((item) => item.removed);

  return (
    <dialog ref={dialogRef} className="admin-dialog cancel-reasons-dialog" dir="rtl" aria-labelledby="cancel-reasons-title" onClose={(event) => { if (event.target === event.currentTarget) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="cancel-reasons-title">أسباب الإلغاء</h2>
            <p className="admin-muted">السبب اللي تمسحيه بيختفي من الاختيارات، وبيفضل مكتوب على الأوردرات القديمة اللي واخداه.</p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>
        <div className="admin-dialog-body">
          <form className="cancel-reasons-add" onSubmit={async (event) => { event.preventDefault(); if (await send({ action: "add", label: newLabel })) setNewLabel(""); }}>
            <input value={newLabel} maxLength={CANCEL_REASON_LABEL_MAX} placeholder="سبب جديد… مثلًا: العميلة لقت أرخص" aria-label="سبب جديد" onChange={(event) => setNewLabel(event.target.value)} />
            <button type="submit" className="admin-primary" disabled={busy || !newLabel.trim()}><Plus size={16} /> ضيفي</button>
          </form>
          <ul className="cancel-reasons-list">
            {active.map((item) => (
              <li key={item.id}>
                {editing?.id === item.id ? (
                  <form className="cancel-reasons-edit" onSubmit={async (event) => { event.preventDefault(); if (await send({ action: "rename", id: item.id, label: editing.label })) setEditing(null); }}>
                    <input autoFocus value={editing.label} maxLength={CANCEL_REASON_LABEL_MAX} aria-label={`اسم جديد لـ ${item.label}`} onChange={(event) => setEditing({ id: item.id, label: event.target.value })} />
                    <button type="submit" className="admin-icon-btn" disabled={busy || !editing.label.trim()} aria-label="حفظ"><Check size={16} /></button>
                    <button type="button" className="admin-icon-btn" onClick={() => setEditing(null)} aria-label="إلغاء التعديل"><X size={16} /></button>
                  </form>
                ) : (
                  <>
                    <span>{item.label}</span>
                    <button type="button" className="admin-icon-btn" disabled={busy} onClick={() => setEditing({ id: item.id, label: item.label })} aria-label={`تعديل ${item.label}`} title="تعديل"><Pencil size={15} /></button>
                    <button type="button" className="admin-icon-btn danger" disabled={busy || active.length <= 1} onClick={() => { if (window.confirm(`تمسحي "${item.label}" من الأسباب؟`)) void send({ action: "remove", id: item.id }); }} aria-label={`مسح ${item.label}`} title="مسح"><Trash2 size={15} /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {removed.length > 0 && (
            <details className="cancel-reasons-removed">
              <summary>أسباب اتمسحت ({removed.length})</summary>
              <ul className="cancel-reasons-list">
                {removed.map((item) => (
                  <li key={item.id}>
                    <span className="admin-muted">{item.label}</span>
                    <button type="button" className="admin-icon-btn" disabled={busy} onClick={() => void send({ action: "restore", id: item.id })} aria-label={`رجّعي ${item.label}`} title="رجّعيه"><RotateCcw size={15} /></button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <button type="button" onClick={onClose}>تمام</button>
        </footer>
      </div>
    </dialog>
  );
}
