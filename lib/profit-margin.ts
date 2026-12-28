// "هامش الربح %": a profit as a share of the sale it came from (read only, nothing is stored).
// Pure and tested (tests/profit-margin.test.mjs). The amounts come from lib/finance.ts unchanged.

/** profit ÷ sales × 100, one decimal. null when there is no sale to divide by (shown as "—", never NaN or ∞). */
export function profitMarginPercent(profit: number, sales: number): number | null {
  if (!Number.isFinite(profit) || !Number.isFinite(sales) || sales <= 0) return null;
  const percent = Math.round((profit / sales) * 1000) / 10;
  return Object.is(percent, -0) ? 0 : percent;
}

/** "23.5%", "− 12%" for a loss, "—" when there is none. */
export function formatPercent(percent: number | null): string {
  if (percent === null) return "—";
  const text = `${Math.abs(percent).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
  return percent < 0 ? `− ${text}` : text;
}
