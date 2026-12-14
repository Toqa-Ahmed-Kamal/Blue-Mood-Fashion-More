// Shared by the dashboard screens of a store other than Blue Mood (components/platform/shop-*.tsx).

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
export const money = (value: number) => `${value.toLocaleString("en-US")} ج.م`;
export const orderDate = (iso: string) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

const SIGNED_OUT = "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.";
const NO_PERMISSION = "لا توجد صلاحية لهذا القسم.";

/** JSON call to the dashboard's API; the server's message when it refuses. */
export async function send<T>(url: string, method: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await response.json().catch(() => null)) as (T & { success?: boolean; error?: { message?: string } }) | null;
    if (response.status === 401) return { ok: false, message: SIGNED_OUT };
    if (!response.ok || !data?.success) return { ok: false, message: data?.error?.message ?? (response.status === 403 ? NO_PERMISSION : "تعذر تنفيذ الطلب. يرجى المحاولة مرة أخرى.") };
    return { ok: true, data };
  } catch {
    return { ok: false, message: "تعذر الاتصال. يرجى التحقق من الإنترنت والمحاولة مرة أخرى." };
  }
}

export const todayCairo = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
export function presetRange(preset: "this" | "last" | "30"): { from: string; to: string } {
  const today = todayCairo();
  const [year, month] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (preset === "this") return { from: `${year}-${pad(month)}-01`, to: today };
  if (preset === "last") {
    const y = month === 1 ? year - 1 : year;
    const m = month === 1 ? 12 : month - 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
  }
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from: start, to: today };
}
