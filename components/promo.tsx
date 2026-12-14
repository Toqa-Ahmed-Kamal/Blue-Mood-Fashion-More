"use client";

import { useSyncExternalStore } from "react";
import { Flame, Package, Timer } from "lucide-react";

import { piecesLabel } from "@/lib/format";
import { isSoldOut, nextPriceChange, statOf, type CatalogProduct } from "@/lib/site-data";

function subscribeToSeconds(onTick: () => void) {
  const id = window.setInterval(onTick, 1000);
  return () => window.clearInterval(id);
}
const nowInSeconds = () => Math.floor(Date.now() / 1000);
// The server has no clock to count with: render nothing there and start on the client.
const noTimeOnServer = () => null;

/**
 * Seconds left until the next change of the offer price (what: "offer") or of single pieces ("pieces"),
 * with that time; null on the server and when no such change is coming.
 */
function useSecondsToChange(what: "offer" | "pieces") {
  const now = useSyncExternalStore(subscribeToSeconds, nowInSeconds, noTimeOnServer);
  if (now === null) return null;
  const change = nextPriceChange(now * 1000);
  if (!change || !(what === "offer" ? change.offerChanges : change.piecesChange)) return null;
  const left = Math.floor(change.at / 1000) - now;
  return left > 0 ? { left, at: change.at } : null;
}

const pad = (value: number) => String(value).padStart(2, "0");

function splitTime(total: number) {
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/** Live countdown to the real offer end date. Hidden once the offer has ended. */
export function OfferCountdown({ variant = "chip" }: { variant?: "chip" | "bar" }) {
  const change = useSecondsToChange("offer");
  if (change === null) return null;
  const { left } = change;
  const { days, hours, minutes, seconds } = splitTime(left);
  const units = [
    ...(days > 0 ? [{ value: String(days), label: "يوم" }] : []),
    { value: pad(hours), label: "ساعة" },
    { value: pad(minutes), label: "دقيقة" },
    { value: pad(seconds), label: "ثانية" },
  ];
  const spoken = `العرض بيخلص بعد ${days > 0 ? `${days} يوم و` : ""}${hours} ساعة و${minutes} دقيقة`;

  return (
    <span className={`countdown countdown-${variant}`} role="timer" aria-label={spoken}>
      <span className="countdown-title"><Timer size={variant === "bar" ? 14 : 16} aria-hidden="true" /> {variant === "bar" ? "باقي" : "العرض بيخلص خلال"}</span>
      <span className="countdown-units" dir="rtl" aria-hidden="true">
        {units.map((unit) => (
          <span className="countdown-unit" key={unit.label}>
            <b key={unit.value}>{unit.value}</b>
            <small>{unit.label}</small>
          </span>
        ))}
      </span>
    </span>
  );
}

/** On each priced product while the countdown runs: the price holds until the end, then goes up. */
export function PriceCountdown() {
  const change = useSecondsToChange("pieces");
  if (change === null) return null;
  const { left, at } = change;
  const { days, hours, minutes, seconds } = splitTime(left);
  const clock = `${days > 0 ? `${days} يوم · ` : ""}${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return (
    <span className="price-countdown" role="timer" aria-label={`السعر ده لحد ما العرض يخلص، باقي ${hours} ساعة و${minutes} دقيقة`}>
      <Timer size={13} aria-hidden="true" /> السعر ده لحد {endLabel(at)} · باقي <b dir="ltr">{clock}</b>
    </span>
  );
}

/** "الساعة 5 العصر" / "الساعة 12 بالليل" style label of a time (Cairo). */
function endLabel(at: number) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "numeric", hourCycle: "h23" }).format(at));
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  const part = hour === 0 || hour >= 18 ? "بالليل" : hour < 12 ? "الصبح" : hour < 15 ? "الضهر" : "العصر";
  return `الساعة ${twelve} ${part}`;
}

/** True while the offer countdown is running (client only). */
export function useOfferIsRunning() {
  return useSecondsToChange("offer") !== null;
}

/** A sold count shows only from this many up: "اتباع منها ٣ قطع" reads as a piece nobody buys. */
export const MIN_SOLD_SHOWN = 20;

/** Pieces sold worth showing (the inventory's real count), or null. */
function soldShown(product: CatalogProduct) {
  const sold = statOf(product.id)?.sold ?? 0;
  return sold >= MIN_SOLD_SHOWN ? sold : null;
}

/** Pieces left worth showing, or null. */
function leftShown(product: CatalogProduct) {
  const left = statOf(product.id)?.left ?? null;
  return left !== null && left > 0 ? left : null;
}

/** Real numbers from the inventory: pieces sold so far (from 20 up) and pieces left. */
export function StockNumbers({ product }: { product: CatalogProduct }) {
  if (isSoldOut(product.id)) return null;
  const sold = soldShown(product);
  const left = leftShown(product);
  if (sold === null && left === null) return null;
  return (
    <span className="stock-numbers">
      {sold !== null && <span>اتباع منها {piecesLabel(sold)}</span>}
      {left !== null && <span className={left <= 3 ? "few" : undefined}><Package size={13} aria-hidden="true" /> {left <= 3 ? `باقي ${left.toLocaleString("ar-EG")} بس!` : `باقي منها ${piecesLabel(left)}`}</span>}
    </span>
  );
}

/**
 * Animated nudge on each product. Shows the real sold count when one is set in
 * site-data; otherwise a call to order before the real offer deadline (hidden after it).
 */
export function SocialProof({ product }: { product: CatalogProduct }) {
  // Real counts first: the inventory's sold pieces, else a count written on the product.
  const offerRunning = useOfferIsRunning();
  if (!isSoldOut(product.id) && (soldShown(product) !== null || leftShown(product) !== null)) return <StockNumbers product={product} />;
  const sold = product.soldCount && product.soldCount >= MIN_SOLD_SHOWN ? product.soldCount : null;
  // Without a real count, the nudge only points at the deadline — so it goes away with it.
  if (!sold && !offerRunning) return null;
  return (
    <span className="social-proof">
      <Flame size={14} className="social-proof-icon" aria-hidden="true" />
      <span>{sold ? `اتطلبت +${sold.toLocaleString("ar-EG")} مرة قبل كده` : "العرض قرب يخلص · اطلبيها دلوقتي"}</span>
    </span>
  );
}
