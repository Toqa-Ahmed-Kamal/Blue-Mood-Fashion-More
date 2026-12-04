import { requireShopAccess, shopCan, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { isSoldOut, SHOP_GOVERNORATES } from "@/lib/shop";
import { countNewOrders, listOrders } from "@/lib/shop-orders-store";
import { loadShop } from "@/lib/shop-store";

export const runtime = "nodejs";

/** The store's orders, newest first, with the customer's details (members who may open orders). */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["orders"]);
  if (gate instanceof Response) return gate;
  try {
    // ?only=count: just how many orders are still new (the dashboard asks every minute).
    if (new URL(request.url).searchParams.get("only") === "count") return shopJson(200, { success: true, newCount: await countNewOrders(gate.storeId) });
    const [orders, newCount, { products }] = await Promise.all([listOrders(gate.storeId), countNewOrders(gate.storeId), loadShop(gate.storeId)]);
    // What the edit window needs to add a product to an order (no costs: staff may open orders).
    const choices = products.map((product) => ({ id: product.id, name: product.name, price: product.price, sizes: product.sizes, colors: product.colors, stock: product.stock, soldOut: isSoldOut(product) }));
    // A line's cost is money data: only for members who may see the money.
    const shown = shopCan(gate.access, "money") ? orders : orders.map((order) => ({ ...order, lines: order.lines.map((line) => ({ ...line, cost: null })) }));
    return shopJson(200, { success: true, orders: shown, newCount, products: choices, governorates: SHOP_GOVERNORATES });
  } catch {
    return storageFailed("تحميل الطلبات");
  }
}
