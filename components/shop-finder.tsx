"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Check, Search, SlidersHorizontal, X } from "lucide-react";

import { ProductCard } from "@/components/product-card";
import { AskWhatsAppText } from "@/components/whatsapp";
import { piecesLabel } from "@/lib/format";
import {
  activeCount,
  COLOURS,
  coloursOf,
  EMPTY_FILTER,
  filterCatalog,
  filterFromParams,
  filterToParams,
  fitsSize,
  isFiltering,
  PRICES,
  SIZES,
  SORTS,
  type CatalogFilter,
  type SortId,
} from "@/lib/catalog-filter";
import { categoryInfo, categoryOrder, productsIn, type CatalogCategory, type CatalogProduct } from "@/lib/site-data";

type Toggleable = "categories" | "colours" | "sizes" | "prices";

const toggleIn = <T,>(list: readonly T[], item: T) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);

/** All the pieces on the store, section by section in the store's order. */
function storeProducts() {
  return categoryOrder.flatMap((category) => productsIn(category));
}

/** Reads the filter from the address (also when a menu link like "/?size=big#shop" is followed on the home page). */
function ParamsListener({ onParams }: { onParams: (params: URLSearchParams) => void }) {
  const params = useSearchParams();
  const key = params.toString();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    onParams(new URLSearchParams(key));
  }, [key, onParams]);
  return null;
}

/** Search box, filters and the matching pieces. While nothing is searched, the page shows its sections as usual. */
export function useShopFinder() {
  const [filter, setFilterState] = useState<CatalogFilter>(EMPTY_FILTER);
  const written = useRef("");
  const categories = categoryOrder.filter((category) => productsIn(category).length > 0);

  const onParams = useCallback((params: URLSearchParams) => {
    const next = params.toString();
    if (next === written.current) return;
    written.current = next;
    setFilterState(filterFromParams(params, categoryOrder));
  }, []);

  // Old links to the removed "بيج سايز" section (/#big-size, maybe in ads) open the Big Size filter.
  useEffect(() => {
    if (window.location.hash !== "#big-size") return;
    setFilterState({ ...EMPTY_FILTER, sizes: ["big"] });
    window.requestAnimationFrame(() => document.getElementById("shop")?.scrollIntoView());
  }, []);

  function setFilter(next: CatalogFilter) {
    setFilterState(next);
    const query = filterToParams(next).toString();
    written.current = query;
    // Same page, no new visit: only the address changes, so the search can be shared.
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  return { filter, setFilter, categories, listener: <Suspense fallback={null}><ParamsListener onParams={onParams} /></Suspense> };
}

export function ShopFinder({ filter, setFilter, categories, onQuickView }: {
  filter: CatalogFilter;
  setFilter: (filter: CatalogFilter) => void;
  categories: CatalogCategory[];
  onQuickView: (product: CatalogProduct) => void;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const all = storeProducts();
  const results = filterCatalog(all, filter);
  const filtering = isFiltering(filter);
  const count = activeCount(filter);
  const toggle = (key: Toggleable, value: string) => setFilter(Object.assign({ ...filter }, { [key]: toggleIn(filter[key] as string[], value) }));

  // Only the choices that have pieces right now.
  const colours = COLOURS.filter((colour) => all.some((product) => coloursOf(product).includes(colour.id)));
  const sizes = SIZES.filter((size) => all.some((product) => fitsSize(product, size.id)));
  const bigSizeCount = all.filter((product) => fitsSize(product, "big")).length;

  return (
    <section className="finder-section" id="shop" aria-label="دوري على قطعة">
      <div className="container">
        <div className="finder-bar">
          <label className="finder-search">
            <Search size={19} aria-hidden="true" />
            <span className="sr-only">دوري على قطعة</span>
            <input
              type="search"
              inputMode="search"
              enterKeyHint="search"
              placeholder="دوري على قطعة… بيجاما رمادي، بلانكيت ستيتش"
              value={filter.q}
              maxLength={80}
              onChange={(event) => setFilter({ ...filter, q: event.target.value })}
            />
            {filter.q && (
              <button type="button" className="finder-clear-q" onClick={() => setFilter({ ...filter, q: "" })} aria-label="امسحي البحث"><X size={16} /></button>
            )}
          </label>
          <button type="button" className={`finder-toggle${panelOpen ? " open" : ""}`} onClick={() => setPanelOpen((open) => !open)} aria-expanded={panelOpen} aria-controls="finder-panel">
            <SlidersHorizontal size={18} aria-hidden="true" /> فلترة{count > 0 && <span className="finder-count">{count}</span>}
          </button>
        </div>

        <div className="finder-quick" aria-label="اختيارات سريعة">
          {bigSizeCount > 0 && (
            <button type="button" aria-pressed={filter.sizes.includes("big")} className={filter.sizes.includes("big") ? "chip on" : "chip"} onClick={() => toggle("sizes", "big")}>
              بيج سايز · {bigSizeCount.toLocaleString("ar-EG")}
            </button>
          )}
          <button type="button" aria-pressed={filter.inStock} className={filter.inStock ? "chip on" : "chip"} onClick={() => setFilter({ ...filter, inStock: !filter.inStock })}>المتاح بس</button>
          {PRICES.slice(0, 1).map((price) => (
            <button type="button" key={price.id} aria-pressed={filter.prices.includes(price.id)} className={filter.prices.includes(price.id) ? "chip on" : "chip"} onClick={() => toggle("prices", price.id)}>{price.label} جنيه</button>
          ))}
          {categories.map((category) => (
            <button type="button" key={category} aria-pressed={filter.categories.includes(category)} className={filter.categories.includes(category) ? "chip on" : "chip"} onClick={() => toggle("categories", category)}>{categoryInfo[category].label}</button>
          ))}
        </div>

        {panelOpen && (
          <div className="finder-panel" id="finder-panel">
            <fieldset>
              <legend>السعر</legend>
              <div className="chip-row">
                {PRICES.map((price) => (
                  <button type="button" key={price.id} aria-pressed={filter.prices.includes(price.id)} className={filter.prices.includes(price.id) ? "chip on" : "chip"} onClick={() => toggle("prices", price.id)}>{price.label} جنيه</button>
                ))}
              </div>
            </fieldset>
            {colours.length > 0 && (
              <fieldset>
                <legend>اللون</legend>
                <div className="chip-row">
                  {colours.map((colour) => (
                    <button type="button" key={colour.id} aria-pressed={filter.colours.includes(colour.id)} className={filter.colours.includes(colour.id) ? "chip swatch-chip on" : "chip swatch-chip"} onClick={() => toggle("colours", colour.id)}>
                      <span className="swatch" style={{ background: colour.swatch }} aria-hidden="true" /> {colour.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {sizes.length > 0 && (
              <fieldset>
                <legend>المقاس</legend>
                <div className="chip-row">
                  {sizes.map((size) => (
                    <button type="button" key={size.id} aria-pressed={filter.sizes.includes(size.id)} className={filter.sizes.includes(size.id) ? "chip on" : "chip"} onClick={() => toggle("sizes", size.id)}>{size.label}</button>
                  ))}
                </div>
              </fieldset>
            )}
            <fieldset>
              <legend>الترتيب</legend>
              <div className="chip-row">
                {SORTS.map((sort) => (
                  <button type="button" key={sort.id || "store"} aria-pressed={filter.sort === sort.id} className={filter.sort === sort.id ? "chip on" : "chip"} onClick={() => setFilter({ ...filter, sort: sort.id as SortId })}>{sort.label}</button>
                ))}
              </div>
            </fieldset>
            <div className="finder-panel-actions">
              <button type="button" className="btn btn-primary" onClick={() => setPanelOpen(false)}>
                <Check size={17} aria-hidden="true" /> {filtering ? `شوفي ${piecesLabel(results.length)}` : "تمام"}
              </button>
              {(count > 0 || filter.sort) && <button type="button" className="btn btn-outline" onClick={() => setFilter({ ...EMPTY_FILTER, q: filter.q })}>امسحي الفلاتر</button>}
            </div>
          </div>
        )}
      </div>

      {filtering && (
        <div className="container catalog-section finder-results" aria-live="polite">
          <header className="finder-results-head">
            <h2>{results.length > 0 ? `لقينا ${piecesLabel(results.length)}` : "مفيش قطع بالمواصفات دي"}</h2>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setFilter(EMPTY_FILTER); setPanelOpen(false); }}>
              <X size={15} aria-hidden="true" /> رجوع لكل القطع
            </button>
          </header>
          {results.length > 0 ? (
            <div className="product-grid">
              {results.map((product) => <ProductCard key={product.id} product={product} onQuickView={onQuickView} />)}
            </div>
          ) : (
            <p className="finder-empty">جربي كلمة تانية أو شيلي فلتر. ولو بتدوري على حاجة معينة <AskWhatsAppText /></p>
          )}
        </div>
      )}
    </section>
  );
}
