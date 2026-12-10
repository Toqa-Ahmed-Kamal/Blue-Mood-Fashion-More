"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Link2, Plus, RefreshCw, Trash2 } from "lucide-react";

import type { JourneyEntry } from "@/lib/journey";
import { findProduct } from "@/lib/site-data";
import { journeySummary, sanitizeLinkCode, trackedLinkUrl } from "@/lib/tracked-links";
import type { TrackedLink } from "@/lib/tracked-links-store";

const cairoTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" });
const productName = (id: string) => findProduct(id)?.name ?? id;

/**
 * "لينكات المتابعة": links to send to a few people; under each one, everyone who opened it and what they did on the
 * store (pages, products opened, cart, checkout, order). `describe` writes one journey step (shared with the order window).
 */
export function TrackedLinksTab({ describe }: { describe: (entry: JourneyEntry) => string }) {
  const router = useRouter();
  const [links, setLinks] = useState<TrackedLink[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [origin, setOrigin] = useState("");

  const call = useCallback(async (method: string, body?: object) => {
    const response = await fetch("/api/admin/tracked-links", { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    if (response.status === 401) {
      router.replace("/admin/login");
      return null;
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) throw new Error(result?.error?.message ?? "مقدرناش نكمل. جربي تاني.");
    return result;
  }, [router]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await call("GET");
      if (result) {
        setLinks(result.links);
        setError("");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نجيب اللينكات.");
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    // The store's address (the dashboard is on the same site) and the links, when the section opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  const preview = sanitizeLinkCode(name);

  async function add() {
    if (!preview) return setError("اكتبي اسم للينك بحروف إنجليزي أو أرقام (مثلاً mona أو link-1).");
    setBusy(true);
    setError("");
    try {
      if (await call("POST", { code: preview })) {
        setName("");
        await load();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نحفظ.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(code: string) {
    if (!window.confirm(`مسح اللينك "${code}"؟\nاللي هيفتحه بعد كده مش هيتسجل تحته، وقايمة اللي فتحوه هتتمسح.`)) return;
    setBusy(true);
    try {
      if (await call("DELETE", { code })) await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "مقدرناش نمسح.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      window.setTimeout(() => setCopied((current) => (current === url ? "" : current)), 2000);
    } catch {
      window.prompt("انسخي اللينك:", url);
    }
  }

  return (
    <section className="admin-panel tracked-links">
      <div className="admin-panel-head">
        <h2>لينكات المتابعة</h2>
        <button type="button" className="admin-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تحديث"><RefreshCw size={16} className={loading ? "spin" : undefined} /></button>
      </div>
      <p className="admin-muted small">اعملي لينك لكل شخص أو مجموعة وابعتيه. كل اللي يفتح الموقع من اللينك ده هيظهر تحته برحلته: الصفحات اللي فتحها، المنتجات اللي شافها، اللي ضافه للسلة، ولو بدأ الطلب أو طلب. مش بيتسجل أي اسم أو رقم، كل زائر بيظهر برقم. لو حد بعت اللينك لحد تاني، هيظهروا اتنين. الرحلة بتفضل 30 يوم من آخر زيارة.</p>

      <div className="admin-filters tracked-links-add">
        <input className="admin-search" dir="ltr" value={name} maxLength={40} placeholder="اسم اللينك بالإنجليزي، مثلاً mona" onChange={(event) => { setName(event.target.value); setError(""); }} onKeyDown={(event) => { if (event.key === "Enter") void add(); }} aria-label="اسم اللينك" />
        <button type="button" className="admin-primary" disabled={busy || !preview} onClick={() => void add()}><Plus size={15} /> اعملي اللينك</button>
        {preview && origin && <code dir="ltr" className="admin-muted small">{trackedLinkUrl(origin, preview)}</code>}
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}

      {links === null ? (loading && <p className="admin-muted">جاري التحميل…</p>) : links.length === 0 ? <p className="admin-muted empty">لسه مفيش لينكات. اكتبي اسم واعملي أول لينك.</p> : (
        <ul className="tracked-links-list">
          {links.map((link) => {
            const url = trackedLinkUrl(origin, link.code);
            return (
              <li key={link.code} className="admin-detail">
                <div className="tracked-links-head">
                  <h3><Link2 size={16} aria-hidden="true" /> {link.code} <small className="admin-muted">· {link.visitors.length === 0 ? "لسه محدش فتحه" : `${link.visitors.length} فتحوه`}</small></h3>
                  <div className="actions">
                    <button type="button" className="admin-chip" onClick={() => void copy(url)}>{copied === url ? <><Check size={14} /> اتنسخ</> : <><Copy size={14} /> انسخي اللينك</>}</button>
                    <button type="button" className="admin-icon-btn danger" disabled={busy} onClick={() => void remove(link.code)} aria-label={`امسحي اللينك ${link.code}`}><Trash2 size={15} /></button>
                  </div>
                </div>
                <code dir="ltr" className="tracked-links-url">{url}</code>
                {link.visitors.length > 0 && (
                  <ol className="tracked-links-visitors">
                    {link.visitors.map((visitor, index) => {
                      const sum = journeySummary(visitor.journey);
                      return (
                        <li key={visitor.id}>
                          <details>
                            <summary>
                              <strong>زائر {link.visitors.length - index}</strong> <small className="admin-muted mono" dir="ltr">#{visitor.id}</small> · آخر زيارة <time dir="ltr">{cairoTime(visitor.lastAt)}</time>
                              {sum.viewed.length > 0 && <> · فتح {sum.viewed.length} منتج</>}{sum.added.length > 0 && <> · ضاف {sum.added.length} للسلة</>}{sum.viewed.length === 0 && sum.added.length === 0 && <> · لسه ما فتحش منتجات</>}{sum.checkout && <> · بدأ الطلب</>}{sum.orders.length > 0 && <strong className="admin-positive"> · طلب {sum.orders.join("، ")}</strong>}
                            </summary>
                            {sum.added.length > 0 && <p className="small"><strong>ضافه للسلة:</strong> {sum.added.map(productName).join("، ")}</p>}
                            {sum.viewed.length > 0 && <p className="small"><strong>فتح:</strong> {sum.viewed.map(productName).join("، ")}</p>}
                            <ol className="admin-journey">
                              {visitor.journey.map((entry, step) => (
                                <li key={`${entry.at}-${step}`} className={`step-${entry.e}`}>
                                  <time dir="ltr">{cairoTime(entry.at)}</time>
                                  <span>{describe(entry)}</span>
                                </li>
                              ))}
                            </ol>
                          </details>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
