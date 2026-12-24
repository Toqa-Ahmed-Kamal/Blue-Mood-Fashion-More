"use client";

// "بكسل فيسبوك": the Meta Pixel the store loads, set from the dashboard (owner only).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw, Save } from "lucide-react";

import { pixelIdFromInput } from "@/lib/meta-pixel-setting";

type PixelState = { saved: string; original: string; active: string };

export function MetaPixelTab() {
  const router = useRouter();
  const [state, setState] = useState<PixelState | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const call = useCallback(async (init?: RequestInit): Promise<PixelState | null> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const response = await fetch("/api/admin/pixel", { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
      if (response.status === 401) {
        router.replace("/admin/login");
        return null;
      }
      const result = await response.json().catch(() => null) as ({ success?: boolean; error?: { message?: string } } & Partial<PixelState>) | null;
      if (!response.ok || !result?.success || typeof result.active !== "string") {
        setError(result?.error?.message ?? "حصلت مشكلة. جربي تاني.");
        return null;
      }
      const next = { saved: result.saved ?? "", original: result.original ?? "", active: result.active };
      setState(next);
      setText("");
      return next;
    } catch {
      setError("مفيش اتصال. جربي تاني.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [router]);

  useEffect(() => {
    // Loading the saved pixel when the page opens is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void call();
  }, [call]);

  const parsed = text.trim() ? pixelIdFromInput(text) : null;
  const newId = parsed && "pixelId" in parsed ? parsed.pixelId : "";
  const canSave = Boolean(state && newId && newId !== state.active);

  async function save() {
    if (!state || !canSave) return;
    if (!window.confirm(`تغيّري بكسل الموقع؟\n\n${state.active || "مفيش"} ← ${newId}\n\nكل الزيارات والأوردرات من دلوقتي هتروح للبكسل الجديد.`)) return;
    const saved = await call({ method: "PUT", body: JSON.stringify({ pixel: text }) });
    if (saved) setNote("اتحفظ البكسل. الموقع هيبدأ يستخدمه خلال دقيقة.");
  }

  async function reset() {
    if (!state?.saved) return;
    const back = state.original ? `هيرجع للبكسل الأصلي ${state.original}.` : "مفيش بكسل أصلي، فالموقع هيشتغل من غير بكسل.";
    if (!window.confirm(`تشيلي البكسل اللي اتحط من الداشبورد؟\n\n${back}`)) return;
    const saved = await call({ method: "PUT", body: JSON.stringify({ pixel: "" }) });
    if (saved) setNote("رجع للبكسل الأصلي. الموقع هيتحدث خلال دقيقة.");
  }

  return (
    <section className="admin-panel" id="meta-pixel">
      <div className="admin-panel-head">
        <h2>بكسل فيسبوك</h2>
        <button type="button" className="admin-icon-btn" onClick={() => void call()} disabled={busy} aria-label="تحديث"><RefreshCw size={16} className={busy ? "spin" : undefined} /></button>
      </div>
      <p className="admin-muted small">
        الصقي هنا رقم الـ ID بتاع البكسل، أو كود البكسل كله زي ما فيسبوك بيدّيهولك، وأنا هطلع منه الـ ID. الموقع بيحمّل البكسل بنفسه، فمحتاجين الـ ID بس.
        البكسل بيشتغل على صفحات المتجر كلها، ومش بيشتغل على الداشبورد.
      </p>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {note && <p className="admin-note" role="status">{note}</p>}

      {state === null ? (busy && <p className="admin-muted">جاري التحميل…</p>) : (
        <>
          <div className="pixel-current">
            <span>البكسل الشغال دلوقتي</span>
            <strong dir="ltr">{state.active || "مفيش بكسل"}</strong>
            <small>{state.saved ? "متحط من الداشبورد" : state.active ? "الأصلي من إعدادات الموقع" : "الموقع شغال من غير بكسل"}</small>
          </div>
          <label className="pixel-input">
            <span>البكسل الجديد (الـ ID أو الكود كله)</span>
            <textarea dir="ltr" rows={4} placeholder="مثلاً 123456789012345" value={text} disabled={busy} onChange={(event) => { setNote(""); setText(event.target.value); }} />
            <small className={parsed && "error" in parsed ? "bad" : undefined}>
              {parsed === null ? "" : "error" in parsed ? parsed.error : newId === state.active ? "ده نفس البكسل الشغال." : `الـ ID اللي هيتحفظ: ${newId}`}
            </small>
          </label>
          <div className="shipping-fees-actions">
            <button type="button" className="admin-primary" disabled={busy || !canSave} onClick={() => void save()}><Save size={15} /> حفظ البكسل</button>
            {state.saved && <button type="button" className="admin-chip" disabled={busy} onClick={() => void reset()}><RotateCcw size={14} /> رجوع للبكسل الأصلي</button>}
          </div>
        </>
      )}
    </section>
  );
}
