// What an order looked like before each edit from the dashboard (pure, tested). Shared by Blue Mood's orders (site
// and Telegram) and every other store's orders.
//
// - Each save that changes something adds one entry: when, who, and each changed field as text "before" / "after".
// - Only the fields a person edits are compared (customer, address, pieces, offer, shipping, total); status,
//   deposit, shipping steps… have their own marks and are not "edits".
// - The entries hold customer details, so they are stored with them (encrypted), never in the clear.
// - History starts with this feature: an order edited before it has no "before" to show.

export const EDIT_FIELDS = [
  { id: "customerName", label: "الاسم" },
  { id: "phone", label: "رقم الهاتف" },
  { id: "alternatePhone", label: "رقم آخر" },
  { id: "governorate", label: "المحافظة" },
  { id: "area", label: "المنطقة" },
  { id: "address", label: "العنوان" },
  { id: "notes", label: "الملاحظات" },
  { id: "offer", label: "العرض" },
  { id: "items", label: "المنتجات" },
  { id: "shipping", label: "الشحن" },
  { id: "total", label: "الإجمالي" },
] as const;
export type EditField = (typeof EDIT_FIELDS)[number]["id"];
export const editFieldLabel = (field: EditField) => EDIT_FIELDS.find((item) => item.id === field)?.label ?? field;

export type OrderEditChange = { field: EditField; before: string; after: string };
export type OrderEditEntry = { at: string; by: string; changes: OrderEditChange[] };

/** The editable part of an order, whatever store it comes from. */
export type OrderSnapshot = {
  customerName: string;
  phone: string;
  alternatePhone?: string;
  governorate: string;
  area: string;
  address: string;
  notes: string;
  offer?: string;
  items: { name: string; detail: string; quantity: number; unitPrice: number | null }[];
  shipping: number | null;
  total: number | null;
};

/** Kept per order (the oldest go first). */
export const MAX_EDITS = 50;

const amount = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(Math.round(value * 100) / 100));

/** One piece per line: "name (detail) · الكمية 2 · السعر 500" (words between the numbers keep them in order in RTL). */
export function itemsText(items: OrderSnapshot["items"]) {
  return items
    .map((item) => `${item.name}${item.detail ? ` (${item.detail})` : ""} · الكمية ${item.quantity}${item.unitPrice === null ? " · ضمن العرض" : ` · السعر ${amount(item.unitPrice)}`}`)
    .join("\n");
}

function fieldValues(order: OrderSnapshot): Record<EditField, string> {
  return {
    customerName: order.customerName.trim(),
    phone: order.phone.trim(),
    alternatePhone: (order.alternatePhone ?? "").trim(),
    governorate: order.governorate.trim(),
    area: order.area.trim(),
    address: order.address.trim(),
    notes: order.notes.trim(),
    offer: (order.offer ?? "").trim(),
    items: itemsText(order.items),
    shipping: amount(order.shipping),
    total: amount(order.total),
  };
}

/** The fields that differ, in the fixed order of EDIT_FIELDS. */
export function diffOrder(before: OrderSnapshot, after: OrderSnapshot): OrderEditChange[] {
  const a = fieldValues(before);
  const b = fieldValues(after);
  return EDIT_FIELDS.flatMap(({ id }) => (a[id] === b[id] ? [] : [{ field: id, before: a[id], after: b[id] }]));
}

/** The history with this save added (unchanged when nothing changed). */
export function withEdit(history: readonly OrderEditEntry[] | undefined, before: OrderSnapshot, after: OrderSnapshot, by: string, now = new Date()): OrderEditEntry[] {
  const list = parseEdits(history);
  const changes = diffOrder(before, after);
  if (changes.length === 0) return list;
  return [...list, { at: now.toISOString(), by: by.trim().slice(0, 80), changes }].slice(-MAX_EDITS);
}

const isField = (value: unknown): value is EditField => EDIT_FIELDS.some((item) => item.id === value);

/** Stored history, checked (anything malformed is dropped). */
export function parseEdits(raw: unknown): OrderEditEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-MAX_EDITS).flatMap((item): OrderEditEntry[] => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    if (typeof entry.at !== "string" || !Number.isFinite(Date.parse(entry.at)) || !Array.isArray(entry.changes)) return [];
    const changes = entry.changes.flatMap((change): OrderEditChange[] => {
      const row = change && typeof change === "object" ? (change as Record<string, unknown>) : {};
      return isField(row.field) && typeof row.before === "string" && typeof row.after === "string" ? [{ field: row.field, before: row.before, after: row.after }] : [];
    });
    return changes.length ? [{ at: entry.at, by: typeof entry.by === "string" ? entry.by : "", changes }] : [];
  });
}

/** Pieces as lines, to show what was removed and what was added. */
export function itemsDiff(before: string, after: string) {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  const left = [...b];
  const removed: string[] = [];
  for (const line of a) {
    const index = left.indexOf(line);
    if (index >= 0) left.splice(index, 1);
    else removed.push(line);
  }
  return { removed, added: left };
}
