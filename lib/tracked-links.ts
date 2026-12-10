// "لينكات المتابعة": a link the owner sends to a few people, to see later what they did on the store (pages,
// products opened, cart, checkout, order). Pure, shared by the browser and the server.
//
// A link is the store's address with `utm_medium=tracked` and its code in `utm_campaign`. A visit that came by such
// a link adds the visitor's anonymous ID to that link's list; the dashboard then shows each visitor's journey (the
// same anonymous steps the store already keeps for 30 days). Nothing personal is stored.
import type { JourneyEntry } from "./journey.ts";

export const TRACKED_MEDIUM = "tracked";
export const TRACKED_SOURCE = "link";
export const MAX_TRACKED_LINKS = 50;
/** Visitors shown per link (the latest ones). */
export const MAX_LINK_VISITORS = 50;
const CODE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A code typed by the owner → lowercase letters, digits and dashes (null when nothing is left). */
export function sanitizeLinkCode(raw: unknown) {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return CODE.test(code) ? code : null;
}

/** The link's code when a visit came by a tracking link. */
export function trackedLinkCode(touch: { utmMedium: string; utmCampaign: string }) {
  const code = touch.utmCampaign.toLowerCase();
  return touch.utmMedium.toLowerCase() === TRACKED_MEDIUM && CODE.test(code) ? code : null;
}

/** The address to send. */
export function trackedLinkUrl(origin: string, code: string) {
  return `${origin.replace(/\/+$/, "")}/?utm_source=${TRACKED_SOURCE}&utm_medium=${TRACKED_MEDIUM}&utm_campaign=${code}`;
}

/** What a visitor did, in numbers: pages opened, products opened and added (each once), checkout, orders. */
export function journeySummary(entries: readonly JourneyEntry[]) {
  const viewed = new Set<string>();
  const added = new Set<string>();
  let pages = 0;
  let checkout = false;
  const orders: string[] = [];
  for (const entry of entries) {
    if (entry.e === "page") pages += 1;
    else if (entry.e === "view") viewed.add(entry.p);
    else if (entry.e === "add") added.add(entry.p);
    else if (entry.e === "checkout") checkout = true;
    else if (entry.e === "order") orders.push(entry.o);
  }
  return { pages, viewed: [...viewed], added: [...added], checkout, orders };
}
