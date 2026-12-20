"use client";

// New-order alerts of a store other than Blue Mood: the owner's own Telegram bot (a message for each order, even with
// the dashboard closed), and on this device a sound and a notification while the dashboard is open.
import { useEffect, useRef, useState } from "react";
import { send } from "@/components/platform/shop-admin-common";

type TelegramView = { chatId: string; tokenEnd: string } | null;

const DEVICE_KEY = "shop-order-alerts";

/** Sound and notification on this device are on (the owner turned them on here). */
export const deviceAlertsOn = () => {
  try {
    return window.localStorage.getItem(DEVICE_KEY) === "on";
  } catch {
    return false;
  }
};

/** A short two-tone chime (no sound file to load). */
function chime() {
  try {
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    [880, 1320].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.18;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.32);
    });
    window.setTimeout(() => void context.close().catch(() => undefined), 1000);
  } catch {
    // No sound on this device: the count on the tab still shows.
  }
}

/** Called when the dashboard sees more new orders than before. */
export function announceNewOrders(added: number) {
  if (added <= 0 || !deviceAlertsOn()) return;
  chime();
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(added === 1 ? "طلب جديد" : `${added} طلبات جديدة`, { body: "افتحي تبويب الطلبات علشان تشوفي التفاصيل.", tag: "shop-new-orders" });
    }
  } catch {
    // Some phones allow notifications only from an installed app: the sound and the count still work.
  }
}

/** The "تنبيهات الطلبات" card in the store settings. */
export function AlertsCard() {
  const [telegram, setTelegram] = useState<TelegramView>(null);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({ botToken: "", chatId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [device, setDevice] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Reads this device's choice and the saved alert once when the card opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDevice(deviceAlertsOn());
    void send<{ telegram: TelegramView }>("/api/admin/shop/alerts", "GET").then((result) => {
      setLoaded(true);
      if (!result.ok) return setError(result.message);
      setTelegram(result.data.telegram);
      setForm({ botToken: "", chatId: result.data.telegram?.chatId ?? "" });
    });
  }, []);

  async function save(body: Record<string, unknown>, method = "PUT") {
    setBusy(true);
    setError("");
    setDone("");
    const result = await send<{ telegram: TelegramView }>("/api/admin/shop/alerts", method, method === "DELETE" ? undefined : body);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setTelegram(result.data.telegram);
    setForm({ botToken: "", chatId: result.data.telegram?.chatId ?? "" });
    setDone(method === "DELETE" ? "اتشالت تنبيهات تيليجرام." : body.test ? "اتبعتت رسالة تجربة على تيليجرام." : "اتحفظ، واتبعتت رسالة تجربة على تيليجرام.");
  }

  async function toggleDevice() {
    const next = !device;
    if (next && "Notification" in window && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        // The sound still works without notifications.
      }
    }
    try {
      window.localStorage.setItem(DEVICE_KEY, next ? "on" : "off");
    } catch {
      // Private browsing: kept for this visit only.
    }
    setDevice(next);
    if (next) chime();
  }

  return (
    <div className="platform-card">
      <h2>تنبيهات الطلبات الجديدة</h2>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      {done && <p className="neutral-muted" role="status">{done}</p>}
      <h3>على الجهاز ده</h3>
      <p className="neutral-muted">صوت وإشعار أول ما يوصل طلب جديد، طول ما لوحة التحكم مفتوحة على الجهاز ده.</p>
      <button type="button" className={device ? "platform-secondary" : "neutral-button"} onClick={() => void toggleDevice()} aria-pressed={device}>
        {device ? "إيقاف الصوت والإشعار هنا" : "تشغيل الصوت والإشعار هنا"}
      </button>
      <h3>على تيليجرام (حتى لو اللوحة مقفولة)</h3>
      {!loaded ? (
        <p className="neutral-muted">جارٍ التحميل…</p>
      ) : (
        <form className="neutral-form" onSubmit={(event) => { event.preventDefault(); void save(form); }}>
          <p className="neutral-muted">
            اعملي بوت من BotFather على تيليجرام وانسخي التوكن، وابعتي للبوت أي رسالة، وبعدين حطي رقم المحادثة (Chat ID). الرسالة فيها رقم الطلب والقطع والإجمالي والمحافظة بس، وبيانات العميل بتفضل في اللوحة.
          </p>
          <label>
            توكن البوت
            <input dir="ltr" autoComplete="off" spellCheck={false} value={form.botToken} placeholder={telegram ? `محفوظ (آخره …${telegram.tokenEnd}): سيبيه فاضي علشان يفضل زي ما هو` : "123456789:AA…"} onChange={(event) => setForm((current) => ({ ...current, botToken: event.target.value }))} />
          </label>
          <label>
            رقم المحادثة (Chat ID)
            <input dir="ltr" required value={form.chatId} placeholder="123456789" onChange={(event) => setForm((current) => ({ ...current, chatId: event.target.value }))} />
          </label>
          <div className="platform-actions">
            <button type="submit" className="neutral-button" disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ وتجربة"}</button>
            {telegram && <button type="button" className="platform-secondary" disabled={busy} onClick={() => void save({ test: true })}>ابعتي رسالة تجربة</button>}
            {telegram && <button type="button" className="platform-danger" disabled={busy} onClick={() => window.confirm("إيقاف تنبيهات تيليجرام؟") && void save({}, "DELETE")}>إيقاف تيليجرام</button>}
          </div>
        </form>
      )}
    </div>
  );
}
