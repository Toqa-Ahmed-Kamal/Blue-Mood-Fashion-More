"use client";

import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";

import { trackContact } from "@/lib/meta-pixel";
import { createWhatsAppUrl } from "@/lib/order-flow";
import { categoryInfo, type CatalogProduct } from "@/lib/site-data";

/** The same Blue Mood number the order confirmation goes to (lib/order-flow.ts). */
const GENERAL_QUESTION = "أهلاً Blue Mood، عندي سؤال 🤍";

/** Message for "ask about this piece": its name, and its own page so the store sees exactly which one. */
export function askAboutText(product: Pick<CatalogProduct, "id" | "name" | "category">, origin?: string) {
  const link = origin ? `\n${origin}/p/${encodeURIComponent(product.id)}` : "";
  return `أهلاً Blue Mood، عايزة أسأل عن ${categoryInfo[product.category].singular}: ${product.name}${link}`;
}

const pageOrigin = () => (typeof window === "undefined" ? undefined : window.location.origin);

/** Fixed bottom bars (cart bar, offer tray) that the floating button has to sit above. */
const BOTTOM_BARS = ".cart-bar, .builder-tray";

function useBottomBarHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bar = document.querySelector(BOTTOM_BARS);
        setHeight(bar ? Math.round(bar.getBoundingClientRect().height) : 0);
      });
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return height;
}

/** Round WhatsApp button that stays on screen (phone and desktop), above any bottom bar. */
export function WhatsAppFloat() {
  const lift = useBottomBarHeight();
  return (
    <a
      className="wa-float"
      href={createWhatsAppUrl(GENERAL_QUESTION)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="كلمينا على واتساب"
      style={lift ? { bottom: `${lift + 14}px` } : undefined}
      onClick={() => trackContact()}
    >
      <MessageCircle size={26} aria-hidden="true" />
      <span className="wa-float-label">اسألينا على واتساب</span>
    </a>
  );
}

/** "اسألي عن القطعة دي" link: opens WhatsApp with the piece's name (and its page) already written. */
export function AskOnWhatsApp({ product, variant = "link", withLink = false }: {
  product: CatalogProduct;
  variant?: "link" | "button";
  /** Add the piece's own page to the message (only once /p/<id> exists). */
  withLink?: boolean;
}) {
  return (
    <a
      className={variant === "button" ? "btn btn-whatsapp btn-block" : "ask-wa"}
      href={createWhatsAppUrl(askAboutText(product))}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        trackContact(product.id);
        // The page address is only known in the browser: put it in just before WhatsApp opens.
        if (withLink) event.currentTarget.href = createWhatsAppUrl(askAboutText(product, pageOrigin()));
      }}
    >
      <MessageCircle size={variant === "button" ? 18 : 14} aria-hidden="true" /> اسألي عن القطعة دي على واتساب
    </a>
  );
}

/** Inline "ابعتيلنا على واتساب" link inside a sentence. */
export function AskWhatsAppText({ text = "ابعتيلنا على واتساب" }: { text?: string }) {
  return (
    <a className="inline-wa" href={createWhatsAppUrl(GENERAL_QUESTION)} target="_blank" rel="noopener noreferrer" onClick={() => trackContact()}>
      {text}
    </a>
  );
}
