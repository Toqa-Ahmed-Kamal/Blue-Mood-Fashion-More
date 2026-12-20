// New-order alerts of a store other than Blue Mood (pure, tested): the store's own Telegram bot and chat, and the
// message sent when a customer orders. The message holds no customer name, phone or address (those stay sealed):
// only the order number, pieces, total and governorate, so the owner opens the dashboard for the rest.
import { isValidTelegramBotToken } from "./telegram.ts";
import type { ShopOrder } from "./shop-orders.ts";

export type TelegramAlert = { botToken: string; chatId: string };

const CHAT_ID = /^(-?\d{3,20}|@\w{5,32})$/;

/**
 * The Telegram box from the settings: { botToken, chatId }. An empty token keeps the one saved before (the token is
 * never sent back to the browser).
 */
export function sanitizeTelegramAlert(raw: unknown, current: TelegramAlert | null): { alert: TelegramAlert } | { error: string } {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const typed = typeof input.botToken === "string" ? input.botToken.trim() : "";
  const botToken = typed || current?.botToken || "";
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  if (!isValidTelegramBotToken(botToken)) return { error: "توكن البوت مش مظبوط. انسخيه كامل من BotFather." };
  if (!CHAT_ID.test(chatId)) return { error: "رقم المحادثة (Chat ID) مش مظبوط: أرقام بس، أو اسم قناة بيبدأ بـ @." };
  return { alert: { botToken, chatId } };
}

/** What the settings screen sees: never the token itself, only its last 4 characters. */
export const publicAlert = (alert: TelegramAlert | null) => (alert ? { chatId: alert.chatId, tokenEnd: alert.botToken.slice(-4) } : null);

const egp = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

export function newOrderAlertText(storeName: string, order: Pick<ShopOrder, "number" | "lines" | "total" | "shippingFee" | "governorate">) {
  const pieces = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  return [
    `🛍️ طلب جديد في ${storeName}`,
    `رقم الطلب: ${order.number}`,
    ...order.lines.slice(0, 15).map((line) => `• ${line.name}${[line.size, line.color].filter(Boolean).length ? ` (${[line.size, line.color].filter(Boolean).join(" · ")})` : ""} × ${line.quantity}`),
    ...(order.lines.length > 15 ? [`… و${order.lines.length - 15} سطر كمان`] : []),
    `عدد القطع: ${pieces}`,
    `الإجمالي: ${egp(order.total)}${order.shippingFee === null ? " (الشحن يتحدد مع العميل)" : ""}`,
    `المحافظة: ${order.governorate}`,
    "بيانات العميل في لوحة التحكم.",
  ].join("\n");
}
