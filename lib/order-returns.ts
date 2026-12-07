// Pieces the customer gave back from a received order (مرتجع جزئي). Pure, tested.
//
// The order keeps every piece it was placed with (that is its history: ordered 1, 2 and 3). Each return
// says which piece came back, how many, how much comes off the order, and where the piece is now:
//   - with_customer: she still has it and will send it back;
//   - with_courier:  the shipping company has it, on its way back to us;
//   - in_stock:      it reached us and is back in the stock.
// A returned piece is never a sale (sales, factory cost, profit, pieces sold, the factory summary all leave it
// out). The stock gets it back only once it is "in_stock", from the time it was marked so.
//
// What she got for it (outcome):
//   - refund:   her money back for the piece (the amount above);
//   - exchange: another piece from the store instead (`swap`), at its own price: the difference is paid by her
//               (new piece dearer) or given back to her (cheaper). The new piece is a sale (stock, cost, profit).
// Who handled the money (via):
//   - courier: through the shipping company (it collected less, or took the difference on its trip): what the
//              company owes follows the order's value, as before;
//   - me:      the store, directly (cash / transfer): the company collected the order as it was, so it still owes
//              that, and the difference is between the store and her.
// A return saved before these existed is a refund through the shipping company (how it was counted then).

export const RETURN_STATES = [
  { id: "with_customer", label: "لسه عند العميلة (هترجعها)", short: "عند العميلة" },
  { id: "with_courier", label: "لسه عند شركة الشحن", short: "عند شركة الشحن" },
  { id: "in_stock", label: "وصلتنا ورجعت المخزن", short: "رجعت المخزن" },
] as const;
export type ReturnState = (typeof RETURN_STATES)[number]["id"];

export type PieceReturn = {
  id: string;
  modelId: string;
  quantity: number;
  /** What comes off the order for these pieces (EGP, ≥ 0). */
  amount: number;
  state: ReturnState;
  /** When the return was first recorded. */
  at: string;
  /** When it reached its current state (for in_stock: when it came back to the stock). */
  stateAt: string;
  note: string;
  /** What she got for it (absent = refund). */
  outcome?: ReturnOutcome;
  /** Who gave / took the money (absent = the shipping company). */
  via?: ReturnVia;
  /** The piece she took instead (outcome "exchange" only). */
  swap?: PieceSwap;
};

export const RETURN_OUTCOMES = [
  { id: "refund", label: "رجّعتلها فلوسها" },
  { id: "exchange", label: "استبدلتها بقطعة تانية" },
] as const;
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number]["id"];
export const RETURN_VIAS = [
  { id: "courier", label: "عن طريق شركة الشحن" },
  { id: "me", label: "أنا مباشرة (كاش / تحويل)" },
] as const;
export type ReturnVia = (typeof RETURN_VIAS)[number]["id"];
export const isReturnOutcome = (value: unknown): value is ReturnOutcome => RETURN_OUTCOMES.some((item) => item.id === value);
export const isReturnVia = (value: unknown): value is ReturnVia => RETURN_VIAS.some((item) => item.id === value);

/** The pieces taken instead: product, how many, their price (all of them), factory cost per piece (taken when saved). */
export type PieceSwap = { modelId: string; quantity: number; price: number; cost: number | null; at: string };

export const MAX_RETURNS = 40;
const ID_PATTERN = /^r[\da-z]{4,24}$/;

export function isReturnState(value: unknown): value is ReturnState {
  return RETURN_STATES.some((state) => state.id === value);
}

export function returnStateLabel(state: ReturnState, short = false) {
  const found = RETURN_STATES.find((item) => item.id === state)!;
  return short ? found.short : found.label;
}

const newId = () => `r${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

/**
 * Checks the full list of returns sent by the admin against the order's pieces. Existing returns (same id)
 * keep their first time; the state time moves only when the state changes. Returns the clean list or an Arabic message.
 */
export function sanitizeReturns(
  raw: unknown,
  products: { modelId: string; quantity: number }[],
  current: PieceReturn[] | undefined,
  now = new Date(),
  makeId: () => string = newId,
  isProduct: (modelId: string) => boolean = () => true,
): { returns: PieceReturn[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "بيانات المرتجع مش مفهومة." };
  if (raw.length > MAX_RETURNS) return { error: "عدد المرتجعات كبير." };
  const ordered = orderedByModel(products);
  const previous = new Map((current ?? []).map((item) => [item.id, item]));
  const used = new Map<string, number>();
  const returns: PieceReturn[] = [];
  const stamp = now.toISOString();
  for (const item of raw) {
    const value = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const modelId = typeof value.modelId === "string" ? value.modelId : "";
    if (!ordered.has(modelId)) return { error: "اختاري القطعة اللي رجعت من قطع الأوردر." };
    const quantity = Number(value.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return { error: "عدد القطع اللي رجعت لازم يبقى ١ أو أكتر." };
    const total = (used.get(modelId) ?? 0) + quantity;
    if (total > ordered.get(modelId)!) return { error: "عدد القطع اللي رجعت أكتر من اللي في الأوردر." };
    used.set(modelId, total);
    const amount = value.amount === "" || value.amount === null || value.amount === undefined ? 0 : Number(value.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return { error: "المبلغ اللي هيتخصم لازم يبقى رقم صفر أو أكتر." };
    if (!isReturnState(value.state)) return { error: "اختاري القطعة فين دلوقتي." };
    const note = typeof value.note === "string" ? value.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    const id = typeof value.id === "string" && ID_PATTERN.test(value.id) ? value.id : "";
    const before = id ? previous.get(id) : undefined;
    const outcome = value.outcome === undefined || value.outcome === null || value.outcome === "" ? "refund" : value.outcome;
    if (!isReturnOutcome(outcome)) return { error: "اختاري رجّعتلها فلوسها ولا استبدلتها." };
    const via = value.via === undefined || value.via === null || value.via === "" ? "courier" : value.via;
    if (!isReturnVia(via)) return { error: "اختاري الفلوس اترجعت عن طريق مين." };
    let swap: PieceSwap | undefined;
    if (outcome === "exchange") {
      const input = (typeof value.swap === "object" && value.swap !== null ? value.swap : {}) as Record<string, unknown>;
      const swapId = typeof input.modelId === "string" ? input.modelId : "";
      if (!swapId || !isProduct(swapId)) return { error: "اختاري القطعة اللي خدتها بدلها من المنتجات." };
      const swapQuantity = Number(input.quantity);
      if (!Number.isInteger(swapQuantity) || swapQuantity < 1 || swapQuantity > 20) return { error: "عدد القطع اللي خدتها بدلها لازم يبقى من ١ لـ ٢٠." };
      const price = input.price === "" || input.price === null || input.price === undefined ? Number.NaN : Number(input.price);
      if (!Number.isFinite(price) || price < 0 || price > 1_000_000) return { error: "اكتبي سعر القطعة اللي خدتها بدلها." };
      // The factory cost stays the one taken when this piece was first saved (the store fills it when null).
      const kept = before?.swap && before.swap.modelId === swapId ? before.swap : undefined;
      swap = { modelId: swapId, quantity: swapQuantity, price: Math.round(price * 100) / 100, cost: kept?.cost ?? null, at: kept?.at ?? stamp };
    }
    returns.push({
      id: before ? before.id : makeId(),
      modelId,
      quantity,
      amount: Math.round(amount * 100) / 100,
      state: value.state,
      at: before?.at ?? stamp,
      stateAt: before && before.state === value.state ? before.stateAt : stamp,
      note,
      outcome,
      via,
      ...(swap ? { swap } : {}),
    });
  }
  return { returns };
}

function orderedByModel(products: { modelId: string; quantity: number }[]) {
  const map = new Map<string, number>();
  for (const line of products) if (line.modelId) map.set(line.modelId, (map.get(line.modelId) ?? 0) + line.quantity);
  return map;
}

/** Pieces that came back, per product. */
export function returnedByModel(returns: PieceReturn[] | undefined) {
  const map = new Map<string, number>();
  for (const item of returns ?? []) map.set(item.modelId, (map.get(item.modelId) ?? 0) + item.quantity);
  return map;
}

/**
 * The order's lines with the returned pieces taken out (same lines, same order, so per-line data such as the
 * saved factory costs still lines up). A line can end at 0.
 */
export function keptLines<T extends { modelId: string; quantity: number }>(products: T[], returns: PieceReturn[] | undefined): T[] {
  if (!returns?.length) return products;
  const left = returnedByModel(returns);
  return products.map((line) => {
    const back = Math.min(line.quantity, left.get(line.modelId) ?? 0);
    if (back === 0) return line;
    left.set(line.modelId, (left.get(line.modelId) ?? 0) - back);
    return { ...line, quantity: line.quantity - back };
  });
}

/** Total that comes off the order for the returned pieces. */
export function returnedAmount(returns: PieceReturn[] | undefined) {
  return Math.round((returns ?? []).reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
}

export function returnedPieces(returns: PieceReturn[] | undefined) {
  return (returns ?? []).reduce((sum, item) => sum + item.quantity, 0);
}

const round = (value: number) => Math.round(value * 100) / 100;
const swapOf = (item: PieceReturn) => (item.outcome === "exchange" ? item.swap : undefined);

/** What the pieces taken instead were sold for. */
export function swapValue(returns: PieceReturn[] | undefined) {
  return round((returns ?? []).reduce((sum, item) => sum + (swapOf(item)?.price ?? 0), 0));
}

/**
 * What comes off the order's value: the pieces given back less the pieces taken instead (below zero when she
 * took dearer pieces: the order is then worth more).
 */
export function netReturned(returns: PieceReturn[] | undefined) {
  return round(returnedAmount(returns) - swapValue(returns));
}

/** One return's money with her: + she pays the difference, − she gets money back. */
export function returnDifference(item: Pick<PieceReturn, "amount" | "outcome" | "swap">) {
  return item.outcome === "exchange" && item.swap ? round(item.swap.price - item.amount) : round(-item.amount);
}

/**
 * Settled between the store and her directly, not through the shipping company: + she paid the store, − the store
 * gave back. The company collected that much less (+) or more (−) than the order's value.
 */
export function settledDirectly(returns: PieceReturn[] | undefined) {
  return round((returns ?? []).filter((item) => item.via === "me").reduce((sum, item) => sum + returnDifference(item), 0));
}

/** The pieces taken instead, as sold lines (when they left, and their saved factory cost per piece). */
export function swapLines(returns: PieceReturn[] | undefined) {
  return (returns ?? []).flatMap((item) => {
    const swap = swapOf(item);
    return swap ? [{ modelId: swap.modelId, quantity: swap.quantity, price: swap.price, at: swap.at, cost: swap.cost }] : [];
  });
}

/** Returned pieces that are back in the stock, with the time they came back. */
export function backInStock(returns: PieceReturn[] | undefined) {
  return (returns ?? []).filter((item) => item.state === "in_stock").map((item) => ({ productId: item.modelId, quantity: item.quantity, at: item.stateAt }));
}
