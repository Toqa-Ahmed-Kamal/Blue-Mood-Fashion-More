"use client";

// The admin's cancel reasons, read once per page and shared by every part of the dashboard that names them.
import { useEffect, useSyncExternalStore } from "react";

import { DEFAULT_CANCEL_REASONS, cancelReasonLabel, type CancelReasonItem } from "@/lib/analytics-report";

let reasons: readonly CancelReasonItem[] = DEFAULT_CANCEL_REASONS;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: readonly CancelReasonItem[]) {
  reasons = next;
  for (const listener of listeners) listener();
}

function load() {
  loading ??= fetch("/api/admin/cancel-reasons", { cache: "no-store" })
    .then((response) => response.json())
    .then((result: { success?: boolean; reasons?: CancelReasonItem[] }) => {
      if (result?.success && Array.isArray(result.reasons)) publish(result.reasons);
    })
    .catch(() => {
      loading = null; // try again next time a page asks
    });
  return loading;
}

/** Sets the list after a change saved from "أسباب الإلغاء". */
export function setCancelReasons(next: CancelReasonItem[]) {
  publish(next);
}

export function useCancelReasons() {
  const all = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => reasons,
    () => DEFAULT_CANCEL_REASONS,
  );
  useEffect(() => {
    void load();
  }, []);
  return { all, active: all.filter((item) => !item.removed), label: (id: string | null | undefined) => cancelReasonLabel(all, id) };
}
