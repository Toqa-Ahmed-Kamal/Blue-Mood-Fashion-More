export function formatEGP(value: number) {
  return `${value.toLocaleString("en-US")} ج.م`;
}

/**
 * "١ قطعة", "٢ قطعتين"… in Egyptian Arabic: 3 to 10 take "قطع", 11 and up "قطعة" again.
 * Arabic-Indic digits, as the store shows its counts.
 */
export function piecesLabel(count: number) {
  const digits = count.toLocaleString("ar-EG");
  if (count === 1) return "قطعة واحدة";
  if (count === 2) return "قطعتين";
  return `${digits} ${count >= 3 && count <= 10 ? "قطع" : "قطعة"}`;
}
