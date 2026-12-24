import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BM_DEFAULT_PIXEL_ID, activePixelId, parseStoredPixelId, pixelIdFromInput } from "../lib/meta-pixel-setting.ts";

const META_CODE = `<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){};}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '1234567890123456');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=1234567890123456&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->`;

test("the ID alone, or Meta's whole code, gives the ID", () => {
  assert.deepEqual(pixelIdFromInput("1234567890123456"), { pixelId: "1234567890123456" });
  assert.deepEqual(pixelIdFromInput(" 1234 5678 9012 3456 "), { pixelId: "1234567890123456" });
  assert.deepEqual(pixelIdFromInput(META_CODE), { pixelId: "1234567890123456" });
  assert.deepEqual(pixelIdFromInput(`fbq("init", "98765432101")`), { pixelId: "98765432101" });
  assert.deepEqual(pixelIdFromInput(`<img src="https://www.facebook.com/tr?ev=PageView&amp;id=55556666777&noscript=1">`), { pixelId: "55556666777" });
  assert.deepEqual(pixelIdFromInput(""), { pixelId: "" }, "empty = back to the original pixel");
});

test("nothing else is accepted, and two pixels in one code are refused", () => {
  assert.ok("error" in pixelIdFromInput("');alert(1)//"));
  assert.ok("error" in pixelIdFromInput("1234"));
  assert.ok("error" in pixelIdFromInput("<script>alert(1)</script>"));
  assert.ok("error" in pixelIdFromInput(`fbq('init', '11111111111'); fbq('init', '22222222222');`));
  assert.ok("error" in pixelIdFromInput(null));
});

test("the saved pixel wins; else the original; a bad value is never used", () => {
  assert.equal(activePixelId("1234567890123456", "999999999999"), "1234567890123456");
  assert.equal(activePixelId("", "999999999999"), "999999999999");
  assert.equal(activePixelId("", undefined), null);
  assert.equal(activePixelId("", "');x"), null);
  assert.equal(parseStoredPixelId("');x"), "");
  assert.equal(parseStoredPixelId(null), "");
  assert.equal(parseStoredPixelId("1234567890"), "1234567890");
});

test("the store loads only its own base code with the checked ID; the setting is Blue Mood's and owner only", () => {
  const layout = readFileSync(new URL("../app/(bm)/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /activePixelId\(await loadSavedPixelIdForPage\(BM_STORE_ID\), BM_DEFAULT_PIXEL_ID\)/);
  assert.equal(BM_DEFAULT_PIXEL_ID, "1111037631995062", "the pixel the owner chose on Dec 24");
  const route = readFileSync(new URL("../app/api/admin/pixel/route.ts", import.meta.url), "utf8");
  assert.match(route, /dashboardDenied\(request, "owner"\)/);
  assert.match(route, /if \(!isBm\(storeOf\(request\)\)\) return json\(404/);
  const store = readFileSync(new URL("../lib/meta-pixel-store.ts", import.meta.url), "utf8");
  assert.match(store, /if \(!isBm\(storeId\)\) throw new Error\("PIXEL_SETTING_IS_BM_ONLY"\)/);
});
