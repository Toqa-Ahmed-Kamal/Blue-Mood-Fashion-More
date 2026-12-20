// An order the admin places herself on the site for a customer who reached her elsewhere ("أوردر يدوي").
// Pure (no I/O) and tested.

/** Where the customer reached the admin. */
export const MANUAL_CHANNELS = ["واتساب", "ماسنجر", "إنستجرام", "تليفون", "تيك توك", "معرفة / من بره", "تاني"] as const;
export type ManualChannel = (typeof MANUAL_CHANNELS)[number];

/** The traffic source manual orders are counted under. */
export const MANUAL_SOURCE = "Manual";
export const MANUAL_SOURCE_LABEL = "أوردر يدوي";

/** { manual: { channel } } from the order request: the channel, null when not a manual order, undefined when malformed. */
export function readManualOrder(value: unknown): { channel: ManualChannel } | null | undefined {
  if (value === undefined || value === null || value === false) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const channel = (value as Record<string, unknown>).channel;
  return (MANUAL_CHANNELS as readonly unknown[]).includes(channel) ? { channel: channel as ManualChannel } : undefined;
}

/** The line put first in the order's notes (Telegram and the dashboard). */
export function manualOrderNote(channel: ManualChannel, by: string) {
  return `أوردر يدوي: سجلته ${by || "الإدارة"} من الموقع — العميلة كلمتنا على ${channel}.`;
}
