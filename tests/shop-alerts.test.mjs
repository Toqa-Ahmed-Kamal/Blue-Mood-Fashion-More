// New-order alerts of a store other than Blue Mood: the Telegram box, what the browser sees, the message.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { newOrderAlertText, publicAlert, sanitizeTelegramAlert } from "../lib/shop-alerts.ts";

const TOKEN = "123456789:AAH4v-abcdefghijklmnopqrstuvwxyz12";

test("Telegram box: token and chat are checked; an empty token keeps the saved one", () => {
  assert.deepEqual(sanitizeTelegramAlert({ botToken: ` ${TOKEN} `, chatId: "987654321" }, null), { alert: { botToken: TOKEN, chatId: "987654321" } });
  assert.ok("error" in sanitizeTelegramAlert({ botToken: "nope", chatId: "987654321" }, null));
  assert.ok("error" in sanitizeTelegramAlert({ botToken: TOKEN, chatId: "abc" }, null));
  assert.deepEqual(sanitizeTelegramAlert({ botToken: "", chatId: "@my_store" }, { botToken: TOKEN, chatId: "1" }), { alert: { botToken: TOKEN, chatId: "@my_store" } });
});

test("the browser never gets the token back", () => {
  const shown = publicAlert({ botToken: TOKEN, chatId: "987654321" });
  assert.deepEqual(shown, { chatId: "987654321", tokenEnd: TOKEN.slice(-4) });
  assert.ok(!JSON.stringify(shown).includes(TOKEN));
  assert.equal(publicAlert(null), null);
});

test("the message has the order, never the customer", () => {
  const text = newOrderAlertText("متجر سلمى", { number: 1007, lines: [{ productId: "p", size: "L", color: "أسود", quantity: 2, name: "فستان", price: 500, cost: 1, image: null }], total: 1060, shippingFee: 60, governorate: "الجيزة" });
  assert.match(text, /متجر سلمى/);
  assert.match(text, /1007/);
  assert.match(text, /فستان \(L · أسود\) × 2/);
  assert.match(text, /1,060/);
});

test("the store order route alerts only its own owner, after the order is saved, never on a preview", () => {
  const route = readFileSync(new URL("../app/api/shop/orders/route.ts", import.meta.url), "utf8");
  assert.match(route, /if \(isBm\(storeId\)\) return shopFail/);
  assert.match(route, /VERCEL_ENV === "preview"\) return/);
  assert.match(route, /loadTelegramAlert\(storeId\)/);
  assert.ok(route.indexOf("after(() => alertOwner") > route.indexOf("saveNewOrder(storeId, order)"));
  assert.ok(!/BLUE_MOOD_TELEGRAM/.test(route));
  const admin = readFileSync(new URL("../app/api/admin/shop/alerts/route.ts", import.meta.url), "utf8");
  assert.match(admin, /requireShopAccess\(request, \["settings"\]/);
});
