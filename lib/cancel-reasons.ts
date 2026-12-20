// The admin's cancel reasons: add, rename, remove (kept, marked removed) and bring back. Pure (no I/O) and tested.
import { DEFAULT_CANCEL_REASONS, type CancelReasonItem } from "./analytics-report.ts";

export const MAX_CANCEL_REASONS = 40;
export const CANCEL_REASON_LABEL_MAX = 60;

export type CancelReasonChange =
  | { action: "add"; label: string }
  | { action: "rename"; id: string; label: string }
  | { action: "remove"; id: string }
  | { action: "restore"; id: string };

const cleanLabel = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** A stored list as read back (anything malformed dropped); the default list when there is none. */
export function readCancelReasons(raw: unknown): CancelReasonItem[] {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  if (!Array.isArray(value)) return DEFAULT_CANCEL_REASONS.map((item) => ({ ...item }));
  const seen = new Set<string>();
  const list: CancelReasonItem[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { id, label, removed } = item as Record<string, unknown>;
    const name = cleanLabel(label);
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id) || seen.has(id) || !name) continue;
    seen.add(id);
    list.push(removed === true ? { id, label: name.slice(0, CANCEL_REASON_LABEL_MAX), removed: true } : { id, label: name.slice(0, CANCEL_REASON_LABEL_MAX) });
  }
  return list;
}

/** The change from the admin's request body, or an error message. */
export function parseCancelReasonChange(body: unknown): CancelReasonChange | { error: string } {
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const id = typeof value.id === "string" ? value.id : "";
  if (value.action === "add") return { action: "add", label: cleanLabel(value.label) };
  if (value.action === "rename") return { action: "rename", id, label: cleanLabel(value.label) };
  if (value.action === "remove" || value.action === "restore") return { action: value.action, id };
  return { error: "طلب مش مفهوم." };
}

/** Applies one change. `newId` names an added reason. */
export function applyCancelReasonChange(list: readonly CancelReasonItem[], change: CancelReasonChange, newId: string): { reasons: CancelReasonItem[] } | { error: string } {
  const sameName = (label: string, except = "") => list.some((item) => item.id !== except && !item.removed && item.label === label);
  if (change.action === "add" || change.action === "rename") {
    if (!change.label) return { error: "اكتبي السبب." };
    if (change.label.length > CANCEL_REASON_LABEL_MAX) return { error: `السبب يبقى ${CANCEL_REASON_LABEL_MAX} حرف أو أقل.` };
  }
  if (change.action === "add") {
    if (sameName(change.label)) return { error: "السبب ده موجود." };
    // A removed reason with the same name comes back instead of a twin.
    const removed = list.find((item) => item.removed && item.label === change.label);
    if (removed) return { reasons: list.map((item) => (item.id === removed.id ? { id: item.id, label: item.label } : { ...item })) };
    if (list.length >= MAX_CANCEL_REASONS) return { error: `أقصى عدد ${MAX_CANCEL_REASONS} سبب.` };
    return { reasons: [...list.map((item) => ({ ...item })), { id: newId, label: change.label }] };
  }
  const target = list.find((item) => item.id === change.id);
  if (!target) return { error: "السبب ده مش موجود." };
  if (change.action === "rename") {
    if (sameName(change.label, target.id)) return { error: "فيه سبب تاني بنفس الاسم." };
    return { reasons: list.map((item) => (item.id === target.id ? { ...item, label: change.label } : { ...item })) };
  }
  if (change.action === "remove") {
    if (list.filter((item) => !item.removed).length <= 1) return { error: "لازم يفضل سبب واحد على الأقل." };
    return { reasons: list.map((item) => (item.id === target.id ? { ...item, removed: true } : { ...item })) };
  }
  if (target.removed && sameName(target.label)) return { error: "فيه سبب تاني بنفس الاسم." };
  return { reasons: list.map((item) => (item.id === target.id ? { id: item.id, label: item.label } : { ...item })) };
}
