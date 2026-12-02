// Roles of a store membership → what they may open. Built on the existing section permissions of the dashboard
// (lib/admin-users.ts: orders, stock, products, money, marketing) so there is one permission system, not two.
//
//   owner  everything, including the plan
//   admin  everything except the plan
//   staff  orders and inventory only
import type { MemberRole } from "../repos/types.ts";

export const STORE_PERMISSIONS = ["orders", "inventory", "catalog", "money", "marketing", "settings", "team", "plan"] as const;
export type StorePermission = (typeof STORE_PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<MemberRole, readonly StorePermission[]> = {
  owner: STORE_PERMISSIONS,
  admin: STORE_PERMISSIONS.filter((permission) => permission !== "plan"),
  staff: ["orders", "inventory"],
};

/** The dashboard's existing section names for the same things. */
const DASHBOARD_SECTION: Partial<Record<StorePermission, "orders" | "stock" | "products" | "money" | "marketing">> = {
  orders: "orders",
  inventory: "stock",
  catalog: "products",
  money: "money",
  marketing: "marketing",
};

export function dashboardSections(role: MemberRole) {
  return ROLE_PERMISSIONS[role].flatMap((permission) => (DASHBOARD_SECTION[permission] ? [DASHBOARD_SECTION[permission]!] : []));
}

export const roleCan = (role: MemberRole, permission: StorePermission) => ROLE_PERMISSIONS[role].includes(permission);
