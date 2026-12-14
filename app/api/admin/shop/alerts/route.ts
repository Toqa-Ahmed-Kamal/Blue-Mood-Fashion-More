import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { getStoreState } from "@/lib/platform/store-directory";
import { publicAlert, sanitizeTelegramAlert } from "@/lib/shop-alerts";
import { deleteTelegramAlert, loadTelegramAlert, saveTelegramAlert } from "@/lib/shop-alerts-store";
import { sendTelegramMessage, TelegramError } from "@/lib/telegram";

export const runtime = "nodejs";

const TELEGRAM_FAILURES: Record<string, string> = {
  TOKEN_REJECTED: "تيليجرام رفض توكن البوت. انسخيه تاني من BotFather.",
  CHAT_REJECTED: "تيليجرام مش لاقي المحادثة: ابعتي أي رسالة للبوت الأول، وتأكدي من رقم المحادثة.",
  RATE_LIMITED: "تيليجرام طالب نستنى شوية. جربي بعد دقيقة.",
};

/** The store's new-order alert (Telegram): the chat ID and the token's last 4 characters, never the token. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["settings"], { feature: "alerts" });
  if (gate instanceof Response) return gate;
  try {
    return shopJson(200, { success: true, telegram: publicAlert(await loadTelegramAlert(gate.storeId)) });
  } catch {
    return storageFailed("تحميل التنبيهات");
  }
}

/**
 * Saves the Telegram alert { botToken?, chatId } after a test message goes through, so a wrong token or chat is
 * caught here and not on the first real order. { test: true } only sends the test with what is saved.
 */
export async function PUT(request: Request) {
  const gate = await requireShopAccess(request, ["settings"], { write: true, feature: "alerts" });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request, 2_000);
  if (body instanceof Response) return body;
  try {
    const current = await loadTelegramAlert(gate.storeId);
    const checked = body.test === true ? (current ? { alert: current } : { error: "لسه مفيش تنبيه متسجل." }) : sanitizeTelegramAlert(body, current);
    if ("error" in checked) return shopFail(400, "INVALID_ALERT", checked.error);
    const name = (await getStoreState(gate.storeId).catch(() => null))?.name ?? "المتجر";
    try {
      await sendTelegramMessage(checked.alert.botToken, checked.alert.chatId, `✅ تنبيهات ${name} شغالة. هيوصلك هنا كل طلب جديد.`);
    } catch (error) {
      const code = error instanceof TelegramError ? error.code : "";
      return shopFail(400, "TELEGRAM_FAILED", TELEGRAM_FAILURES[code] ?? "مقدرناش نبعت رسالة التجربة لتيليجرام. جربي تاني.");
    }
    if (body.test !== true && !(await saveTelegramAlert(gate.storeId, checked.alert))) return storageFailed("حفظ التنبيه");
    return shopJson(200, { success: true, telegram: publicAlert(checked.alert) });
  } catch {
    return storageFailed("حفظ التنبيه");
  }
}

export async function DELETE(request: Request) {
  const gate = await requireShopAccess(request, ["settings"], { write: true, feature: "alerts" });
  if (gate instanceof Response) return gate;
  try {
    await deleteTelegramAlert(gate.storeId);
    return shopJson(200, { success: true, telegram: null });
  } catch {
    return storageFailed("حذف التنبيه");
  }
}
