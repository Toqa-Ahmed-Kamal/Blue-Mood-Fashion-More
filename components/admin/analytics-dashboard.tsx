"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, BadgeCheck, ClipboardCheck, CalendarDays, Funnel, History, KeyRound, Layers, ListChecks, MapPin, Percent, Share2, Target, Trophy, Upload, MessageSquareHeart, Settings, ShieldCheck, ChartLine, ChevronDown, LayoutDashboard, ListOrdered, Megaphone, ShoppingCart, Store, UsersRound, Boxes, Calculator, ChartColumn, ChartPie, ClipboardList, Contact, Gift, HandCoins, Link2, Receipt, Tags, TrendingUp, Users, CheckCircle2, PackageCheck, ExternalLink, Eye, LogOut, Menu, Package, PanelRightClose, Pencil, RefreshCw, RotateCcw, Route, ShoppingBag, Truck, Undo2, Wallet, X, XCircle } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { AllOrdersTab, OrderWindow } from "@/components/admin/all-orders";
import { CouriersTab } from "@/components/admin/order-shipment";
import { ContactsTab } from "@/components/admin/contacts";
import { ChartsTab, CHARTS_PARTS, type ChartsPart } from "@/components/admin/charts";
import { OrderEditDialog } from "@/components/admin/order-edit-dialog";
import { useAdminTableFit } from "@/components/admin/table-fit";
import { editRecordProducts, editTotals } from "@/lib/order-edit";
import { OldOrdersTab, OLD_PARTS, type OldPart } from "@/components/admin/old-orders";
import { WhatsAppLink, WhatsAppMenu, WhatsAppTargetPicker } from "@/components/admin/whatsapp-link";
import { FinanceTab, FINANCE_PARTS, type FinancePart } from "@/components/admin/finance";
import { InventoryTab, INVENTORY_PARTS, type InventoryPart } from "@/components/admin/inventory";
import { StockCountTab } from "@/components/admin/stock-count";
import { PiecesTab, PIECES_PARTS, type PiecesPart } from "@/components/admin/pieces";
import { QuantitySummaryTab } from "@/components/admin/quantity-summary";
import { TeamAdminTab, TEAM_PARTS, type TeamPart, type TeamPending } from "@/components/admin/team-admin";
import { UsersAdminTab } from "@/components/admin/users-admin";
import { ReviewsAdminTab } from "@/components/admin/reviews-admin";
import { ShippingFeesTab } from "@/components/admin/shipping-fees";
import { MetaPixelTab } from "@/components/admin/meta-pixel-settings";
import { ProductOrderTab } from "@/components/admin/product-order";
import { TrackedLinksTab } from "@/components/admin/tracked-links";
import type { Touch } from "@/lib/attribution";
import type { AnalyticsOrder, AnalyticsReport, OrderRow, OrderStatus } from "@/lib/analytics-report";
import { confirmationMessage, orderMessage, unavailableMessage, weightMessage, whatsappChatUrl } from "@/lib/customer-whatsapp";
import { formatEGP } from "@/lib/format";
import type { JourneyEntry } from "@/lib/journey";
import type { OrderDetails } from "@/lib/order-vault";
import { findProduct, hasWeightFit } from "@/lib/site-data";
import { SOURCE_TYPES, TRAFFIC_SOURCES, sourceTypeOf, type SourceType, type TrafficSource } from "@/lib/traffic-source";

const SOURCE_COLORS: Record<TrafficSource, string> = {
  "Facebook Ads": "#2f5fb3",
  "Instagram Ads": "#d6246e",
  "Other Paid": "#b8874f",
  "Facebook Organic": "#7a96be",
  "Instagram Organic": "#ee8fb6",
  "Other Social": "#9b7fc4",
  WhatsApp: "#1c9d50",
  Google: "#e0a019",
  Referral: "#44749c",
  Direct: "#1f3550",
  Manual: "#8a5a44",
  Unknown: "#b9b3ba",
};

const TYPE_COLORS: Record<SourceType, string> = { Paid: "#d6246e", Organic: "#1c9d50", Direct: "#1f3550", Unknown: "#b9b3ba" };
const TYPE_LABELS: Record<SourceType, string> = { Paid: "Paid (إعلانات)", Organic: "Organic (مجاني)", Direct: "Direct (مباشر)", Unknown: "Unknown" };
const STATUS_LABELS: Record<OrderStatus, string> = { submitted: "مستني تأكيد", confirmed: "بيع مؤكد", delivered: "تم الاستلام", cancelled: "اتلغى", returned: "مرتجع" };

const PRESETS = [
  { id: "7", label: "٧ أيام", days: 7 },
  { id: "30", label: "٣٠ يوم", days: 30 },
  { id: "90", label: "٩٠ يوم", days: 90 },
  { id: "all", label: "الكل", days: 400 },
] as const;

const TABS = [
  { id: "charts", label: "الرسوم البيانية", icon: ChartLine },
  { id: "all", label: "كل الأوردرات", icon: ClipboardList },
  { id: "couriers", label: "شركات الشحن", icon: Truck },
  { id: "contacts", label: "أسماء وأرقام العملاء", icon: Contact },
  { id: "traffic", label: "الزيارات", icon: ChartColumn },
  { id: "journey", label: "رحلة العميلة والمنتجات", icon: Route },
  { id: "links", label: "لينكات المتابعة", icon: Link2 },
  { id: "orders", label: "أوردرات الموقع", icon: ShoppingBag },
  { id: "old", label: "الأوردرات القديمة", icon: Archive },
  { id: "quantities", label: "حصر كميات المصنع", icon: Package },
  { id: "inventory", label: "المخزون", icon: Boxes },
  { id: "count", label: "الجرد", icon: ClipboardCheck },
  { id: "pieces", label: "تحليل القطع", icon: ChartPie },
  { id: "finance", label: "الإدارة المالية", icon: Wallet },
  { id: "team", label: "الفريق والعروض", icon: UsersRound },
  { id: "order", label: "ترتيب المنتجات", icon: ListOrdered },
  { id: "shipping", label: "أسعار الشحن", icon: Truck },
  { id: "users", label: "المستخدمين والصلاحيات", icon: ShieldCheck },
  { id: "pixel", label: "بكسل فيسبوك", icon: Megaphone },
  { id: "reviews", label: "ريفيوهات العملاء", icon: MessageSquareHeart },
] as const;

/** One page of a section that is split into pages (finance, charts, visits, …). */
type PagePart = FinancePart | ChartsPart | PiecesPart | OldPart | InventoryPart | TeamPart | TrafficPart | JourneyPart;
type NavItem = { tab: TabId; label: string; icon: typeof Wallet; anchor?: PagePart };
type NavGroup = { id: string; title: string; icon: typeof Wallet; items: NavItem[] };
/**
 * The sidebar: sections in groups that open and close. Every item opens its own page: a section with
 * several parts (finance, charts, visits, …) has one item per part, and each opens that part alone
 * (not one long page to scroll).
 */
const NAV_GROUPS: NavGroup[] = [
  { id: "overview", title: "نظرة عامة", icon: LayoutDashboard, items: [
    { tab: "charts", label: "الأوردرات والمبيعات", icon: ChartLine, anchor: "charts-sales" },
    { tab: "charts", label: "حالة الأوردرات والإلغاء", icon: ListChecks, anchor: "charts-status" },
    { tab: "charts", label: "القطع والأقسام", icon: ChartPie, anchor: "charts-pieces" },
    { tab: "charts", label: "المكسب والمصروفات", icon: Percent, anchor: "charts-profit" },
    { tab: "charts", label: "المحافظات والمصادر", icon: MapPin, anchor: "charts-places" },
    { tab: "charts", label: "حالة المخزون", icon: Boxes, anchor: "charts-stock" },
  ] },
  { id: "orders", title: "الأوردرات", icon: ShoppingCart, items: [
    { tab: "all", label: "كل الأوردرات", icon: ClipboardList },
    { tab: "couriers", label: "شركات الشحن", icon: Truck },
    { tab: "contacts", label: "أسماء وأرقام العملاء", icon: Contact },
    { tab: "orders", label: "أوردرات الموقع", icon: ShoppingBag },
    { tab: "old", label: "الأوردرات القديمة", icon: Archive, anchor: "old-list" },
    { tab: "old", label: "استيراد من تيليجرام", icon: Upload, anchor: "old-import" },
    { tab: "old", label: "كميات الأوردرات القديمة", icon: Package, anchor: "old-quantities" },
  ] },
  { id: "stock", title: "البضاعة", icon: Boxes, items: [
    { tab: "inventory", label: "المخزون", icon: Boxes, anchor: "inv-stock" },
    { tab: "inventory", label: "سجل حركة المخزون", icon: History, anchor: "inv-moves" },
    { tab: "count", label: "الجرد", icon: ClipboardCheck },
    { tab: "quantities", label: "حصر كميات المصنع", icon: Package },
    { tab: "pieces", label: "ملخص القطع", icon: ChartPie, anchor: "pieces-summary" },
    { tab: "pieces", label: "أكتر المنتجات مبيعًا", icon: Trophy, anchor: "pieces-top" },
    { tab: "pieces", label: "المبيعات حسب القسم والشهر", icon: CalendarDays, anchor: "pieces-trend" },
    { tab: "pieces", label: "قطع متباعتش", icon: Layers, anchor: "pieces-still" },
  ] },
  { id: "money", title: "الفلوس", icon: Wallet, items: [
    { tab: "finance", label: "ملخص المكسب", icon: Wallet, anchor: "fin-summary" },
    { tab: "finance", label: "مكسب كل أوردر", icon: TrendingUp, anchor: "fin-orders" },
    { tab: "finance", label: "المصروفات", icon: Receipt, anchor: "fin-expenses" },
    { tab: "finance", label: "بيع مباشر", icon: HandCoins, anchor: "fin-direct" },
    { tab: "finance", label: "خدتها لنفسي", icon: Gift, anchor: "fin-personal" },
  ] },
  { id: "store", title: "المنتجات والعروض", icon: Store, items: [
    { tab: "finance", label: "المنتجات والأسعار", icon: Tags, anchor: "fin-products" },
    { tab: "shipping", label: "أسعار الشحن", icon: Truck },
    { tab: "order", label: "ترتيب المنتجات", icon: ListOrdered },
    { tab: "finance", label: "حاسبة التسعير", icon: Calculator, anchor: "fin-calculator" },
    { tab: "team", label: "العروض", icon: Gift, anchor: "team-bundles" },
    { tab: "team", label: "منتجات الفريق للموافقة", icon: UsersRound, anchor: "team-approvals" },
    { tab: "team", label: "ادمن اكونت", icon: KeyRound, anchor: "team-account" },
    { tab: "reviews", label: "ريفيوهات العملاء", icon: MessageSquareHeart },
  ] },
  { id: "marketing", title: "التسويق", icon: Megaphone, items: [
    { tab: "traffic", label: "الزيارات يوم بيوم", icon: ChartColumn, anchor: "traffic-daily" },
    { tab: "traffic", label: "مصادر الزيارات", icon: Share2, anchor: "traffic-sources" },
    { tab: "traffic", label: "أداء كل مصدر", icon: ClipboardList, anchor: "traffic-performance" },
    { tab: "traffic", label: "قيمة الطلبات والتحويل", icon: TrendingUp, anchor: "traffic-value" },
    { tab: "traffic", label: "أفضل الحملات", icon: Target, anchor: "traffic-campaigns" },
    { tab: "traffic", label: "Facebook و Instagram", icon: Megaphone, anchor: "traffic-meta" },
    { tab: "journey", label: "رحلة العميلة", icon: Funnel, anchor: "journey-funnel" },
    { tab: "journey", label: "المنتجات الأكثر مشاهدة", icon: Eye, anchor: "journey-top" },
    { tab: "journey", label: "كل المنتجات", icon: Users, anchor: "journey-products" },
    { tab: "links", label: "لينكات المتابعة", icon: Link2 },
  ] },
  { id: "settings", title: "الإعدادات", icon: Settings, items: [
    { tab: "users", label: "المستخدمين والصلاحيات", icon: ShieldCheck },
    { tab: "pixel", label: "بكسل فيسبوك", icon: Megaphone },
  ] },
];

/** Who is signed in: the owner sees everything; a user only the sections ticked for them. */
export type DashboardAccess = { owner: boolean; name: string; permissions: string[] };
const OWNER: DashboardAccess = { owner: true, name: "", permissions: ["orders", "stock", "products", "money", "marketing", "count"] };
/** The sections a sidebar item needs (all of them). Kept in step with the checks in the admin APIs. */
function itemNeeds(item: NavItem): string[] | "owner" {
  if (item.tab === "users" || item.tab === "pixel" || item.anchor === "team-account") return "owner";
  if (item.tab === "charts") return ["money"];
  if (item.tab === "all" || item.tab === "orders" || item.tab === "old" || item.tab === "couriers" || item.tab === "contacts") return ["orders"];
  if (item.tab === "inventory" || item.tab === "quantities" || item.tab === "pieces") return ["stock"];
  // "الجرد" alone opens the counting page only; "البضاعة" opens it too (canOpen).
  if (item.tab === "count") return ["count"];
  if (item.tab === "team" || item.tab === "reviews" || item.tab === "order" || item.tab === "shipping") return ["products"];
  if (item.tab === "traffic" || item.tab === "journey" || item.tab === "links") return ["marketing"];
  if (item.anchor === "fin-products") return ["products"];
  if (item.anchor === "fin-calculator") return ["products", "money"];
  return ["money"];
}
const canOpen = (access: DashboardAccess, item: NavItem) => {
  const needs = itemNeeds(item);
  if (access.owner) return true;
  if (item.tab === "count") return access.permissions.includes("count") || access.permissions.includes("stock");
  return needs !== "owner" && needs.every((need) => access.permissions.includes(need));
};
/** Sections that show the date range and the visits / orders overview (the others have their own). */
const REPORT_TABS: readonly TabId[] = ["orders", "traffic", "journey"];
const NAV_GROUPS_KEY = "bm-admin-nav-groups";

/** The page a sidebar item opens, as it shows in the address (?page=…), so reload and back keep it. */
const pageOf = (item: NavItem) => item.anchor ?? item.tab;
/** The item for a page in the address; an older address that names a whole section opens its first page. */
const itemForPage = (items: NavItem[], page: string | null | undefined) => (page ? items.find((item) => pageOf(item) === page) ?? items.find((item) => item.tab === page) : undefined);
const PAGE_PARAM = "page";
const SIDEBAR_KEY = "bm-admin-sidebar";
const isNarrow = () => typeof window !== "undefined" && window.matchMedia("(max-width: 900px)").matches;
type TabId = (typeof TABS)[number]["id"];

const integer = new Intl.NumberFormat("en-US");
const percent = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(value < 0.1 ? 2 : 1)}%`);
const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const cairoDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(date);
const daysAgo = (days: number) => cairoDay(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
const cairoTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" });
const productName = (id: string) => findProduct(id)?.name ?? id;

type Report = AnalyticsReport;
type OrderUpdate = (id: string, status: OrderStatus, value: number | null, at: string | null) => void;
type DepositUpdate = (id: string, deposit: OrderRow["deposit"]) => void;

export function AnalyticsDashboard({ access = OWNER, initialPage }: { access?: DashboardAccess; initialPage?: string }) {
  const router = useRouter();
  const has = (permission: string) => access.owner || access.permissions.includes(permission);
  // The sidebar shows only what this person may open; groups left empty are hidden.
  const navGroups = useMemo(() => NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => canOpen(access, item)) })).filter((group) => group.items.length > 0), [access]);
  const navItems = useMemo(() => navGroups.flatMap((group) => group.items), [navGroups]);
  // The visits / orders report: for orders and marketing only.
  const needsReport = has("orders") || has("marketing");
  const [preset, setPreset] = useState<string>("30");
  const [range, setRange] = useState({ from: daysAgo(29), to: daysAgo(0) });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // Opens the page in the address (?page=…), else "كل الأوردرات" (the section used every day), or the first
  // section this person may open.
  const [startItem] = useState<NavItem | undefined>(() => itemForPage(navItems, initialPage) ?? (has("orders") ? navItems.find((item) => item.tab === "all") : undefined) ?? navItems[0]);
  const [tab, setTab] = useState<TabId>(() => startItem?.tab ?? "all");
  // What the team account sent and is waiting for approval (badges on "العروض" and "منتجات الفريق للموافقة").
  const [teamPending, setTeamPending] = useState<TeamPending>({ products: 0, bundles: 0 });
  const canProducts = has("products");
  useEffect(() => {
    if (!canProducts) return;
    let alive = true;
    fetch("/api/admin/approvals", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((result) => {
        if (alive && result?.success) setTeamPending({ products: result.products.length, bundles: result.bundles.filter((bundle: { status: string }) => bundle.status === "pending").length });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [canProducts]);
  // Old Orders stays mounted once opened, so an import preview is not lost when switching tabs.
  const [oldOpened, setOldOpened] = useState(() => startItem?.tab === "old");
  // Sections sidebar: open by default on wide screens, closed on phones; the choice is remembered.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // Every table fits its card: wraps, and turns into cards when it still does not fit.
  const shellRef = useRef<HTMLDivElement>(null);
  useAdminTableFit(shellRef);

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(SIDEBAR_KEY);
    } catch {
      saved = null;
    }
    // Reading the saved choice after mount keeps server and browser markup identical.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSidebarOpen(isNarrow() ? false : saved !== "closed");
  }, []);

  function toggleSidebar() {
    setSidebarOpen((open) => {
      if (!isNarrow()) {
        try {
          window.localStorage.setItem(SIDEBAR_KEY, open ? "closed" : "open");
        } catch {
          // Not remembered; still toggles.
        }
      }
      return !open;
    });
  }

  // Which sidebar item is lit: the tab, and for a section split into pages the page that is open.
  const [anchor, setAnchor] = useState<PagePart | null>(() => startItem?.anchor ?? null);
  /** The open page of a split section: the one chosen, else the first one this person may open, else its first. */
  function partOf<T extends PagePart>(tabId: TabId, parts: readonly T[]): T {
    const isPart = (value: PagePart | null | undefined): value is T => !!value && (parts as readonly PagePart[]).includes(value);
    if (tab === tabId && isPart(anchor)) return anchor;
    const first = navItems.find((item) => item.tab === tabId && isPart(item.anchor))?.anchor;
    return isPart(first) ? first : parts[0];
  }
  const financePart = partOf("finance", FINANCE_PARTS);
  const openPart = anchor ?? navItems.find((item) => item.tab === tab)?.anchor ?? null;
  const isActive = (item: NavItem) => tab === item.tab && (item.anchor ? openPart === item.anchor : true);
  const activeItem = navItems.find(isActive);

  // Sidebar groups open and close; the open ones are remembered. The group of the open section stays open.
  const [openGroups, setOpenGroups] = useState<string[]>(["overview", "orders"]);
  useEffect(() => {
    let saved: string[] | null = null;
    try {
      const raw = window.localStorage.getItem(NAV_GROUPS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) saved = parsed.filter((id): id is string => typeof id === "string");
    } catch {
      saved = null;
    }
    // Reading the saved choice after mount keeps server and browser markup identical.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setOpenGroups(saved.includes("orders") ? saved : [...saved, "orders"]);
  }, []);
  function setGroups(next: string[]) {
    setOpenGroups(next);
    try {
      window.localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify(next));
    } catch {
      // Not remembered; still opens and closes.
    }
  }
  function toggleGroup(id: string) {
    setGroups(openGroups.includes(id) ? openGroups.filter((item) => item !== id) : [...openGroups, id]);
  }

  /** Shows a sidebar item's page alone, from its top. `push`: adds it to the address and the back button. */
  const showItem = useCallback((item: NavItem, push: boolean) => {
    setTab(item.tab);
    setAnchor(item.anchor ?? null);
    if (item.tab === "old") setOldOpened(true);
    if (isNarrow()) setSidebarOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
    if (push) {
      const url = new URL(window.location.href);
      if (url.searchParams.get(PAGE_PARAM) !== pageOf(item)) {
        url.searchParams.set(PAGE_PARAM, pageOf(item));
        window.history.pushState(window.history.state, "", url);
      }
    }
  }, []);

  function chooseItem(item: NavItem) {
    const group = navGroups.find((entry) => entry.items.includes(item));
    if (group && !openGroups.includes(group.id)) setGroups([...openGroups, group.id]);
    showItem(item, true);
  }

  // Back / forward between pages opened from the sidebar.
  useEffect(() => {
    function onPop() {
      const page = new URL(window.location.href).searchParams.get(PAGE_PARAM);
      const item = itemForPage(navItems, page) ?? startItem;
      if (item) showItem(item, false);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [navItems, showItem, startItem]);

  const load = useCallback(async (from: string, to: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/analytics?from=${from}&to=${to}`, { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "حصلت مشكلة في تحميل البيانات.");
        return;
      }
      setReport(result.report);
    } catch {
      setError("مفيش اتصال. جربي تاني.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (!needsReport) {
      // Nothing to load for this person: the sections they see load their own data.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(false);
      return;
    }
    // Fetching on mount / range change is the intended side effect here.
    void load(range.from, range.to);
  }, [load, needsReport, range.from, range.to]);

  function choosePreset(id: string, days: number) {
    setPreset(id);
    setRange({ from: daysAgo(days - 1), to: daysAgo(0) });
  }

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => {});
    router.replace("/admin/login");
  }

  function applyDeposit(orderId: string, deposit: OrderRow["deposit"]) {
    setReport((current) => current && { ...current, orders: current.orders.map((row) => (row.orderId === orderId ? { ...row, deposit } : row)) });
  }

  function applyOrderUpdate(orderId: string, status: OrderStatus, confirmedValue: number | null, statusAt: string | null) {
    setReport((current) => {
      if (!current) return current;
      // Re-fetch keeps every total consistent; the row updates immediately meanwhile.
      return { ...current, orders: current.orders.map((row) => (row.orderId === orderId ? { ...row, status, confirmedValue, statusAt } : row)) };
    });
    void load(range.from, range.to);
  }

  return (
    <div ref={shellRef} className={`admin admin-shell${sidebarOpen ? " sidebar-open" : ""}`} dir="rtl">
      <aside className="admin-sidebar" id="admin-sidebar" aria-label="أقسام الداشبورد" hidden={!sidebarOpen}>
        <div className="admin-sidebar-head">
          <strong>الأقسام</strong>
          <button type="button" className="admin-icon-btn small" onClick={toggleSidebar} aria-label="قفل القائمة"><PanelRightClose size={16} /></button>
        </div>
        <nav aria-label="أقسام الداشبورد">
          {navGroups.map((group) => {
            const GroupIcon = group.icon;
            const open = openGroups.includes(group.id);
            const hasActive = group.items.some(isActive);
            const badge = (item: NavItem) => (item.tab === "orders" && report ? report.totals.pending : item.anchor === "team-approvals" ? teamPending.products : item.anchor === "team-bundles" ? teamPending.bundles : 0);
            const groupBadge = group.items.reduce((sum, item) => sum + badge(item), 0);
            return (
              <div key={group.id} className={`admin-nav-group${open ? " open" : ""}${hasActive ? " has-active" : ""}`}>
                <button type="button" className="admin-nav-title" aria-expanded={open} aria-controls={`nav-${group.id}`} onClick={() => toggleGroup(group.id)}>
                  <GroupIcon size={16} aria-hidden="true" />
                  <span>{group.title}</span>
                  {!open && groupBadge > 0 && <span className="admin-badge">{groupBadge}</span>}
                  <ChevronDown size={16} className="admin-nav-chevron" aria-hidden="true" />
                </button>
                <div id={`nav-${group.id}`} className="admin-nav-items" role="group" aria-label={group.title} hidden={!open}>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    // The first item of a section keeps the id used to open it (tab-finance, tab-inventory…).
                    const first = navItems.find((other) => other.tab === item.tab) === item;
                    return (
                      <button
                        key={pageOf(item)}
                        type="button"
                        id={first ? `tab-${item.tab}` : undefined}
                        aria-current={isActive(item) ? "page" : undefined}
                        className={isActive(item) ? "active" : ""}
                        onClick={() => chooseItem(item)}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{item.label}</span>
                        {badge(item) > 0 && <span className="admin-badge">{badge(item)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
        <button type="button" className="admin-sidebar-logout" onClick={logout}><LogOut size={16} aria-hidden="true" /> خروج</button>
      </aside>
      {sidebarOpen && <button type="button" className="admin-sidebar-backdrop" aria-label="قفل القائمة" onClick={() => setSidebarOpen(false)} />}

      <div className="admin-main">
      <header className="admin-header">
        <div className="admin-header-title">
          <button
            type="button"
            className="admin-icon-btn"
            onClick={toggleSidebar}
            aria-label={sidebarOpen ? "قفل قائمة الأقسام" : "فتح قائمة الأقسام"}
            aria-expanded={sidebarOpen}
            aria-controls="admin-sidebar"
          >
            <Menu size={18} />
          </button>
          <div>
            <p className="admin-kicker">Blue Mood · لوحة التحكم{!access.owner && access.name && ` · ${access.name}`}</p>
            <h1>{activeItem?.label ?? TABS.find((item) => item.id === tab)?.label}</h1>
          </div>
        </div>
        <div className="admin-header-actions">
          <WhatsAppTargetPicker />
          {needsReport && <button type="button" className="admin-icon-btn" onClick={() => void load(range.from, range.to)} disabled={loading} aria-label="تحديث">
            <RefreshCw size={17} className={loading ? "spin" : undefined} />
          </button>}
          <button type="button" className="admin-icon-btn" onClick={logout} aria-label="خروج"><LogOut size={17} /></button>
        </div>
      </header>

      {REPORT_TABS.includes(tab) && <section className="admin-range" aria-label="الفترة">
        <div className="admin-presets" role="group">
          {PRESETS.map((item) => (
            <button key={item.id} type="button" className={preset === item.id ? "active" : ""} onClick={() => choosePreset(item.id, item.days)}>{item.label}</button>
          ))}
        </div>
        <label>من <input type="date" value={range.from} max={range.to} onChange={(e) => { setPreset("custom"); if (e.target.value) setRange((r) => ({ ...r, from: e.target.value })); }} /></label>
        <label>لحد <input type="date" value={range.to} min={range.from} onChange={(e) => { setPreset("custom"); if (e.target.value) setRange((r) => ({ ...r, to: e.target.value })); }} /></label>
      </section>}

      {REPORT_TABS.includes(tab) && error && <p className="admin-error" role="alert">{error}</p>}
      {REPORT_TABS.includes(tab) && !report && loading && <p className="admin-muted">جاري التحميل…</p>}
      {/* The visits overview: on the site orders, and on the first page of visits and of the journey (not on every page). */}
      {REPORT_TABS.includes(tab) && report && (tab === "orders" || openPart === "traffic-daily" || openPart === "journey-funnel") && <OverviewCards report={report} />}
      {(
        <>
          <div id={`panel-${tab}`} aria-label={TABS.find((item) => item.id === tab)?.label}>
            {tab === "charts" && has("money") && <ChartsTab part={partOf("charts", CHARTS_PARTS)} />}
            {navItems.length === 0 && <p className="admin-note">مفيش أقسام مفتوحالك لسه. اطلبي من صاحبة المتجر تختارلك الأقسام.</p>}
            {tab === "all" && has("orders") && <AllOrdersTab showMoney={has("money")} />}
            {tab === "couriers" && has("orders") && <CouriersTab showMoney={has("money")} OrderWindow={OrderWindow} />}
      {tab === "contacts" && has("orders") && <ContactsTab />}
            {tab === "traffic" && report && <TrafficTab report={report} part={partOf("traffic", TRAFFIC_PARTS)} />}
            {tab === "journey" && report && <JourneyTab report={report} part={partOf("journey", JOURNEY_PARTS)} />}
            {tab === "links" && has("marketing") && <TrackedLinksTab describe={journeyText} />}
            {tab === "orders" && report && <OrdersPanel report={report} onOrderUpdated={applyOrderUpdate} onDepositUpdated={applyDeposit} onEdited={() => void load(range.from, range.to)} />}
            {oldOpened && <div hidden={tab !== "old"}><OldOrdersTab active={tab === "old"} part={partOf("old", OLD_PARTS)} /></div>}
            {tab === "quantities" && <QuantitySummaryTab />}
            {tab === "inventory" && <InventoryTab part={partOf("inventory", INVENTORY_PARTS)} />}
            {tab === "count" && (has("count") || has("stock")) && <StockCountTab />}
            {tab === "pieces" && <PiecesTab part={partOf("pieces", PIECES_PARTS)} />}
            {tab === "finance" && (has("money") || has("products")) && <FinanceTab showMoney={has("money")} showProducts={has("products")} part={financePart} />}
            {tab === "team" && has("products") && <TeamAdminTab onPendingChange={setTeamPending} owner={access.owner} part={partOf("team", TEAM_PARTS)} />}
            {tab === "users" && access.owner && <UsersAdminTab />}
            {tab === "pixel" && access.owner && <MetaPixelTab />}
            {tab === "reviews" && has("products") && <ReviewsAdminTab />}
            {tab === "order" && has("products") && <ProductOrderTab />}
            {tab === "shipping" && has("products") && <ShippingFeesTab />}
          </div>
        </>
      )}
      </div>
    </div>
  );
}

function OverviewCards({ report }: { report: Report }) {
  const { totals } = report;
  const type = (name: SourceType) => report.byType.find((row) => row.type === name);
  const paid = type("Paid");
  const organic = type("Organic");
  return (
    <>
      <section className="admin-cards">
        <StatCard label="Sessions (زيارات)" value={integer.format(totals.sessions)} hint="زيارة = جلسة تصفح واحدة" />
        <StatCard label="Unique Visitors" value={integer.format(totals.uniqueVisitors)} hint="متصفحات مختلفة" />
        <StatCard label="Submitted Orders" value={integer.format(totals.submitted)} hint={formatEGP(totals.submittedValue)} />
        <StatCard label="Confirmed Sales" value={integer.format(totals.confirmed)} hint={formatEGP(totals.confirmedValue)} tone="good" />
        <StatCard label="Conversion (طلبات)" value={percent(totals.submittedConversion)} hint="Submitted ÷ Sessions" />
        <StatCard label="Conversion (مبيعات)" value={percent(totals.confirmedConversion)} hint="Confirmed ÷ Sessions" tone="good" />
        <StatCard label="طلبات Paid Ads" value={integer.format(paid?.submitted ?? 0)} hint={`${paid?.confirmed ?? 0} مؤكد`} />
        <StatCard label="طلبات Organic" value={integer.format(organic?.submitted ?? 0)} hint={`${organic?.confirmed ?? 0} مؤكد · Direct لوحده`} />
      </section>
      {totals.pending > 0 && <p className="admin-note">فيه {totals.pending} طلب لسه مستني تأكيد. راجعيهم من تبويب الأوردرات علشان أرقام المبيعات المؤكدة تبقى صح.</p>}
    </>
  );
}

// ── 1. Traffic ─────────────────────────────────────────────────────────────

/** The visits section, split into pages (one sidebar item each). */
const TRAFFIC_PARTS = ["traffic-daily", "traffic-sources", "traffic-performance", "traffic-value", "traffic-campaigns", "traffic-meta"] as const;
type TrafficPart = (typeof TRAFFIC_PARTS)[number];
/** The customer journey section, split into pages (one sidebar item each). */
const JOURNEY_PARTS = ["journey-funnel", "journey-top", "journey-products"] as const;
type JourneyPart = (typeof JOURNEY_PARTS)[number];

function TrafficTab({ report, part }: { report: Report; part: TrafficPart }) {
  const sourcesWithSessions = report.bySource.filter((row) => row.sessions > 0);
  const activeSources = report.bySource.filter((row) => row.sessions > 0 || row.submitted > 0);
  const metaAds = report.bySource.filter((row) => row.source === "Facebook Ads" || row.source === "Instagram Ads");

  return (
    <>
      {part === "traffic-daily" && <Panel title="الزيارات والطلبات يوم بيوم">
        <ChartBox height={290}>
          <LineChart data={report.timeline} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
            <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5)} fontSize={11} />
            <YAxis yAxisId="s" allowDecimals={false} fontSize={11} width={36} />
            <YAxis yAxisId="o" orientation="right" allowDecimals={false} fontSize={11} width={30} />
            <Tooltip />
            <Legend />
            <Line yAxisId="s" type="monotone" dataKey="sessions" name="Sessions" stroke="#44749c" strokeWidth={2} dot={false} />
            <Line yAxisId="o" type="monotone" dataKey="submitted" name="Submitted" stroke="#d6246e" strokeWidth={2} dot={false} />
            <Line yAxisId="o" type="monotone" dataKey="confirmed" name="Confirmed" stroke="#1c9d50" strokeWidth={2} dot={false} />
          </LineChart>
        </ChartBox>
      </Panel>}

      {part === "traffic-sources" && <div className="admin-grid-2">
        <Panel title="مصادر الزيارات">
          {sourcesWithSessions.length === 0 ? <Empty /> : (
            <ChartBox height={260}>
              <PieChart>
                <Pie data={sourcesWithSessions} dataKey="sessions" nameKey="source" innerRadius={55} outerRadius={95} paddingAngle={2}>
                  {sourcesWithSessions.map((row) => <Cell key={row.source} fill={SOURCE_COLORS[row.source]} />)}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ChartBox>
          )}
        </Panel>
        <Panel title="Paid · Organic · Direct">
          <ChartBox height={260}>
            <BarChart data={report.byType} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
              <XAxis dataKey="type" fontSize={11} />
              <YAxis allowDecimals={false} fontSize={11} width={36} />
              <Tooltip />
              <Legend />
              <Bar dataKey="sessions" name="Sessions" fill="#7a96be" radius={[4, 4, 0, 0]} />
              <Bar dataKey="submitted" name="Submitted" fill="#d6246e" radius={[4, 4, 0, 0]} />
              <Bar dataKey="confirmed" name="Confirmed" fill="#1c9d50" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartBox>
          <TypeTable rows={report.byType} />
        </Panel>
      </div>}

      {part === "traffic-performance" && <Panel title="أداء كل مصدر">
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>المصدر</th><th>النوع</th><th>Sessions</th><th>النسبة</th><th>Submitted</th><th>قيمة الطلبات</th><th>Confirmed</th><th>قيمة المؤكد</th><th>Conv. طلبات</th><th>Conv. مبيعات</th></tr>
            </thead>
            <tbody>
              {report.bySource.map((row) => (
                <tr key={row.source} className={row.sessions === 0 && row.submitted === 0 ? "dim" : ""}>
                  <td><span className="dot" style={{ background: SOURCE_COLORS[row.source] }} />{row.source}</td>
                  <td>{row.type}</td>
                  <td>{integer.format(row.sessions)}</td>
                  <td>{percent(row.sessionShare)}</td>
                  <td>{row.submitted}</td>
                  <td>{formatEGP(row.submittedValue)}</td>
                  <td>{row.confirmed}</td>
                  <td>{formatEGP(row.confirmedValue)}</td>
                  <td>{percent(row.submittedConversion)}</td>
                  <td>{percent(row.confirmedConversion)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="admin-muted small">الطلب بيتحسب لآخر مصدر غير مباشر (Last Non-Direct Touch). يعني لو عميلة جت من إعلان ورجعت بعدين مباشرة، الطلب بيتحسب للإعلان، فنسبة التحويل للمصادر المدفوعة ممكن تطلع أعلى شوية من نسبة الجلسات بتاعتها.</p>
      </Panel>}

      {part === "traffic-value" && <div className="admin-grid-2">
        <Panel title="قيمة الطلبات حسب المصدر">
          {activeSources.length === 0 ? <Empty /> : (
            <ChartBox height={Math.max(220, activeSources.length * 34)}>
              <BarChart data={activeSources} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
                <XAxis type="number" fontSize={11} />
                <YAxis type="category" dataKey="source" width={118} fontSize={11} />
                <Tooltip formatter={(value) => formatEGP(Number(value))} />
                <Legend />
                <Bar dataKey="submittedValue" name="Submitted" fill="#f09ab8" radius={[0, 4, 4, 0]} />
                <Bar dataKey="confirmedValue" name="Confirmed" fill="#1c9d50" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ChartBox>
          )}
        </Panel>
        <Panel title="Conversion Rate لكل مصدر">
          {sourcesWithSessions.length === 0 ? <Empty /> : (
            <ChartBox height={Math.max(220, sourcesWithSessions.length * 34)}>
              <BarChart data={sourcesWithSessions.map((row) => ({ source: row.source, submitted: (row.submittedConversion ?? 0) * 100, confirmed: (row.confirmedConversion ?? 0) * 100 }))} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
                <XAxis type="number" unit="%" fontSize={11} />
                <YAxis type="category" dataKey="source" width={118} fontSize={11} />
                <Tooltip formatter={(value) => `${Number(value).toFixed(2)}%`} />
                <Legend />
                <Bar dataKey="submitted" name="Submitted" fill="#d6246e" radius={[0, 4, 4, 0]} />
                <Bar dataKey="confirmed" name="Confirmed" fill="#1c9d50" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ChartBox>
          )}
        </Panel>
      </div>}

      {part === "traffic-campaigns" && <>
        <CampaignPanel report={report} />
        <SourceCampaignPanel report={report} />
      </>}

      {part === "traffic-meta" && <Panel title="Facebook Ads مقابل Instagram Ads">
          <ChartBox height={240}>
            <BarChart data={metaAds} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
              <XAxis dataKey="source" fontSize={11} />
              <YAxis allowDecimals={false} fontSize={11} width={36} />
              <Tooltip />
              <Legend />
              <Bar dataKey="sessions" name="Sessions" fill="#7a96be" radius={[4, 4, 0, 0]} />
              <Bar dataKey="submitted" name="Submitted" fill="#d6246e" radius={[4, 4, 0, 0]} />
              <Bar dataKey="confirmed" name="Confirmed" fill="#1c9d50" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartBox>
          <p className="admin-muted small">علشان الفصل ده يشتغل، لازم روابط إعلانات Meta يبقى فيها <code dir="ltr">utm_source={"{{site_source_name}}"}&amp;utm_medium=paid</code>.</p>
        </Panel>}
    </>
  );
}

function SourceCampaignPanel({ report }: { report: Report }) {
  const [source, setSource] = useState("");
  const rows = report.sourceCampaigns.filter((row) => (row.sessions > 0 || row.submitted > 0) && (!source || row.source === source));
  const sources = [...new Set(report.sourceCampaigns.map((row) => row.source))];
  return (
    <Panel
      title="الزيارات حسب المصدر والحملة"
      action={(
        <select className="admin-select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="المصدر">
          <option value="">كل المصادر</option>
          {sources.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      )}
    >
      {rows.length === 0 ? <Empty /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr><th>المصدر</th><th>النوع</th><th>الحملة</th><th>Sessions</th><th>النسبة</th><th>Submitted</th><th>Confirmed</th><th>قيمة المؤكد</th><th>Conv. طلبات</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.source}|${row.campaign}`}>
                  <td><span className="dot" style={{ background: SOURCE_COLORS[row.source] }} />{row.source}</td>
                  <td>{TYPE_LABELS[sourceTypeOf(row.source)]}</td>
                  <td>{row.campaign || <span className="admin-muted">بدون حملة</span>}</td>
                  <td>{integer.format(row.sessions)}</td>
                  <td>{percent(row.sessionShare)}</td>
                  <td>{row.submitted}</td>
                  <td>{row.confirmed}</td>
                  <td>{formatEGP(row.confirmedValue)}</td>
                  <td>{percent(row.submittedConversion)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted small">تفصيل المصدر مع الحملة بيتسجل من أول التحديث ده. الزيارات الأقدم موجودة في &quot;أداء كل مصدر&quot; و&quot;أفضل الحملات&quot;، والطلبات الأقدم ظاهرة هنا عادي.</p>
    </Panel>
  );
}


function CampaignPanel({ report }: { report: Report }) {
  const [metric, setMetric] = useState<"sessions" | "submitted">("sessions");
  const rows = report.campaigns
    .filter((row) => row[metric] > 0)
    .toSorted((a, b) => b[metric] - a[metric])
    .slice(0, 8);
  return (
    <Panel
      title="أفضل الحملات"
      action={(
        <div className="admin-presets small" role="group">
          <button type="button" className={metric === "sessions" ? "active" : ""} onClick={() => setMetric("sessions")}>زيارات</button>
          <button type="button" className={metric === "submitted" ? "active" : ""} onClick={() => setMetric("submitted")}>طلبات</button>
        </div>
      )}
    >
      {rows.length === 0 ? <Empty text="مفيش حملات في الفترة دي (utm_campaign)." /> : (
        <ChartBox height={Math.max(220, rows.length * 36)}>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
            <XAxis type="number" allowDecimals={false} fontSize={11} />
            <YAxis type="category" dataKey="campaign" width={130} fontSize={11} />
            <Tooltip />
            <Legend />
            <Bar dataKey="sessions" name="Sessions" fill="#7a96be" radius={[0, 4, 4, 0]} />
            <Bar dataKey="submitted" name="Submitted" fill="#d6246e" radius={[0, 4, 4, 0]} />
            <Bar dataKey="confirmed" name="Confirmed" fill="#1c9d50" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ChartBox>
      )}
    </Panel>
  );
}

// ── 2. Customer journey & products ─────────────────────────────────────────

function JourneyTab({ report, part }: { report: Report; part: JourneyPart }) {
  const { funnel } = report;
  const steps = [
    { label: "دخلت الموقع", count: funnel.sessions },
    { label: "فتحت منتج", count: funnel.view },
    { label: "أضافت للسلة", count: funnel.add },
    { label: "فتحت صفحة الطلب", count: funnel.checkout },
    { label: "بعتت الطلب", count: funnel.order },
  ];
  const [metric, setMetric] = useState<"views" | "adds">("adds");
  const top = report.products
    .filter((row) => row[metric] > 0)
    .toSorted((a, b) => b[metric] - a[metric])
    .slice(0, 8)
    .map((row) => ({ ...row, label: row.name.length > 26 ? `${row.name.slice(0, 25)}…` : row.name }));

  return (
    <>
      {part === "journey-funnel" && <Panel title="رحلة العميلة: من الدخول لحد إرسال الطلب">
        <div className="admin-funnel">
          {steps.map((step, index) => {
            const share = ratio(step.count, funnel.sessions);
            const fromPrevious = index === 0 ? null : ratio(step.count, steps[index - 1].count);
            return (
              <div className="admin-funnel-step" key={step.label}>
                <div className="admin-funnel-head">
                  <span>{index + 1}. {step.label}</span>
                  <strong>{integer.format(step.count)}</strong>
                </div>
                <div className="admin-funnel-track"><span style={{ width: `${Math.min(100, (share ?? 0) * 100)}%` }} /></div>
                <small>
                  {index === 0 ? "كل الجلسات" : `${percent(share)} من الجلسات · ${percent(fromPrevious)} من الخطوة اللي قبلها`}
                </small>
              </div>
            );
          })}
        </div>
        <p className="admin-muted small">كل خطوة بتتحسب مرة واحدة لكل جلسة. &quot;فتحت منتج&quot; يعني فتحت صورة المنتج بالكامل. الرحلة بتتسجل من أول التحديث ده، فالأرقام الأقدم ممكن تبان أقل. رحلة كل عميلة بالتفصيل موجودة جوه تفاصيل الأوردر.</p>
      </Panel>}

      {part === "journey-top" && <Panel
        title="المنتجات الأكثر مشاهدة وإضافة للسلة"
        action={(
          <div className="admin-presets small" role="group">
            <button type="button" className={metric === "adds" ? "active" : ""} onClick={() => setMetric("adds")}>إضافة للسلة</button>
            <button type="button" className={metric === "views" ? "active" : ""} onClick={() => setMetric("views")}>مشاهدة</button>
          </div>
        )}
      >
        {top.length === 0 ? <Empty /> : (
          <ChartBox height={Math.max(220, top.length * 36)}>
            <BarChart data={top} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#ecdfd6" />
              <XAxis type="number" allowDecimals={false} fontSize={11} />
              <YAxis type="category" dataKey="label" width={170} fontSize={11} />
              <Tooltip />
              <Legend />
              <Bar dataKey="views" name="مشاهدات" fill="#7a96be" radius={[0, 4, 4, 0]} />
              <Bar dataKey="adds" name="إضافات للسلة" fill="#d6246e" radius={[0, 4, 4, 0]} />
              <Bar dataKey="uniqueAdders" name="عميلات مختلفات" fill="#1c9d50" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ChartBox>
        )}
      </Panel>}

      {part === "journey-products" && <ProductsTable report={report} />}
    </>
  );
}

function ProductsTable({ report }: { report: Report }) {
  const [sort, setSort] = useState<"adds" | "views" | "uniqueAdders">("adds");
  const rows = report.products.toSorted((a, b) => b[sort] - a[sort] || b.adds - a.adds || b.views - a.views);
  const header = (key: typeof sort, label: string) => (
    <th aria-sort={sort === key ? "descending" : "none"}>
      <button type="button" className={`admin-sort${sort === key ? " active" : ""}`} onClick={() => setSort(key)}>{label}{sort === key ? " ↓" : ""}</button>
    </th>
  );
  return (
    <Panel title={`كل المنتجات (${rows.length})`}>
      <div className="admin-table-wrap">
        <table className="admin-table products">
          <thead>
            <tr>
              <th>المنتج</th><th>القسم</th>
              {header("views", "مشاهدات")}
              {header("adds", "مرات الإضافة للسلة")}
              {header("uniqueAdders", "عميلات مختلفات أضافوه")}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.productId} className={row.views === 0 && row.adds === 0 ? "dim" : ""}>
                <td>
                  <a className="admin-product" href={row.image} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- tiny admin thumbnail, no optimisation needed */}
                    <img src={row.image} alt="" width={34} height={34} loading="lazy" />
                    <span>{row.name}</span>
                  </a>
                </td>
                <td>{row.category}</td>
                <td>{integer.format(row.views)}</td>
                <td>{integer.format(row.adds)}</td>
                <td>{integer.format(row.uniqueAdders)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-muted small">مرات الإضافة = عدد القطع اللي اتضافت للسلة (اختيار قطعة جوه العرض بيتحسب إضافة). عميلات مختلفات = عدد المتصفحات المختلفة اللي أضافت المنتج.</p>
    </Panel>
  );
}

// ── 3. Orders ──────────────────────────────────────────────────────────────

/** Confirm / cancel / reset an order (shared by the table and the details window). */
function useOrderStatus(onOrderUpdated: OrderUpdate, onDepositUpdated?: DepositUpdate) {
  const router = useRouter();
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  async function update(orderId: string, value: number, next: OrderStatus) {
    let confirmedValue: number | null = null;
    if (next === "confirmed") {
      const answer = window.prompt(`القيمة اللي اتحصلت فعلاً للطلب ${orderId} (سيبيها زي ما هي لو مفيش تغيير):`, String(value));
      if (answer === null) return false;
      // Empty answer = keep the order total (null), never 0.
      const digits = answer.replace(/[^\d.]/g, "");
      confirmedValue = digits ? Number(digits) : null;
      if (confirmedValue !== null && (!Number.isFinite(confirmedValue) || confirmedValue <= 0)) {
        setError("اكتبي قيمة صحيحة أكبر من صفر، أو سيبي الخانة فاضية علشان نستخدم قيمة الطلب.");
        return false;
      }
    }
    setBusyId(orderId);
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next, confirmedValue }),
      });
      if (response.status === 401) {
        router.replace("/admin/login");
        return false;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ التغيير.");
        return false;
      }
      onOrderUpdated(orderId, result.order.status, result.order.confirmedValue, result.order.statusAt);
      return true;
    } catch {
      setError("مفيش اتصال. جربي تاني.");
      return false;
    } finally {
      setBusyId("");
    }
  }

  /** Records the deposit that confirmed the booking (empty answer removes it). */
  async function setDeposit(orderId: string, current: number | null) {
    const answer = window.prompt(`مبلغ الديبوزيت اللي العميلة دفعته لتأكيد الحجز ${orderId} (ج.م) — سيبيها فاضية لإلغاء الديبوزيت:`, current === null ? "" : String(current));
    if (answer === null) return false;
    const digits = answer.replace(/[^\d.]/g, "");
    const amount = digits ? Number(digits) : null;
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0)) {
      setError("اكتبي مبلغ صحيح أكبر من صفر، أو سيبيها فاضية.");
      return false;
    }
    setBusyId(orderId);
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deposit: amount }) });
      if (response.status === 401) {
        router.replace("/admin/login");
        return false;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setError(result?.error?.message ?? "مقدرناش نحفظ الديبوزيت.");
        return false;
      }
      onDepositUpdated?.(orderId, result.order.deposit);
      return true;
    } catch {
      setError("مفيش اتصال. جربي تاني.");
      return false;
    } finally {
      setBusyId("");
    }
  }

  return { update, setDeposit, busyId, error };
}

function StatusActions({ orderId, value, status, busy, onChange }: { orderId: string; value: number; status: OrderStatus; busy: boolean; onChange: (id: string, value: number, next: OrderStatus) => void }) {
  return (
    <>
      {status !== "confirmed" && status !== "delivered" && (
        <button type="button" disabled={busy} onClick={() => onChange(orderId, value, "confirmed")} title="بيع مؤكد"><CheckCircle2 size={16} /> تأكيد</button>
      )}
      {status === "confirmed" && (
        <button type="button" disabled={busy} onClick={() => onChange(orderId, value, "delivered")} title="العميلة استلمت" className="good"><PackageCheck size={16} /> تم الاستلام</button>
      )}
      {status !== "cancelled" && status !== "returned" && status !== "delivered" && (
        <button type="button" disabled={busy} onClick={() => onChange(orderId, value, "cancelled")} title="إلغاء" className="danger"><XCircle size={16} /> إلغاء</button>
      )}
      {(status === "confirmed" || status === "delivered") && (
        <button type="button" disabled={busy} onClick={() => onChange(orderId, value, "returned")} title="الأوردر رجع" className="danger"><Undo2 size={16} /> مرتجع</button>
      )}
      {status !== "submitted" && (
        <button type="button" disabled={busy} onClick={() => onChange(orderId, value, "submitted")} title="رجوع لمستني تأكيد" aria-label="رجوع لمستني تأكيد"><RotateCcw size={15} /></button>
      )}
    </>
  );
}

function OrdersPanel({ report, onOrderUpdated, onDepositUpdated, onEdited }: { report: Report; onOrderUpdated: OrderUpdate; onDepositUpdated: DepositUpdate; onEdited: () => void }) {
  const [editId, setEditId] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [type, setType] = useState("");
  const [campaign, setCampaign] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const { update, setDeposit, busyId, error } = useOrderStatus(onOrderUpdated, onDepositUpdated);

  const campaigns = useMemo(() => [...new Set(report.orders.map((row) => row.campaign).filter(Boolean))].sort(), [report.orders]);
  const rows = report.orders.filter((row) =>
    (!source || row.source === source)
    && (!type || row.sourceType === type)
    && (!campaign || (campaign === "-" ? !row.campaign : row.campaign === campaign))
    && (!status || row.status === status)
    && (!from || row.day >= from)
    && (!to || row.day <= to));
  const openRow = openId ? report.orders.find((row) => row.orderId === openId) ?? null : null;
  const [view, setView] = useState<"cards" | "table">("cards");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const shown = rows.slice(0, limit);
  const details = useOrdersDetails(view === "cards" ? shown.map((row) => row.orderId) : []);

  return (
    <Panel
      title={`الأوردرات (${rows.length})`}
      action={(
        <div className="admin-presets small" role="group" aria-label="طريقة العرض">
          <button type="button" className={view === "cards" ? "active" : ""} onClick={() => setView("cards")}>تفاصيل كاملة</button>
          <button type="button" className={view === "table" ? "active" : ""} onClick={() => setView("table")}>جدول المصادر</button>
        </div>
      )}
    >
      <div className="admin-filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="الحالة">
          <option value="">كل الحالات</option>
          {(Object.keys(STATUS_LABELS) as OrderStatus[]).map((item) => <option key={item} value={item}>{STATUS_LABELS[item]}</option>)}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="المصدر">
          <option value="">كل المصادر</option>
          {TRAFFIC_SOURCES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="نوع المصدر">
          <option value="">كل الأنواع</option>
          {SOURCE_TYPES.map((item) => <option key={item} value={item}>{TYPE_LABELS[item]}</option>)}
        </select>
        <select value={campaign} onChange={(e) => setCampaign(e.target.value)} aria-label="الحملة">
          <option value="">كل الحملات</option>
          <option value="-">بدون حملة</option>
          {campaigns.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <label>من <input type="date" value={from} min={report.range.from} max={report.range.to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>لحد <input type="date" value={to} min={report.range.from} max={report.range.to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {details.error && <p className="admin-error" role="alert">{details.error}</p>}
      {rows.length === 0 ? <Empty text="مفيش طلبات بالفلاتر دي." /> : view === "cards" ? (
        <>
          <div className="admin-orders">
            {shown.map((row) => (
              <OrderCard
                key={row.orderId}
                row={row}
                details={details.byId[row.orderId]}
                vaultConfigured={details.vaultConfigured}
                busy={busyId === row.orderId}
                onChange={(id, value, next) => void update(id, value, next)}
                onJourney={() => setOpenId(row.orderId)}
                onDeposit={() => void setDeposit(row.orderId, row.deposit?.amount ?? null)}
                onEdit={() => setEditId(row.orderId)}
              />
            ))}
          </div>
          {rows.length > shown.length && (
            <button type="button" className="admin-more" onClick={() => setLimit((current) => current + PAGE_SIZE)}>
              اعرضي {Math.min(PAGE_SIZE, rows.length - shown.length)} أوردر كمان ({rows.length - shown.length} باقيين)
            </button>
          )}
        </>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table orders">
            <thead>
              <tr>
                <th>رقم الطلب</th><th>التاريخ</th><th>القيمة</th><th>القطع</th><th>الحالة</th><th>Source</th><th>النوع</th><th>Campaign</th><th>Ad Content</th>
                <th>First Touch</th><th>Last Touch</th><th>Landing Page</th><th>المحافظة</th><th>إجراء</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.orderId}>
                  <td dir="ltr" className="mono"><button type="button" className="admin-link" onClick={() => setOpenId(row.orderId)}>{row.orderId}</button></td>
                  <td dir="ltr">{cairoTime(row.createdAt)}</td>
                  <td>{formatEGP(row.value)}{row.confirmedValue !== null && row.confirmedValue !== row.value && <small> (اتحصل {formatEGP(row.confirmedValue)})</small>}</td>
                  <td>{row.pieces}</td>
                  <td><span className={`status ${row.status}`}>{STATUS_LABELS[row.status]}</span></td>
                  <td><span className="dot" style={{ background: SOURCE_COLORS[row.source] }} />{row.source}{row.hasFbclid && <small> · fbclid</small>}</td>
                  <td>{row.sourceType}</td>
                  <td>{row.campaign || "—"}</td>
                  <td>{row.adContent || "—"}</td>
                  <td>{row.firstTouch}</td>
                  <td>{row.lastTouch}</td>
                  <td dir="ltr">{row.landingPage || "—"}</td>
                  <td>{row.governorate}</td>
                  <td className="actions">
                    <button type="button" onClick={() => setOpenId(row.orderId)} title="تفاصيل الأوردر"><Eye size={15} /> تفاصيل</button>
                    <StatusActions orderId={row.orderId} value={row.value} status={row.status} busy={busyId === row.orderId} onChange={(id, value, next) => void update(id, value, next)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted small">بيانات العميلة متخزنة متشفرة وبتتفك على السيرفر بس لما تفتحي الداشبورد. &quot;رحلة العميلة&quot; بيوريكي خطواتها من أول ما دخلت لحد ما طلبت.</p>
      {openId && (
        <OrderDialog
          orderId={openId}
          row={openRow}
          busy={busyId === openId}
          error={error}
          onChange={(id, value, next) => void update(id, value, next)}
          onClose={() => setOpenId(null)}
        />
      )}
      {editId && details.byId[editId] && (() => {
        const editRow = report.orders.find((row) => row.orderId === editId);
        const current = details.byId[editId]!;
        if (!editRow) return null;
        return (
          <OrderEditDialog
            order={{ ...current, source: "site", offerName: current.offerName || editRow.offerName, products: current.products.map((product) => ({ modelId: product.modelId, name: product.name, quantity: product.quantity, unitPrice: product.unitPrice })) }}
            onClose={() => setEditId(null)}
            onSaved={(_saved, edit) => {
              setEditId(null);
              const totals = editTotals(edit);
              // Shown at once; then the stored copy and the report are fetched again.
              details.put(editId, { ...current, ...edit, governorate: edit.governorate || current.governorate, offerName: edit.offerName || current.offerName, products: editRecordProducts(edit), itemsTotal: totals.itemsTotal, subtotal: totals.subtotal, total: totals.total });
              details.reload(editId);
              onEdited();
            }}
          />
        );
      })()}
    </Panel>
  );
}

const PAGE_SIZE = 30;

/** Loads (and caches) the decrypted details of the orders currently shown. */
function useOrdersDetails(orderIds: string[]) {
  const [version, setVersion] = useState(0);
  const router = useRouter();
  const [byId, setById] = useState<Record<string, OrderDetails | null | undefined>>({});
  const [vaultConfigured, setVaultConfigured] = useState(true);
  const [error, setError] = useState("");
  const requested = useRef(new Set<string>());
  const idsKey = orderIds.join(",");

  useEffect(() => {
    // Only ask for orders not fetched yet (the list grows with "show more").
    const ids = idsKey.split(",").filter((id) => id && !requested.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => requested.current.add(id));
    (async () => {
      try {
        const response = await fetch(`/api/admin/orders?ids=${encodeURIComponent(ids.join(","))}`, { cache: "no-store" });
        if (response.status === 401) {
          router.replace("/admin/login");
          return;
        }
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.success) {
          ids.forEach((id) => requested.current.delete(id));
          setError(result?.error?.message ?? "مقدرناش نجيب تفاصيل الأوردرات.");
          return;
        }
        setError("");
        setVaultConfigured(result.vaultConfigured);
        setById((current) => ({ ...current, ...result.details }));
      } catch {
        ids.forEach((id) => requested.current.delete(id));
        setError("مفيش اتصال. جربي تاني.");
      }
    })();
  }, [idsKey, router, version]);

  /** Fetches one order's details again (after it was edited). */
  function reload(orderId: string) {
    requested.current.delete(orderId);
    setVersion((current) => current + 1);
  }

  function put(orderId: string, value: OrderDetails) {
    setById((current) => ({ ...current, [orderId]: value }));
  }

  return { byId, vaultConfigured, error, reload, put };
}

function OrderCard({ row, details, vaultConfigured, busy, onChange, onJourney, onDeposit, onEdit }: {
  row: OrderRow;
  /** undefined = still loading, null = not stored / unreadable. */
  details: OrderDetails | null | undefined;
  vaultConfigured: boolean;
  busy: boolean;
  onChange: (id: string, value: number, next: OrderStatus) => void;
  onJourney: () => void;
  onDeposit: () => void;
  onEdit: () => void;
}) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const chat = (text: string) => (details ? whatsappChatUrl(details.phone, text) : null);
  const products = details?.products ?? row.products.map((product) => ({ ...product, name: productName(product.modelId), fit: "", unitPrice: null as number | null, link: null as string | null }));
  return (
    <article className={`admin-order status-${row.status}`}>
      <header className="admin-order-head">
        <div>
          <strong dir="ltr" className="mono">{row.orderId}</strong>
          <span className="admin-muted" dir="ltr">{cairoTime(row.createdAt)}</span>
          <span className={`status ${row.status}`}>{STATUS_LABELS[row.status]}</span>
          {row.deposit && <span className="admin-deposit"><BadgeCheck size={14} aria-hidden="true" /> حجز مؤكد بديبوزيت {formatEGP(row.deposit.amount)}</span>}
        </div>
        <div className="admin-order-source">
          <span className="dot" style={{ background: SOURCE_COLORS[row.source] }} />{row.source}
          {row.campaign && <small> · {row.campaign}</small>}
        </div>
      </header>

      <div className="admin-order-body">
        <section className="admin-order-customer" aria-label="بيانات العميلة">
          {details ? (
            <dl className="admin-dl">
              <div><dt>الاسم</dt><dd>{details.customerName}</dd></div>
              <div><dt>الموبايل</dt><dd dir="ltr"><a href={`tel:${details.phone}`}>{details.phone}</a>{details.alternatePhone && <> · <a href={`tel:${details.alternatePhone}`}>{details.alternatePhone}</a></>}</dd></div>
              <div className="wide">
                <WhatsAppMenu options={[
                  { label: "✅ تأكيد الطلب والتوصيل (إنستا باي)", href: chat(confirmationMessage({ name: details.customerName, orderId: row.orderId, shippingCost: row.shippingCost })) },
                  { label: "⚖️ سؤال عن الوزن", href: chat(weightMessage({ name: details.customerName, orderId: row.orderId })) },
                  { label: "💬 رسالة عادية", href: chat(orderMessage({ name: details.customerName, orderId: row.orderId })) },
                ]} />
              </div>
              <div><dt>المحافظة / المنطقة</dt><dd>{details.governorate} — {details.area}</dd></div>
              <div className="wide"><dt>العنوان</dt><dd>{details.address}</dd></div>
              {details.notes && <div className="wide"><dt>ملاحظات</dt><dd className="pre">{details.notes}</dd></div>}
              {details.importedFrom === "telegram" && <div className="wide"><dd className="admin-muted">البيانات دي اتكملت من رسالة تيليجرام</dd></div>}
            </dl>
          ) : details === undefined ? (
            <p className="admin-muted">جاري تحميل بيانات العميلة…</p>
          ) : (
            <p className="admin-muted small">
              {vaultConfigured
                ? "بيانات العميلة مش متخزنة للأوردر ده (اتسجل قبل تفعيل الحفظ). ارفعي ملف تيليجرام في تبويب \"الأوردرات القديمة\" وهتتكمل تلقائيًا."
                : "بيانات العميلة مش بتتخزن لسه لأن ORDER_DATA_KEY مش متضاف على Vercel. تلاقيها في تيليجرام برقم الطلب."}
              {" "}المحافظة: {row.governorate}
            </p>
          )}
        </section>

        <section className="admin-order-items" aria-label="المنتجات">
          <p className="admin-order-offer">{row.offerName}</p>
          <ul>
            {products.map((product, index) => {
              const image = findProduct(product.modelId)?.image;
              return (
                <li key={`${product.modelId}-${index}`}>
                  {image ? (
                    <a href={product.link ?? image} target="_blank" rel="noreferrer" className="admin-order-thumb" aria-label={`صورة ${product.name}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- small admin thumbnail */}
                      <img src={image} alt="" width={56} height={56} loading="lazy" />
                    </a>
                  ) : <span className="admin-order-thumb missing" title="الصورة مش متاحة">مفيش صورة</span>}
                  <div>
                    <strong>{product.name}</strong>
                    {product.fit && <small>{product.fit}</small>}
                  </div>
                  <span className="qty">× {product.quantity}</span>
                  <span className="price">{!details ? "" : product.unitPrice === null ? "ضمن العرض" : formatEGP(product.unitPrice * product.quantity)}</span>
                  {details && (
                    <WhatsAppLink
                      compact
                      href={chat(unavailableMessage({ name: details.customerName, orderId: row.orderId, productName: product.name, productId: product.modelId, origin, category: findProduct(product.modelId)?.category }))}
                      label={`${product.name} مش متوفر — ابعتي بدائل`}
                    />
                  )}
                  {details && hasWeightFit(findProduct(product.modelId)?.category) && (
                    <WhatsAppLink
                      compact
                      text="وزنها؟"
                      href={chat(weightMessage({ name: details.customerName, orderId: row.orderId, productName: product.name, productId: product.modelId }))}
                      label={`اسألي عن وزنها علشان ${product.name}`}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <dl className="admin-totals">
            {details && details.offerPrice > 0 && <div><dt>سعر العرض</dt><dd>{formatEGP(details.offerPrice)}</dd></div>}
            {details && details.itemsTotal > 0 && <div><dt>القطع المنفردة</dt><dd>{formatEGP(details.itemsTotal)}</dd></div>}
            <div><dt>الشحن</dt><dd>{row.shippingCost === null ? "لسه هيتأكد" : formatEGP(row.shippingCost)}</dd></div>
            <div className="grand"><dt>الإجمالي</dt><dd>{row.total === null ? `${formatEGP(row.subtotal)} + الشحن` : formatEGP(row.total)}</dd></div>
            {row.confirmedValue !== null && row.confirmedValue !== row.value && <div><dt>اتحصل فعلاً</dt><dd>{formatEGP(row.confirmedValue)}</dd></div>}
            {row.deposit && <div><dt>ديبوزيت مدفوع</dt><dd>− {formatEGP(row.deposit.amount)}</dd></div>}
            {row.deposit && row.total !== null && <div className="grand"><dt>الباقي عند الاستلام</dt><dd>{formatEGP(Math.max(0, row.total - row.deposit.amount))}</dd></div>}
          </dl>
        </section>
      </div>

      <footer className="admin-order-actions actions">
        <button type="button" onClick={onJourney}><Eye size={15} /> رحلة العميلة</button>
        <button type="button" disabled={busy || !details} onClick={onEdit} title={details ? "تبديل أو إضافة أو شيل منتجات، وتعديل البيانات والشحن" : "بيانات الأوردر مش متسجلة علشان يتعدل"}><Pencil size={15} /> تعديل الأوردر</button>
        <button type="button" disabled={busy} onClick={onDeposit} className={row.deposit ? "deposit-on" : undefined}><BadgeCheck size={15} /> {row.deposit ? "تعديل الديبوزيت" : "تأكيد بديبوزيت"}</button>
        <StatusActions orderId={row.orderId} value={row.value} status={row.status} busy={busy} onChange={onChange} />
      </footer>
    </article>
  );
}

type OrderDetailsResponse = {
  order: AnalyticsOrder;
  details: OrderDetails | null;
  detailsState: "ok" | "not_stored" | "unreadable";
  journey: JourneyEntry[];
  vaultConfigured: boolean;
};

function OrderDialog({ orderId, row, busy, error, onChange, onClose }: {
  orderId: string;
  row: OrderRow | null;
  busy: boolean;
  error: string;
  onChange: (id: string, value: number, next: OrderStatus) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<OrderDetailsResponse | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/admin/orders/${orderId}`, { cache: "no-store" });
        if (response.status === 401) {
          router.replace("/admin/login");
          return;
        }
        const result = await response.json().catch(() => null);
        if (cancelled) return;
        if (!response.ok || !result?.success) setLoadError(result?.error?.message ?? "مقدرناش نجيب تفاصيل الأوردر.");
        else setData(result);
      } catch {
        if (!cancelled) setLoadError("مفيش اتصال. جربي تاني.");
      }
    })();
    return () => { cancelled = true; };
  }, [orderId, router]);

  // The table row is updated right away after a status change; the fetched copy may be older.
  const status = row?.status ?? data?.order.status ?? "submitted";
  const value = row?.value ?? (data ? data.order.total ?? data.order.subtotal : 0);
  const details = data?.details ?? null;

  return (
    <dialog
      ref={dialogRef}
      className="admin-dialog"
      dir="rtl"
      aria-labelledby="order-dialog-title"
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="admin-dialog-inner">
        <header className="admin-dialog-head">
          <div>
            <h2 id="order-dialog-title" dir="ltr">{orderId}</h2>
            <p className="admin-muted">
              {data && cairoTime(data.order.createdAt)} · <span className={`status ${status}`}>{STATUS_LABELS[status]}</span>
              {row?.confirmedValue != null && <> · اتحصل {formatEGP(row.confirmedValue)}</>}
            </p>
          </div>
          <button type="button" className="admin-icon-btn" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
        </header>

        {loadError && <p className="admin-error" role="alert">{loadError}</p>}
        {!data && !loadError && <p className="admin-muted">جاري التحميل…</p>}

        {data && (
          <div className="admin-dialog-body">
            <section className="admin-detail">
              <h3>بيانات العميلة</h3>
              {details ? (
                <dl className="admin-dl">
                  <div><dt>الاسم</dt><dd>{details.customerName}</dd></div>
                  <div><dt>الموبايل</dt><dd dir="ltr"><a href={`tel:${details.phone}`}>{details.phone}</a></dd></div>
                  {details.alternatePhone && <div><dt>رقم تاني</dt><dd dir="ltr"><a href={`tel:${details.alternatePhone}`}>{details.alternatePhone}</a></dd></div>}
                  <div><dt>المحافظة</dt><dd>{details.governorate}</dd></div>
                  <div><dt>المنطقة</dt><dd>{details.area}</dd></div>
                  <div className="wide"><dt>العنوان</dt><dd>{details.address}</dd></div>
                  {details.notes && <div className="wide"><dt>ملاحظات</dt><dd className="pre">{details.notes}</dd></div>}
                  {details.importedFrom === "telegram" && <div className="wide"><dd className="admin-muted">البيانات دي اتكملت من رسالة تيليجرام (الأوردر اتسجل قبل حفظ بيانات العميلة).</dd></div>}
                </dl>
              ) : (
                <p className="admin-note">
                  {data.detailsState === "unreadable"
                    ? "بيانات العميلة متخزنة بس مش قادرين نفكها بالمفتاح الحالي (ORDER_DATA_KEY اتغير). تلاقيها في رسالة تيليجرام برقم الطلب."
                    : !data.vaultConfigured
                      ? "بيانات العميلة مش بتتخزن لسه لأن ORDER_DATA_KEY مش متضاف على Vercel. تلاقيها في رسالة تيليجرام برقم الطلب."
                      : "الأوردر ده اتسجل قبل تفعيل حفظ بيانات العميلة. ارفعي ملف تيليجرام في تبويب \"الأوردرات القديمة\" وبياناتها هتتكمل هنا تلقائيًا."}
                </p>
              )}
            </section>

            <section className="admin-detail">
              <h3>المنتجات · {data.order.offerName}</h3>
              <div className="admin-table-wrap">
                <table className="admin-table compact">
                  <thead><tr><th>المنتج</th><th>المقاس</th><th>الكمية</th><th>سعر القطعة</th><th>الإجمالي</th></tr></thead>
                  <tbody>
                    {(details?.products ?? data.order.products.map((product) => ({ ...product, name: productName(product.modelId), fit: "", unitPrice: null, link: null }))).map((product, index) => {
                      const image = findProduct(product.modelId)?.image;
                      return (
                        <tr key={`${product.modelId}-${index}`}>
                          <td>
                            {image ? (
                              <a className="admin-product" href={product.link ?? image} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element -- tiny admin thumbnail */}
                                <img src={image} alt="" width={34} height={34} loading="lazy" />
                                <span>{product.name}</span>
                                <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            ) : <>{product.name} <small className="admin-muted">(الصورة مش متاحة)</small></>}
                          </td>
                          <td className="wrap">{product.fit || "—"}</td>
                          <td>{product.quantity}</td>
                          <td>{!details ? "—" : product.unitPrice === null ? "ضمن العرض" : formatEGP(product.unitPrice)}</td>
                          <td>{!details || product.unitPrice === null ? "—" : formatEGP(product.unitPrice * product.quantity)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <dl className="admin-totals">
                {details && details.offerPrice > 0 && <div><dt>سعر العرض</dt><dd>{formatEGP(details.offerPrice)}</dd></div>}
                {details && details.itemsTotal > 0 && <div><dt>القطع المنفردة</dt><dd>{formatEGP(details.itemsTotal)}</dd></div>}
                <div><dt>المجموع</dt><dd>{formatEGP(data.order.subtotal)}</dd></div>
                <div><dt>الشحن</dt><dd>{data.order.shippingCost === null ? "لسه هيتأكد" : formatEGP(data.order.shippingCost)}</dd></div>
                <div className="grand"><dt>الإجمالي</dt><dd>{data.order.total === null ? `${formatEGP(data.order.subtotal)} + الشحن` : formatEGP(data.order.total)}</dd></div>
              </dl>
            </section>

            <section className="admin-detail">
              <h3>المصدر</h3>
              <dl className="admin-dl">
                <div><dt>المصدر</dt><dd><span className="dot" style={{ background: SOURCE_COLORS[data.order.source] }} />{data.order.source} · {data.order.sourceType}</dd></div>
                <div><dt>الحملة</dt><dd>{data.order.campaign || "—"}</dd></div>
                <div><dt>Ad Content</dt><dd>{data.order.adContent || "—"}</dd></div>
                <div><dt>Landing Page</dt><dd dir="ltr">{data.order.landingPage || "—"}</dd></div>
                <TouchDetails label="آخر زيارة (اللي اتحسب لها الطلب)" touch={data.order.lastTouch} />
                {data.order.firstTouch && data.order.firstTouch.at !== data.order.lastTouch?.at && <TouchDetails label="أول زيارة" touch={data.order.firstTouch} />}
              </dl>
            </section>

            <section className="admin-detail">
              <h3>رحلة العميلة</h3>
              <JourneyTimeline entries={data.journey} />
            </section>
          </div>
        )}

        {error && <p className="admin-error" role="alert">{error}</p>}
        <footer className="admin-dialog-actions actions">
          <StatusActions orderId={orderId} value={value} status={status} busy={busy || !data} onChange={onChange} />
        </footer>
      </div>
    </dialog>
  );
}

function TouchDetails({ label, touch }: { label: string; touch: Touch | null }) {
  if (!touch) return null;
  const tags = [
    touch.utmSource && `utm_source=${touch.utmSource}`,
    touch.utmMedium && `utm_medium=${touch.utmMedium}`,
    touch.utmCampaign && `utm_campaign=${touch.utmCampaign}`,
    touch.utmContent && `utm_content=${touch.utmContent}`,
    touch.utmTerm && `utm_term=${touch.utmTerm}`,
  ].filter(Boolean);
  return (
    <div className="wide">
      <dt>{label}</dt>
      <dd className="admin-touch">
        <span>{touch.channel}{touch.at && <> · <time dir="ltr">{cairoTime(touch.at)}</time></>}</span>
        {tags.length > 0 && <code dir="ltr">{tags.join(" | ")}</code>}
        <span className="admin-muted">
          Facebook Click ID (fbclid): {touch.fbclid ? <code dir="ltr" title={touch.fbclid}>{touch.fbclid.length > 24 ? `${touch.fbclid.slice(0, 24)}…` : touch.fbclid}</code> : "مفيش"}
          {touch.landingPage && <> · صفحة الدخول <code dir="ltr">{touch.landingPage}</code></>}
          {touch.referrer && <> · جاي من <code dir="ltr">{touch.referrer}</code></>}
        </span>
      </dd>
    </div>
  );
}

const PAGE_NAMES: Record<string, string> = { "/": "الصفحة الرئيسية", "/checkout": "صفحة الطلب" };

function pageName(path: string) {
  if (PAGE_NAMES[path]) return PAGE_NAMES[path];
  if (path.startsWith("/offer/")) return "صفحة اختيار قطع العرض";
  return path;
}

function journeyText(entry: JourneyEntry) {
  switch (entry.e) {
    case "visit": {
      const tags = [entry.u && `source=${entry.u}`, entry.m && `medium=${entry.m}`, entry.n && `content=${entry.n}`].filter(Boolean).join(" | ");
      return `دخلت الموقع من ${entry.s}${entry.c ? ` · حملة ${entry.c}` : ""}${tags ? ` · ${tags}` : ""}${entry.f ? " · fbclid" : ""}${entry.r ? ` · جاية من ${entry.r}` : ""}${entry.l ? ` · أول صفحة ${entry.l}` : ""}`;
    }
    case "page": return `فتحت ${pageName(entry.l)}`;
    case "view": return `فتحت ${productName(entry.p)}`;
    case "add": return `أضافت ${productName(entry.p)} للسلة${entry.q > 1 ? ` × ${entry.q}` : ""}`;
    case "remove": return `شالت ${productName(entry.p)} من السلة${entry.q > 1 ? ` × ${entry.q}` : ""}`;
    case "checkout": return "بدأت إتمام الطلب (Initiate Checkout)";
    case "order": return `بعتت الطلب ${entry.o} · ${formatEGP(entry.v)}`;
  }
}

function JourneyTimeline({ entries }: { entries: JourneyEntry[] }) {
  if (entries.length <= 1) {
    return <p className="admin-muted small">مفيش خطوات متسجلة قبل الطلب. تسجيل الرحلة بدأ مع تحديث الداشبورد، فالأوردرات اللي قبله مالهاش رحلة، وكمان لو المتصفح مانع التتبع.</p>;
  }
  return (
    <ol className="admin-journey">
      {entries.map((entry, index) => (
        <li key={`${entry.at}-${index}`} className={`step-${entry.e}`}>
          <time dir="ltr">{cairoTime(entry.at)}</time>
          <span>{journeyText(entry)}</span>
        </li>
      ))}
    </ol>
  );
}

// ── Shared bits ────────────────────────────────────────────────────────────

function TypeTable({ rows }: { rows: Report["byType"] }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table compact">
        <thead><tr><th>النوع</th><th>Sessions</th><th>Submitted</th><th>Confirmed</th><th>قيمة المؤكد</th><th>Conv.</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.type}>
              <td><span className="dot" style={{ background: TYPE_COLORS[row.type] }} />{TYPE_LABELS[row.type]}</td>
              <td>{integer.format(row.sessions)}</td>
              <td>{row.submitted}</td>
              <td>{row.confirmed}</td>
              <td>{formatEGP(row.confirmedValue)}</td>
              <td>{percent(row.submittedConversion)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatCard({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" }) {
  return (
    <div className={`admin-card${tone ? ` ${tone}` : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="admin-panel">
      <div className="admin-panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Charts render left-to-right inside the RTL page so axes and legends stay readable. */
function ChartBox({ height, children }: { height: number; children: React.ReactElement }) {
  return (
    <div className="admin-chart" dir="ltr" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </div>
  );
}

function Empty({ text = "مفيش بيانات في الفترة دي لسه." }: { text?: string }) {
  return <p className="admin-muted empty">{text}</p>;
}
