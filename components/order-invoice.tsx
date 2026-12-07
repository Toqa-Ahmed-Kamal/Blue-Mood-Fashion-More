"use client";

// The order's invoice for the customer: drawn in the browser (no library) as a picture, downloaded as PNG or PDF,
// or shared (phones: WhatsApp…). Used by Blue Mood's dashboard and every other store's dashboard. The texts are
// neutral (the customer reads them). It shows the order as it is now: the edit history stays in the dashboard.
import { Download, FileText, Share2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { jpegToPdf } from "@/lib/invoice-pdf";
import type { InvoiceData } from "@/lib/order-invoice-data";

const WIDTH = 1000;
const PAD = 56;
const INK = "#1f2933";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const ACCENT = "#1e3a5f";

const egp = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;
const dateText = (iso: string) => new Date(iso).toLocaleDateString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" });

/** Splits text into lines no wider than `width` (words kept whole when possible). */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

/** Draws the invoice; returns the canvas (2× for a sharp picture). */
function drawInvoice(data: InvoiceData, font: string): HTMLCanvasElement {
  const scale = 2;
  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d")!;
  const set = (ctx: CanvasRenderingContext2D, size: number, weight = 400) => { ctx.font = `${weight} ${size}px ${font}`; };

  // Pass 1 measures the height, pass 2 draws.
  const paint = (ctx: CanvasRenderingContext2D, draw: boolean) => {
    const right = WIDTH - PAD;
    const left = PAD;
    let y = 0;
    ctx.direction = "rtl";
    ctx.textBaseline = "alphabetic";
    const text = (value: string, x: number, at: number, size: number, options: { weight?: number; color?: string; align?: CanvasTextAlign; dir?: CanvasDirection } = {}) => {
      if (!draw) return;
      set(ctx, size, options.weight);
      ctx.fillStyle = options.color ?? INK;
      ctx.textAlign = options.align ?? "right";
      ctx.direction = options.dir ?? "rtl";
      ctx.fillText(value, x, at);
    };
    const rule = (at: number, color = LINE, width = 1) => {
      if (!draw) return;
      ctx.fillStyle = color;
      ctx.fillRect(left, at, right - left, width);
    };

    // Header band.
    if (draw) {
      ctx.fillStyle = ACCENT;
      ctx.fillRect(0, 0, WIDTH, 150);
    }
    text(data.storeName, right, 70, 38, { weight: 700, color: "#ffffff" });
    text("فاتورة", left, 70, 34, { weight: 700, color: "#ffffff", align: "left" });
    text(`رقم الطلب: ${data.number}`, right, 118, 20, { color: "#dbe4f0" });
    text(dateText(data.createdAt), left, 118, 20, { color: "#dbe4f0", align: "left" });
    y = 200;

    // Customer.
    text("بيانات العميل", right, y, 22, { weight: 700, color: ACCENT });
    y += 40;
    set(ctx, 21);
    const place = [data.customer.governorate, data.customer.area].filter(Boolean).join(" — ");
    const facts: [string, string][] = [
      ["الاسم", data.customer.name || "—"],
      ["الهاتف", data.customer.phone || "—"],
      ["المحافظة", place || "—"],
      ["العنوان", data.customer.address || "—"],
    ];
    for (const [label, value] of facts) {
      text(`${label}:`, right, y, 21, { weight: 700, color: MUTED });
      set(ctx, 21);
      const lines = wrap(ctx, value, right - left - 150);
      lines.forEach((line, index) => text(line, right - 150, y + index * 32, 21, { dir: label === "الهاتف" ? "ltr" : "rtl", align: "right" }));
      y += lines.length * 32 + 6;
    }
    if (data.status) {
      text(`حالة الطلب: ${data.status}`, right, y + 4, 19, { color: MUTED });
      y += 36;
    }
    y += 16;

    // Pieces.
    const qtyX = left + 260;
    const priceX = left;
    if (draw) {
      ctx.fillStyle = "#f3f5f9";
      ctx.fillRect(left, y, right - left, 52);
    }
    text("المنتج", right - 16, y + 34, 20, { weight: 700 });
    text("الكمية", qtyX, y + 34, 20, { weight: 700, align: "center" });
    text("السعر", priceX + 16, y + 34, 20, { weight: 700, align: "left" });
    y += 52;
    if (data.offer) {
      set(ctx, 20, 700);
      const lines = wrap(ctx, data.offer, right - left - 32);
      y += 14;
      lines.forEach((line, index) => text(line, right - 16, y + 24 + index * 30, 20, { weight: 700, color: ACCENT }));
      y += lines.length * 30 + 10;
      rule(y);
    }
    for (const line of data.lines) {
      set(ctx, 21, 700);
      const names = wrap(ctx, line.name, right - left - 380);
      set(ctx, 18);
      const details = line.detail ? wrap(ctx, line.detail, right - left - 380) : [];
      const top = y + 16;
      names.forEach((name, index) => text(name, right - 16, top + 26 + index * 30, 21, { weight: 700 }));
      details.forEach((detail, index) => text(detail, right - 16, top + 26 + names.length * 30 + index * 26, 18, { color: MUTED }));
      text(`× ${line.quantity}`, qtyX, top + 26, 21, { align: "center", dir: "ltr" });
      text(line.total === null ? "ضمن العرض" : egp(line.total), priceX + 16, top + 26, 21, { align: "left", color: line.total === null ? MUTED : INK });
      y = top + names.length * 30 + details.length * 26 + 22;
      rule(y);
    }
    y += 24;

    // Totals (left half).
    const boxRight = left + 440;
    for (const row of data.rows) {
      const size = row.grand ? 24 : 21;
      if (row.grand && draw) {
        ctx.fillStyle = "#eef2f8";
        ctx.fillRect(left, y - 4, boxRight - left, 50);
      }
      text(row.label, boxRight - 16, y + 30, size, { weight: row.grand ? 700 : 400, color: row.grand ? ACCENT : INK });
      const value = row.text ?? (row.amount === null ? "—" : `${row.minus ? "− " : ""}${egp(row.amount)}`);
      text(value, left + 16, y + 30, size, { weight: row.grand ? 700 : 400, align: "left", color: row.grand ? ACCENT : INK });
      y += row.grand ? 56 : 44;
    }
    y += 40;
    rule(y);
    y += 46;
    text("شكرًا لثقتكم بنا", WIDTH / 2, y, 21, { align: "center", color: MUTED });
    return y + 50;
  };

  const height = Math.ceil(paint(measure, false));
  canvas.width = WIDTH * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, WIDTH, height);
  paint(ctx, true);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), type, quality));

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The invoice in a window: its picture, then download as picture / PDF, or share. */
export function InvoiceDialog({ data, onClose }: { data: InvoiceData; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
    let alive = true;
    void (async () => {
      try {
        await document.fonts?.ready;
        const drawn = drawInvoice(data, getComputedStyle(document.body).fontFamily || "sans-serif");
        if (!alive) return;
        setCanvas(drawn);
        setPreview(drawn.toDataURL("image/png"));
        const probe = new File([""], "x.png", { type: "image/png" });
        setCanShare(typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] }));
      } catch {
        if (alive) setError("تعذر إنشاء الفاتورة على هذا المتصفح.");
      }
    })();
    return () => { alive = false; };
  }, [data]);
  const file = `invoice-${data.number}`;
  async function png() {
    if (canvas) save(await toBlob(canvas, "image/png"), `${file}.png`);
  }
  async function pdf() {
    if (!canvas) return;
    const jpeg = new Uint8Array(await (await toBlob(canvas, "image/jpeg", 0.92)).arrayBuffer());
    save(new Blob([jpegToPdf(jpeg, canvas.width, canvas.height) as BlobPart], { type: "application/pdf" }), `${file}.pdf`);
  }
  async function share() {
    if (!canvas) return;
    try {
      await navigator.share({ files: [new File([await toBlob(canvas, "image/png")], `${file}.png`, { type: "image/png" })], title: `فاتورة ${data.number}` });
    } catch {
      // Closed without sharing.
    }
  }
  return (
    <dialog ref={ref} className="invoice-dialog" dir="rtl" aria-labelledby="invoice-title" onClose={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <header>
        <h2 id="invoice-title">فاتورة الطلب <span dir="ltr">{data.number}</span></h2>
        <button type="button" className="invoice-close" onClick={() => ref.current?.close()} aria-label="إغلاق"><X size={18} /></button>
      </header>
      {error ? <p className="invoice-error" role="alert">{error}</p> : preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- the invoice drawn in the browser (data URL)
        <img className="invoice-preview" src={preview} alt={`فاتورة الطلب ${data.number}`} />
      ) : <p className="invoice-wait">جارٍ إنشاء الفاتورة…</p>}
      <div className="invoice-actions">
        <button type="button" disabled={!canvas} onClick={() => void png()}><Download size={16} /> تحميل صورة</button>
        <button type="button" disabled={!canvas} onClick={() => void pdf()}><FileText size={16} /> تحميل PDF</button>
        {canShare && <button type="button" disabled={!canvas} onClick={() => void share()}><Share2 size={16} /> مشاركة</button>}
      </div>
    </dialog>
  );
}
