// A Vercel preview deployment must never message the real Telegram chat (whatever environment variables it has),
// and must write under its own Redis prefix, never production's.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("orders on a preview deployment: Telegram is skipped before any config is read", () => {
  const route = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
  assert.match(route, /const isPreviewDeployment = \(\) => process\.env\.VERCEL_ENV === "preview";/);
  assert.match(route, /const telegramConfig = preview \? null : getTelegramConfig\(storeId\);/, "no Telegram config on preview");
  assert.match(route, /if \(telegramConfig\) await sendTelegramMessage\(/, "the message is sent only with a config");
  assert.equal((route.match(/sendTelegramMessage\(/g) ?? []).length, 1, "no other send path");
});

test("Redis prefix: preview and production never share keys", async () => {
  const { keyPrefix } = await import("../lib/redis.ts");
  const saved = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = "preview";
    assert.equal(keyPrefix(), "bm:preview:v1:");
    process.env.VERCEL_ENV = "production";
    assert.equal(keyPrefix(), "bm:prod:v1:");
    delete process.env.VERCEL_ENV;
    assert.equal(keyPrefix(), "bm:dev:v1:");
  } finally {
    if (saved === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = saved;
  }
});
