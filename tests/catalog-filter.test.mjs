// Search and filters of the store's home page (lib/catalog-filter.ts) and the piece counts' wording.
import assert from "node:assert/strict";
import test from "node:test";

import { coloursOf, EMPTY_FILTER, filterCatalog, filterFromParams, filterToParams, normalizeArabic } from "../lib/catalog-filter.ts";
import { piecesLabel } from "../lib/format.ts";
import { egyptianMobile } from "../lib/order-flow.ts";
import { categoryOrder, isSoldOut, setBigSize, setSoldOut, visibleCatalog } from "../lib/site-data.ts";

const names = (filter) => filterCatalog(visibleCatalog, { ...EMPTY_FILTER, ...filter }).map((product) => product.name);

test("spelling does not matter: hamza, taa marbuta and tashkeel", () => {
  assert.equal(normalizeArabic("إسدال قطيفة"), normalizeArabic("اسدال قطيفه"));
  assert.ok(names({ q: "اسدال" }).length > 0);
});

test("every typed word must match: 'بيجاما رمادي' finds grey pajamas only", () => {
  const found = names({ q: "بيجاما رمادي" });
  assert.ok(found.length > 0);
  assert.ok(found.every((name) => name.includes("بيجاما")));
});

test("colours are whole words: 'لبني' is light blue, not brown", () => {
  assert.deepEqual(coloursOf({ name: "بلانكيت لبني بطبعة ستيتش وقلوب", imageAlt: "" }), ["light-blue"]);
  assert.deepEqual(coloursOf({ name: "بلانكيت بطبعة زيبرا بيج ورمادي", imageAlt: "" }).sort(), ["beige", "grey"]);
});

test("price and in-stock filters", () => {
  setSoldOut([]);
  const cheap = filterCatalog(visibleCatalog, { ...EMPTY_FILTER, prices: ["over-400"] });
  assert.ok(cheap.length > 0);
  const sold = visibleCatalog[0].id;
  setSoldOut([sold]);
  assert.ok(!filterCatalog(visibleCatalog, { ...EMPTY_FILTER, inStock: true }).some((product) => product.id === sold));
  assert.ok(isSoldOut(sold));
  setSoldOut([]);
});

test("big size filter follows the admin's list", () => {
  setBigSize([visibleCatalog[3].id]);
  assert.deepEqual(filterCatalog(visibleCatalog, { ...EMPTY_FILTER, sizes: ["big"] }).map((product) => product.id), [visibleCatalog[3].id]);
  setBigSize([]);
});

test("the filter goes into the address and back, unknown values dropped", () => {
  const filter = { ...EMPTY_FILTER, q: "ستيتش", colours: ["pink"], sizes: ["big"], inStock: true, sort: "price-asc" };
  const back = filterFromParams(new URLSearchParams(filterToParams(filter).toString()), categoryOrder);
  assert.deepEqual(back, { ...filter, categories: [], prices: [] });
  assert.deepEqual(filterFromParams(new URLSearchParams("colour=rainbow&cat=shoes"), categoryOrder).colours, []);
});

test("Arabic piece counts: ٧ قطع, ١٢ قطعة", () => {
  assert.equal(piecesLabel(1), "قطعة واحدة");
  assert.equal(piecesLabel(2), "قطعتين");
  assert.equal(piecesLabel(7), "٧ قطع");
  assert.equal(piecesLabel(12), "١٢ قطعة");
});

test("checkout phone: an Egyptian mobile of 11 digits starting 01", () => {
  assert.equal(egyptianMobile("01022590557"), "01022590557");
  assert.equal(egyptianMobile("٠١٠٢٢٥٩٠٥٥٧"), "01022590557");
  assert.equal(egyptianMobile("010 2259-0557"), "01022590557");
  assert.equal(egyptianMobile("+20 102 259 0557"), "01022590557");
  assert.equal(egyptianMobile("00201022590557"), "01022590557");
  assert.equal(egyptianMobile("1022590557"), "01022590557");
  assert.equal(egyptianMobile("0102259055"), null, "10 digits");
  assert.equal(egyptianMobile("010225905571"), null, "12 digits");
  assert.equal(egyptianMobile("01322590557"), null, "no 013 network");
  assert.equal(egyptianMobile("0223456789"), null, "landline");
  assert.equal(egyptianMobile(""), null);
});
