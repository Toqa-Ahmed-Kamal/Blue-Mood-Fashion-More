// Pricing calculator of a store other than Blue Mood (pure, tested): what one piece really costs with its share
// of the expenses, and the price that gives the wanted profit. For planning only: it never changes a price.

export type PricingInput = {
  /** Expenses to spread over the pieces (EGP). */
  expenses: number;
  /** Pieces the expenses are spread over. */
  pieces: number;
  /** Wanted profit, % on top of the full cost of a piece. */
  profitPercent: number;
};

export type PricingRow = {
  productId: string;
  name: string;
  cost: number;
  expenseShare: number;
  fullCost: number;
  price: number;
  profit: number;
  /** Current profit as % of the full cost. */
  profitPercent: number;
  /** Price that gives the wanted profit, rounded up to 5 EGP. */
  suggestedPrice: number;
};

const round = (value: number) => Math.round(value * 100) / 100;
const roundUpTo5 = (value: number) => Math.ceil(value / 5) * 5;
const positive = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Every product with a cost, in the order given. */
export function pricingRows(products: readonly { id: string; name: string; cost: number | null; price: number }[], input: PricingInput): PricingRow[] {
  const pieces = Math.round(positive(input.pieces));
  const share = pieces > 0 ? positive(input.expenses) / pieces : 0;
  const percent = positive(input.profitPercent);
  return products.flatMap((product) => {
    if (product.cost === null || !(product.cost > 0)) return [];
    const fullCost = round(product.cost + share);
    const profit = round(product.price - fullCost);
    return [{
      productId: product.id,
      name: product.name,
      cost: product.cost,
      expenseShare: round(share),
      fullCost,
      price: product.price,
      profit,
      profitPercent: fullCost > 0 ? Math.round((profit / fullCost) * 1000) / 10 : 0,
      suggestedPrice: roundUpTo5(fullCost * (1 + percent / 100)),
    }];
  });
}
