import { dashboardDenied } from "@/lib/admin-users";
import { buildPiecesReport, goodsTotal } from "@/lib/piece-analytics";
import { RedisUnavailableError } from "@/lib/redis";
import { computeStock, writeStoreStock } from "@/lib/stock-sync";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Pieces analysis (?from=YYYY-MM-DD&to=YYYY-MM-DD). Products and counts only — no customer data. */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["stock"]);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  try {
    const stock = await computeStock(storeOf(request));
    const { rows, moves, vault, input } = stock;
    await writeStoreStock(storeOf(request), stock).catch(() => undefined);
    const report = buildPiecesReport({ live: input.live, old: input.old, direct: input.direct, moves, stock: rows, from: params.get("from"), to: params.get("to") });
    // The goods total covers all dates, whatever dates are chosen.
    const allTime = buildPiecesReport({ live: input.live, old: input.old, direct: input.direct, moves, stock: rows });
    return json(200, { success: true, report, goods: goodsTotal(allTime), vaultConfigured: vault });
  } catch (error) {
    console.error("[admin] pieces report failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مش قادرين نحسب القطع دلوقتي. جربي تاني." } });
  }
}
