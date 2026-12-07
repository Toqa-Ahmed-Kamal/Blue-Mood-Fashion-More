// "This order was edited": a mark with, when opened, each edit (when, who) and what each field was before / after.
// Dashboard only (Blue Mood and every other store); neutral texts. The invoice shows the order as it is now.
import { History } from "lucide-react";
import { editFieldLabel, itemsDiff, type OrderEditEntry } from "@/lib/order-history";

const when = (iso: string) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
// An empty value: not set yet (shipping, total) or left blank (the others). Shown plain, never struck through.
const EMPTY = (field: string) => (field === "shipping" || field === "total" ? "غير محدد" : "فارغ");

export function OrderEditHistory({ edits }: { edits: readonly OrderEditEntry[] }) {
  if (edits.length === 0) return null;
  const last = edits.at(-1)!;
  return (
    <details className="order-edits">
      <summary><History size={14} aria-hidden="true" /> تم تعديل الطلب{edits.length > 1 ? ` ${edits.length} مرات` : ""} · آخر تعديل {when(last.at)} — اعرض ما تغيّر</summary>
      <ol>
        {edits.toReversed().map((entry) => (
          <li key={entry.at}>
            <p className="order-edits-when">{when(entry.at)}{entry.by && <> · بواسطة {entry.by}</>}</p>
            <dl>
              {entry.changes.map((change) => {
                if (change.field === "items") {
                  const { removed, added } = itemsDiff(change.before, change.after);
                  return (
                    <div key={change.field}>
                      <dt>{editFieldLabel(change.field)}</dt>
                      <dd className="order-edits-lines">
                        {removed.map((line, index) => <span key={`r${index}`} className="order-edits-before">− {line}</span>)}
                        {added.map((line, index) => <span key={`a${index}`} className="order-edits-after">+ {line}</span>)}
                      </dd>
                    </div>
                  );
                }
                return (
                  <div key={change.field}>
                    <dt>{editFieldLabel(change.field)}</dt>
                    <dd>{change.before ? <span className="order-edits-before">{change.before}</span> : <span className="order-edits-empty">{EMPTY(change.field)}</span>} ← {change.after ? <span className="order-edits-after">{change.after}</span> : <span className="order-edits-empty">{EMPTY(change.field)}</span>}</dd>
                  </div>
                );
              })}
            </dl>
          </li>
        ))}
      </ol>
    </details>
  );
}
