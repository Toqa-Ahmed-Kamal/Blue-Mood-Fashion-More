"use client";

// A store's own visit counting and its own Meta (Facebook) Pixel, for stores other than Blue Mood. Nothing here
// uses Blue Mood's pixel or visits; a store without a pixel ID loads no Facebook code.
import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

type PixelWindow = Window & { fbq?: (...args: unknown[]) => void; __storePixelPath?: string };

const randomId = () => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 24);
};

function browserId(storage: Storage, name: string) {
  try {
    const saved = storage.getItem(name);
    if (saved && /^[A-Za-z\d_-]{12,40}$/.test(saved)) return saved;
    const made = randomId();
    storage.setItem(name, made);
    return made;
  } catch {
    return randomId();
  }
}

/** Sends a standard pixel event when the store has a pixel; never breaks the page. */
export function pixelTrack(event: "AddToCart" | "InitiateCheckout" | "Lead" | "Contact", params: Record<string, unknown>, eventId?: string) {
  if (typeof window === "undefined") return;
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq !== "function") return;
  try {
    if (eventId) fbq("track", event, { currency: "EGP", ...params }, { eventID: eventId });
    else fbq("track", event, { currency: "EGP", ...params });
  } catch {
    // Tracking never breaks the store.
  }
}

/** Once per tab for this key (a refresh doesn't send it again). */
export function pixelOnce(name: string, send: () => void) {
  try {
    if (window.sessionStorage.getItem(`store-pixel:${name}`)) return;
    window.sessionStorage.setItem(`store-pixel:${name}`, "1");
  } catch {
    // Private mode: still send once for this render.
  }
  send();
}

function pageOf(path: string): { page: "home" | "product" | "checkout" | "other"; productId: string | null } {
  if (path === "/") return { page: "home", productId: null };
  if (path === "/checkout") return { page: "checkout", productId: null };
  const product = /^\/p\/([^/]+)$/.exec(path);
  return product ? { page: "product", productId: decodeURIComponent(product[1]) } : { page: "other", productId: null };
}

/** Counts the page view (anonymously) and loads the store's own pixel when it has one. */
export function StoreTracking({ pixelId }: { pixelId: string }) {
  const path = usePathname();
  const pixel = /^\d{5,20}$/.test(pixelId) ? pixelId : "";

  useEffect(() => {
    const { page, productId } = pageOf(path);
    const body = JSON.stringify({ sessionId: browserId(window.sessionStorage, "store-session"), visitorId: browserId(window.localStorage, "store-visitor"), page, productId, url: window.location.href, referrer: document.referrer });
    void fetch("/api/shop/visit", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
    // Page views after the first (the base code sends the first one).
    const pixelWindow = window as PixelWindow;
    if (pixel && pixelWindow.fbq && pixelWindow.__storePixelPath !== undefined && pixelWindow.__storePixelPath !== path) {
      pixelWindow.__storePixelPath = path;
      pixelWindow.fbq("track", "PageView");
    }
  }, [path, pixel]);

  if (!pixel) return null;
  const base = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
document,'script','https://connect.facebook.net/en_US/fbevents.js');
if (!window.__storePixelInit) {
  window.__storePixelInit = true;
  fbq('init', ${JSON.stringify(pixel)});
  fbq('track', 'PageView');
  window.__storePixelPath = window.location.pathname;
}`;
  return <Script id="store-pixel-base" strategy="afterInteractive">{base}</Script>;
}
