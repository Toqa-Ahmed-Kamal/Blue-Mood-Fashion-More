import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { courierCollection } from "../lib/all-orders.ts";
import { parseShippingFees, sanitizeShippingFees, shippingFeeWrites } from "../lib/shipping-fees.ts";
import { findShippingRate, governorateShippingFee, originalShippingFee, setShippingFees, shippingForAddress, unpricedAreaNames, unservedAreasIn } from "../lib/shipping-rates.ts";

afterEach(() => setShippingFees({}));

test("a price set from the admin replaces the original; the others keep theirs", () => {
  setShippingFees({ "القاهرة": 65, "أسوان": null, "الجيزة": 0 });
  assert.equal(findShippingRate("القاهرة", "مدينة نصر").fee, 65);
  assert.equal(governorateShippingFee("القاهرة"), 65);
  assert.equal(governorateShippingFee("الجيزة"), 0, "0 = free, not 'no price'");
  assert.equal(governorateShippingFee("أسوان"), null, "price removed");
  assert.equal(governorateShippingFee("الإسكندرية"), 90);
  assert.equal(originalShippingFee("القاهرة"), 80);
  setShippingFees({});
  assert.equal(governorateShippingFee("القاهرة"), 80);
});

test("an unserved governorate gets a price once the admin sets one; unserved areas never do", () => {
  assert.equal(findShippingRate("شمال سيناء", "العريش").unserved, "محافظة سيناء");
  setShippingFees({ "شمال سيناء": 150, "القاهرة": 65 });
  assert.equal(findShippingRate("شمال سيناء", "العريش").fee, 150);
  assert.equal(findShippingRate("شمال سيناء", "العريش").unserved, undefined);
  assert.deepEqual(unservedAreasIn("شمال سيناء"), []);
  assert.equal(findShippingRate("جنوب سيناء", "دهب").fee, null, "the other Sinai governorate is not priced");
  assert.ok(unpricedAreaNames().includes("محافظة سيناء"));
  assert.equal(findShippingRate("القاهرة", "العاصمة الإدارية").fee, null);
  setShippingFees({ "شمال سيناء": 150, "جنوب سيناء": 160 });
  assert.ok(!unpricedAreaNames().includes("محافظة سيناء"));
});

test("an order whose shipping is set keeps it; one without uses the new price", () => {
  setShippingFees({ "القاهرة": 65 });
  const order = { total: 380, value: 300, shippingCost: 80, governorate: "القاهرة", deposit: null };
  assert.equal(courierCollection(order).amount, 380);
  assert.equal(courierCollection({ ...order, total: null, shippingCost: null }).amount, 365);
});

test("stored prices: read back, bad entries skipped; a price equal to the original is removed", () => {
  assert.deepEqual(parseShippingFees(["القاهرة", "65", "أسوان", "none", "الجيزة", "0", "الفيوم", "abc", "دمياط", "-5", "قنا", "", "Paris", "10"]), { "القاهرة": 65, "أسوان": null, "الجيزة": 0 });
  assert.deepEqual(parseShippingFees(null), {});
  assert.deepEqual(shippingFeeWrites({ "القاهرة": 80, "الجيزة": 70, "أسوان": null, "بني سويف": null }), { set: ["الجيزة", "70", "أسوان", "none"], remove: ["القاهرة", "بني سويف"] });
});

test("the admin's request is checked", () => {
  assert.deepEqual(sanitizeShippingFees({ fees: { "القاهرة": 65, "أسوان": null } }), { fees: { "القاهرة": 65, "أسوان": null } });
  for (const fees of [{}, [], null, { Paris: 10 }, { "القاهرة": -1 }, { "القاهرة": 1001 }, { "القاهرة": 10.5 }, { "القاهرة": "65" }]) {
    assert.ok("error" in sanitizeShippingFees({ fees }), JSON.stringify(fees));
  }
});

test("editing an order's address: the new governorate / area brings the same shipping as the checkout page", () => {
  assert.deepEqual(shippingForAddress("الإسكندرية", "سموحة"), { kind: "fee", fee: 90 });
  assert.deepEqual(shippingForAddress("الشرقية", ""), { kind: "fee", fee: 100 }, "no area yet: the governorate price");
  assert.deepEqual(shippingForAddress(" القاهرة ", "مدينة نصر"), { kind: "fee", fee: 80 }, "spaces around the name");
  // An unserved area / governorate: no price, like the checkout page.
  assert.deepEqual(shippingForAddress("السويس", "العين السخنة"), { kind: "confirm", unserved: "العين السخنة" });
  assert.deepEqual(shippingForAddress("شمال سيناء", "العريش"), { kind: "confirm", unserved: "محافظة سيناء" });
  // Half-typed or misspelled: nothing should change.
  assert.equal(shippingForAddress("الاسكن", ""), null);
  assert.equal(shippingForAddress("", "سموحة"), null);
  // Prices from "أسعار الشحن" count: changed, free (0), and removed.
  setShippingFees({ "الإسكندرية": 95, "الجيزة": 0, "أسوان": null, "شمال سيناء": 150 });
  assert.deepEqual(shippingForAddress("الإسكندرية", "سموحة"), { kind: "fee", fee: 95 });
  assert.deepEqual(shippingForAddress("الجيزة", "الدقي"), { kind: "fee", fee: 0 });
  assert.deepEqual(shippingForAddress("أسوان", ""), { kind: "confirm", unserved: null });
  assert.deepEqual(shippingForAddress("شمال سيناء", "العريش"), { kind: "fee", fee: 150 });
});
