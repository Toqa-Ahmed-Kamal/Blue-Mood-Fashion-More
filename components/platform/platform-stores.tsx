"use client";

import { SHOP_TEMPLATES } from "@/lib/shop-templates";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { StoreRow } from "@/lib/platform/admin-api";
import { FEATURE_IDS, STORE_FEATURES, type StoreFeature, type StoreFeatures } from "@/lib/platform/store-feature-list";
import type { StoreNumbers } from "@/lib/platform/store-numbers";
import { fillText, platformTexts as t, storeTexts } from "@/messages/ar";

type Plan = { id: string; name: string; limits: { products: number; staff: number; orders_per_month: number; price?: number } };
type Props = { adminName: string; initialStores: StoreRow[]; plans: Plan[]; loadError: string | null };
type ApiBody = { success?: boolean; error?: { message?: string } } & Record<string, unknown>;

const STATUSES = ["trial", "active", "suspended", "expired"] as const;
const dateFormat = new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Cairo" });
const showDate = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : null);
/** yyyy-mm-dd in Cairo, for <input type="date">. */
const inputDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) : "");
const count = new Intl.NumberFormat("ar-EG");

async function call(url: string, method: string, body?: object): Promise<{ ok: boolean; body: ApiBody }> {
  try {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const parsed = ((await response.json().catch(() => null)) ?? {}) as ApiBody;
    return { ok: response.ok && parsed.success === true, body: parsed };
  } catch {
    return { ok: false, body: { error: { message: storeTexts.serviceUnavailable } } };
  }
}
const errorOf = (body: ApiBody) => body.error?.message ?? storeTexts.serviceUnavailable;

/** The super admin's screen: the stores list, "new store", and a panel per store. */
export function PlatformStores({ adminName, initialStores, plans, loadError }: Props) {
  const router = useRouter();
  const [stores, setStores] = useState(initialStores);
  const [planList, setPlanList] = useState(plans);
  const [showPlans, setShowPlans] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; link: string | null } | null>(null);
  const [numbers, setNumbers] = useState<Record<string, StoreNumbers | null> | null>(null);

  useEffect(() => {
    // After the list shows: each store's orders and sales take a moment to add up.
    let live = true;
    call("/api/platform/stores/numbers", "GET").then((result) => {
      if (live && result.ok) setNumbers(result.body.numbers as Record<string, StoreNumbers | null>);
    });
    return () => {
      live = false;
    };
  }, []);

  const replace = (store: StoreRow) => setStores((list) => list.map((item) => (item.id === store.id ? store : item)));
  const term = search.trim().toLowerCase();
  const archivedCount = stores.filter((store) => store.archived).length;
  const inView = stores.filter((store) => store.archived === showArchived);
  const shown = term ? inView.filter((store) => store.name.toLowerCase().includes(term) || store.slug.includes(term) || store.hosts.some((host) => host.includes(term))) : inView;

  async function signOut() {
    await fetch("/api/platform/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/platform/login");
    router.refresh();
  }

  return (
    <main className="platform-page">
      <header className="platform-header">
        <div>
          <h1>{t.title}</h1>
          <p className="neutral-muted">{fillText(t.signedInAs, { name: adminName })}</p>
        </div>
        <button type="button" className="neutral-link" onClick={signOut}>{t.signOut}</button>
      </header>

      {loadError && <p className="neutral-error" role="alert">{loadError}</p>}

      {notice && (
        <section className="platform-notice" role="status">
          <p>{notice.text}</p>
          {notice.link && <OneTimeLink url={notice.link} />}
          <button type="button" className="neutral-button" onClick={() => setNotice(null)}>{t.done}</button>
        </section>
      )}

      <div className="platform-toolbar">
        <input type="search" placeholder={t.search} value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t.search} />
        {!creating && <button type="button" className="neutral-button" onClick={() => setCreating(true)}>{t.newStore}</button>}
        <button type="button" className="platform-secondary" aria-expanded={showPlans} onClick={() => setShowPlans(!showPlans)}>الباقات</button>
        {(archivedCount > 0 || showArchived) && (
          <button type="button" className="platform-secondary" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? "رجوع للمتاجر" : `المؤرشفة (${archivedCount})`}
          </button>
        )}
      </div>

      {showPlans && <PlansPanel plans={planList} onPlans={setPlanList} />}

      {creating && (
        <CreateStoreForm
          plans={planList}
          onCancel={() => setCreating(false)}
          onCreated={(store, link, ownerExisted) => {
            setStores((list) => [store, ...list]);
            setCreating(false);
            setNotice({ text: `${fillText(t.created, { name: store.name })}${ownerExisted ? ` ${t.ownerExisted}` : ""}`, link });
          }}
        />
      )}

      <p className="neutral-muted">{fillText(t.storesCount, { count: inView.length })}</p>
      {stores.length === 0 && !loadError && <p className="platform-empty">{t.noStores}</p>}

      <ul className="platform-list">
        {shown.map((store) => (
          <li key={store.id} className="platform-store">
            <StoreSummary store={store} plan={planList.find((plan) => plan.id === store.planId) ?? null} numbers={numbers ? (numbers[store.id] ?? null) : undefined} open={openId === store.id} onToggle={() => setOpenId(openId === store.id ? null : store.id)} />
            {openId === store.id && <StorePanel store={store} plans={planList} onChange={replace} />}
          </li>
        ))}
      </ul>
    </main>
  );
}

function StatusBadge({ store }: { store: StoreRow }) {
  return <span className={`platform-badge platform-badge-${store.effectiveStatus}`}>{t.status[store.effectiveStatus]}</span>;
}

function periodText(store: StoreRow) {
  // A suspended store keeps showing the date it had (trial end, or paid-until).
  if (store.status === "trial" || (!store.currentPeriodEnd && store.trialEndsAt)) return store.trialEndsAt ? fillText(t.trialEndsOn, { date: showDate(store.trialEndsAt)! }) : t.noEnd;
  return store.currentPeriodEnd ? fillText(t.paidUntilOn, { date: showDate(store.currentPeriodEnd)! }) : t.noEnd;
}

/** undefined = still adding up; null = couldn't be read. */
function NumbersLine({ numbers, plan }: { numbers: StoreNumbers | null | undefined; plan: Plan | null }) {
  if (numbers === undefined) return <span className="neutral-muted platform-numbers">بيحسب الأرقام…</span>;
  if (numbers === null) return <span className="neutral-muted platform-numbers">الأرقام مش متاحة دلوقتي</span>;
  return (
    <span className="platform-numbers">
      <span>آخر ٣٠ يوم: <b>{count.format(numbers.orders)}</b> أوردر</span>
      <span>مبيعات <b>{count.format(numbers.sales)}</b> ج.م</span>
      <span>كل الأوردرات {count.format(numbers.allOrders)}</span>
      <span>{count.format(numbers.products)}{plan ? ` من ${count.format(plan.limits.products)}` : ""} منتج</span>
      <span className={plan && numbers.monthOrders >= plan.limits.orders_per_month ? "platform-over" : undefined}>
        الشهر ده {count.format(numbers.monthOrders)}{plan ? ` من ${count.format(plan.limits.orders_per_month)}` : ""} أوردر
      </span>
    </span>
  );
}

function StoreSummary({ store, plan, numbers, open, onToggle }: { store: StoreRow; plan: Plan | null; numbers: StoreNumbers | null | undefined; open: boolean; onToggle: () => void }) {
  return (
    <div className="platform-summary">
      <span className="platform-dot" style={{ background: store.accentColor ?? "var(--brand)" }} aria-hidden="true" />
      <div className="platform-summary-main">
        <strong>{store.name}</strong>
        <span className="neutral-muted" dir="ltr">{store.hosts[0] ?? store.slug}</span>
        <span className="neutral-muted">{periodText(store)}</span>
        <NumbersLine numbers={numbers} plan={plan} />
      </div>
      <StatusBadge store={store} />
      <button type="button" className="platform-secondary" aria-expanded={open} onClick={onToggle}>{open ? t.close : t.manage}</button>
    </div>
  );
}

function OneTimeLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="platform-link-box">
      <strong>{t.linkTitle}</strong>
      <p className="neutral-muted">{t.linkHint}</p>
      <input readOnly dir="ltr" value={url} onFocus={(event) => event.currentTarget.select()} aria-label={t.linkTitle} />
      <button
        type="button"
        className="platform-secondary"
        onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => undefined)}
      >
        {copied ? t.copied : t.copy}
      </button>
    </div>
  );
}

function CreateStoreForm({ plans, onCancel, onCreated }: { plans: Plan[]; onCancel: () => void; onCreated: (store: StoreRow, link: string | null, ownerExisted: boolean) => void }) {
  const [form, setForm] = useState({ name: "", slug: "", host: "", planId: plans[0]?.id ?? "", start: "trial", trialDays: "14", currentPeriodEnd: "", accentColor: "#1f6feb", ownerName: "", ownerEmail: "", template: "empty" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [field]: event.target.value });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const trial = form.start === "trial";
    const { ok, body } = await call("/api/platform/stores", "POST", {
      name: form.name,
      slug: form.slug,
      host: form.host,
      planId: form.planId,
      trialDays: trial ? Number(form.trialDays) : null,
      currentPeriodEnd: trial ? null : form.currentPeriodEnd || null,
      accentColor: form.accentColor,
      ownerName: form.ownerName,
      ownerEmail: form.ownerEmail,
      template: form.template,
    });
    setBusy(false);
    if (ok) onCreated(body.store as StoreRow, (body.setPasswordUrl as string | null) ?? null, body.ownerExisted === true);
    else setError(errorOf(body));
  }

  return (
    <form className="platform-card neutral-form" onSubmit={submit}>
      <h2>{t.newStore}</h2>
      <div className="platform-grid">
        <label>{t.storeName}<input required value={form.name} onChange={set("name")} /></label>
        <label>
          {t.slug}
          <input required dir="ltr" pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={40} value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value.toLowerCase() })} />
          <small className="neutral-muted">{t.slugHint}</small>
        </label>
        <label className="platform-wide">
          {t.host}
          <input required dir="ltr" placeholder="rose-shop.vercel.app" value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") })} />
          <small className="neutral-muted">{t.hostHint}</small>
        </label>
        <label>
          {t.plan}
          <select required value={form.planId} onChange={set("planId")}>
            {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
          </select>
        </label>
        <label>{t.accentColor}<input type="color" value={form.accentColor} onChange={set("accentColor")} /></label>
        <label>
          {t.start}
          <select value={form.start} onChange={set("start")}>
            <option value="trial">{t.startTrial}</option>
            <option value="paid">{t.startPaid}</option>
          </select>
        </label>
        {form.start === "trial" ? (
          <label>{t.trialDays}<input type="number" min={1} max={365} required value={form.trialDays} onChange={set("trialDays")} /></label>
        ) : (
          <label>{t.paidUntil}<input type="date" required value={form.currentPeriodEnd} onChange={set("currentPeriodEnd")} /></label>
        )}
        <label className="platform-wide">
          أقسام المنتجات للبداية
          <select value={form.template} onChange={set("template")}>
            {SHOP_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
          <small className="neutral-muted">{SHOP_TEMPLATES.find((template) => template.id === form.template)?.sections.map((section) => section.name).join("، ") || "يضيف المالك الأقسام بنفسه من لوحة المتجر."}</small>
        </label>
        <label>{t.ownerName}<input required value={form.ownerName} onChange={set("ownerName")} /></label>
        <label>
          {t.ownerEmail}
          <input type="email" required dir="ltr" value={form.ownerEmail} onChange={set("ownerEmail")} />
          <small className="neutral-muted">{t.ownerHint}</small>
        </label>
      </div>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      <div className="platform-actions">
        <button type="submit" className="neutral-button" disabled={busy}>{busy ? t.creating : t.create}</button>
        <button type="button" className="platform-secondary" onClick={onCancel} disabled={busy}>{t.cancel}</button>
      </div>
    </form>
  );
}

function StorePanel({ store, plans, onChange }: { store: StoreRow; plans: Plan[]; onChange: (store: StoreRow) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownerLink, setOwnerLink] = useState<string | null>(null);
  const [details, setDetails] = useState({ name: store.name, planId: store.planId, status: store.status, trialEndsAt: inputDate(store.trialEndsAt), currentPeriodEnd: inputDate(store.currentPeriodEnd), accentColor: store.accentColor ?? "#1f6feb" });
  const [days, setDays] = useState("30");
  const [newHost, setNewHost] = useState("");

  async function act(url: string, method: string, body: object) {
    setBusy(true);
    setError(null);
    const result = await call(url, method, body);
    setBusy(false);
    if (!result.ok) {
      setError(errorOf(result.body));
      return false;
    }
    const updated = result.body.store as StoreRow;
    onChange(updated);
    setDetails({ name: updated.name, planId: updated.planId, status: updated.status, trialEndsAt: inputDate(updated.trialEndsAt), currentPeriodEnd: inputDate(updated.currentPeriodEnd), accentColor: updated.accentColor ?? "#1f6feb" });
    return true;
  }
  const storeUrl = `/api/platform/stores/${encodeURIComponent(store.id)}`;
  const set = (field: keyof typeof details) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDetails({ ...details, [field]: event.target.value });

  async function newOwnerLink() {
    setBusy(true);
    setError(null);
    setOwnerLink(null);
    const result = await call(`${storeUrl}/owner-link`, "POST");
    setBusy(false);
    const code = result.body.error && (result.body.error as { code?: string }).code;
    if (result.ok && typeof result.body.url === "string") setOwnerLink(result.body.url);
    else setError(code === "NO_HOST" ? t.noHost : code === "NO_OWNER" ? t.noOwner : errorOf(result.body));
  }

  async function enterAsOwner() {
    setBusy(true);
    setError(null);
    const result = await call(`${storeUrl}/impersonate`, "POST");
    setBusy(false);
    if (result.ok && typeof result.body.url === "string") window.open(result.body.url, "_blank", "noopener");
    else setError(result.body.error && (result.body.error as { code?: string }).code === "NO_HOST" ? t.noHost : errorOf(result.body));
  }

  return (
    <div className="platform-panel">
      <p className="neutral-muted">
        {t.owners}: {store.owners.map((owner) => `${owner.name} (${owner.email})`).join("، ") || "—"}
      </p>

      <div className="platform-actions">
        {store.hosts[0] && <a className="platform-secondary" href={`https://${store.hosts[0]}`} target="_blank" rel="noopener noreferrer">{t.open}</a>}
        <button type="button" className="platform-secondary" onClick={enterAsOwner} disabled={busy}>{t.enterAsOwner}</button>
        <button type="button" className="platform-secondary" onClick={newOwnerLink} disabled={busy} title={t.newOwnerLinkHint}>{t.newOwnerLink}</button>
        {store.archived ? (
          <button type="button" className="platform-secondary" disabled={busy} onClick={() => act(`${storeUrl}/archive`, "POST", { archived: false })}>رجوع من الأرشيف</button>
        ) : (
          <button type="button" className="platform-danger" disabled={busy} onClick={() => window.confirm(`أرشفة ${store.name}؟ المتجر هيتوقف ويختفي من القائمة. بياناته كلها بتفضل محفوظة، وتقدري ترجعيه في أي وقت.`) && act(`${storeUrl}/archive`, "POST", { archived: true })}>أرشفة</button>
        )}
        {store.status === "suspended" ? (
          <button type="button" className="platform-secondary" disabled={busy} onClick={() => act(storeUrl, "PATCH", { status: store.currentPeriodEnd || !store.trialEndsAt ? "active" : "trial" })}>{t.activate}</button>
        ) : (
          <button type="button" className="platform-danger" disabled={busy} onClick={() => window.confirm(fillText(t.confirmSuspend, { name: store.name })) && act(storeUrl, "PATCH", { status: "suspended" })}>{t.suspend}</button>
        )}
      </div>

      {ownerLink && <OneTimeLink url={ownerLink} />}

      <form className="platform-inline" onSubmit={(event) => { event.preventDefault(); act(storeUrl, "PATCH", { extendDays: Number(days) }); }}>
        <label>{t.renewDays}<input type="number" min={1} max={3650} required value={days} onChange={(event) => setDays(event.target.value)} /></label>
        <button type="submit" className="neutral-button" disabled={busy}>{t.renew}</button>
        <small className="neutral-muted">{t.renewHint}</small>
      </form>

      <form
        className="neutral-form"
        onSubmit={(event) => {
          event.preventDefault();
          act(storeUrl, "PATCH", { name: details.name, planId: details.planId, status: details.status, trialEndsAt: details.trialEndsAt || null, currentPeriodEnd: details.currentPeriodEnd || null, accentColor: details.accentColor });
        }}
      >
        <h3>{t.details}</h3>
        <div className="platform-grid">
          <label>{t.storeName}<input required value={details.name} onChange={set("name")} /></label>
          <label>
            {t.plan}
            <select value={details.planId} onChange={set("planId")}>
              {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
            </select>
          </label>
          <label>
            {t.statusLabel}
            <select value={details.status} onChange={set("status")}>
              {STATUSES.map((status) => <option key={status} value={status}>{t.status[status]}</option>)}
            </select>
          </label>
          <label>{t.accentColor}<input type="color" value={details.accentColor} onChange={set("accentColor")} /></label>
          <label>{t.trialEnds}<input type="date" value={details.trialEndsAt} onChange={set("trialEndsAt")} /></label>
          <label>{t.paidUntil}<input type="date" value={details.currentPeriodEnd} onChange={set("currentPeriodEnd")} /></label>
        </div>
        <button type="submit" className="neutral-button" disabled={busy}>{busy ? t.saving : t.save}</button>
      </form>

      <FeatureSwitches storeUrl={storeUrl} />

      <TeamPanel storeUrl={storeUrl} onStore={onChange} />

      <div>
        <h3>{t.hosts}</h3>
        <ul className="platform-hosts">
          {store.hosts.map((host) => (
            <li key={host}>
              <span dir="ltr">{host}</span>
              <button type="button" className="neutral-link" disabled={busy} onClick={() => window.confirm(fillText(t.confirmRemoveHost, { host })) && act(`${storeUrl}/hosts`, "DELETE", { host })}>{t.removeHost}</button>
            </li>
          ))}
        </ul>
        <form className="platform-inline" onSubmit={async (event) => { event.preventDefault(); if (await act(`${storeUrl}/hosts`, "POST", { host: newHost })) setNewHost(""); }}>
          <input dir="ltr" required placeholder="shop.example.com" value={newHost} onChange={(event) => setNewHost(event.target.value.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))} aria-label={t.addHost} />
          <button type="submit" className="platform-secondary" disabled={busy}>{t.addHost}</button>
        </form>
      </div>

      {error && <p className="neutral-error" role="alert">{error}</p>}
    </div>
  );
}

/** On/off for each feature of this store. Everything is on until turned off here; the store's team can't change it. */
function FeatureSwitches({ storeUrl }: { storeUrl: string }) {
  const [features, setFeatures] = useState<StoreFeatures | null>(null);
  const [busy, setBusy] = useState<StoreFeature | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call(`${storeUrl}/features`, "GET").then((result) => {
      if (!live) return;
      if (result.ok) setFeatures(result.body.features as StoreFeatures);
      else setError(errorOf(result.body));
    });
    return () => {
      live = false;
    };
  }, [storeUrl]);

  async function toggle(id: StoreFeature, on: boolean) {
    setBusy(id);
    setError(null);
    const result = await call(`${storeUrl}/features`, "PUT", { features: { [id]: on } });
    setBusy(null);
    if (result.ok) setFeatures(result.body.features as StoreFeatures);
    else setError(errorOf(result.body));
  }

  return (
    <div className="platform-features">
      <h3>خصائص المتجر</h3>
      <p className="neutral-muted">اللي تقفليه يختفي من لوحة المتجر ومن صفحته على طول. بياناته بتفضل محفوظة لو رجعتي فتحتيه.</p>
      {!features && !error && <p className="neutral-muted">بيحمّل…</p>}
      {features && (
        <ul>
          {FEATURE_IDS.map((id) => (
            <li key={id}>
              <label>
                <input type="checkbox" checked={features[id]} disabled={busy !== null} onChange={(event) => toggle(id, event.target.checked)} />
                <span>
                  <strong>{STORE_FEATURES[id].label}</strong>
                  <small className="neutral-muted">{STORE_FEATURES[id].hint}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="neutral-error" role="alert">{error}</p>}
    </div>
  );
}

type Member = { userId: string; name: string; email: string; role: "owner" | "admin" | "staff" };
type Team = { members: Member[]; seats: { used: number; limit: number | null } };
const ROLES = ["owner", "admin", "staff"] as const;

/** The store's team: add someone, change a role, take someone off, or make a new password link. */
function TeamPanel({ storeUrl, onStore }: { storeUrl: string; onStore: (store: StoreRow) => void }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; who: string } | null>(null);
  const [form, setForm] = useState({ name: "", email: "", role: "staff" as Member["role"] });

  useEffect(() => {
    let live = true;
    call(`${storeUrl}/members`, "GET").then((result) => {
      if (!live) return;
      if (result.ok) setTeam({ members: result.body.members as Member[], seats: result.body.seats as Team["seats"] });
      else setError(errorOf(result.body));
    });
    return () => {
      live = false;
    };
  }, [storeUrl]);

  async function act(url: string, method: string, body?: object) {
    setBusy(true);
    setError(null);
    const result = await call(url, method, body);
    setBusy(false);
    if (!result.ok) {
      setError(errorOf(result.body));
      return null;
    }
    if (Array.isArray(result.body.members)) setTeam({ members: result.body.members as Member[], seats: result.body.seats as Team["seats"] });
    if (result.body.store) onStore(result.body.store as StoreRow);
    return result.body;
  }
  const memberUrl = (member: Member) => `${storeUrl}/members/${encodeURIComponent(member.userId)}`;

  return (
    <div className="platform-team">
      <h3>فريق المتجر</h3>
      {team && (
        <p className="neutral-muted">
          {team.seats.limit === null ? `${team.seats.used} من غير المالك` : `${team.seats.used} من ${team.seats.limit} مسموح بيهم في الباقة (من غير المالك)`}
        </p>
      )}
      {!team && !error && <p className="neutral-muted">بيحمّل…</p>}
      {team && (
        <ul className="platform-hosts">
          {team.members.map((member) => (
            <li key={member.userId}>
              <span>
                <strong>{member.name}</strong> <span className="neutral-muted" dir="ltr">{member.email}</span>
              </span>
              <span className="platform-actions">
                <select
                  aria-label={`صلاحية ${member.name}`}
                  value={member.role}
                  disabled={busy}
                  onChange={(event) => void act(memberUrl(member), "PATCH", { role: event.target.value })}
                >
                  {ROLES.map((role) => <option key={role} value={role}>{storeTexts.roles[role]}</option>)}
                </select>
                <button
                  type="button"
                  className="neutral-link"
                  disabled={busy}
                  onClick={async () => {
                    const body = await act(memberUrl(member), "POST");
                    if (body && typeof body.url === "string") setLink({ url: body.url, who: member.name });
                  }}
                >
                  رابط كلمة سر
                </button>
                <button type="button" className="neutral-link" disabled={busy} onClick={() => window.confirm(`تشيلي ${member.name} من المتجر؟ الحساب هيفضل موجود، بس الدخول للمتجر ده هيتقفل.`) && void act(memberUrl(member), "DELETE")}>
                  شيل
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {link && (
        <div>
          <p className="neutral-muted">رابط لمرة واحدة لـ {link.who} (صالح ٤٨ ساعة). ابعتيه بنفسك:</p>
          <OneTimeLink url={link.url} />
        </div>
      )}
      <form
        className="platform-inline"
        onSubmit={async (event) => {
          event.preventDefault();
          const body = await act(`${storeUrl}/members`, "POST", form);
          if (!body) return;
          setForm({ name: "", email: "", role: "staff" });
          if (typeof body.setPasswordUrl === "string") setLink({ url: body.setPasswordUrl, who: form.name || form.email });
          else setLink(null);
        }}
      >
        <input placeholder="الاسم" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-label="الاسم" />
        <input dir="ltr" type="email" required placeholder="email@example.com" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} aria-label="الإيميل" />
        <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as Member["role"] })} aria-label="الصلاحية">
          {ROLES.map((role) => <option key={role} value={role}>{storeTexts.roles[role]}</option>)}
        </select>
        <button type="submit" className="platform-secondary" disabled={busy}>ضيفي للفريق</button>
      </form>
      <small className="neutral-muted">لو الإيميل له حساب، الدخول بنفس كلمة السر. لو جديد، بيطلعلك رابط لعمل كلمة سر.</small>
      {error && <p className="neutral-error" role="alert">{error}</p>}
    </div>
  );
}

type PlanForm = { id: string; name: string; price: string; products: string; staff: string; ordersPerMonth: string };
const toForm = (plan: Plan): PlanForm => ({ id: plan.id, name: plan.name, price: String(plan.limits.price ?? 0), products: String(plan.limits.products), staff: String(plan.limits.staff), ordersPerMonth: String(plan.limits.orders_per_month) });
const EMPTY_PLAN: PlanForm = { id: "", name: "", price: "0", products: "100", staff: "2", ordersPerMonth: "1000" };

/** Plans: name, monthly price and what each allows. A change applies to every store on the plan at once. */
function PlansPanel({ plans, onPlans }: { plans: Plan[]; onPlans: (plans: Plan[]) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="platform-notice platform-plans">
      <h2>الباقات</h2>
      <p className="neutral-muted">
        المنتجات والأوردرات في الشهر بيتطبقوا على المتجر على طول: لما يوصل للحد، إضافة منتج جديد بتتقفل، والموقع بيوقف استقبال أوردرات لحد أول الشهر الجاي. الفريق من غير المالك. السعر للعرض بس، مفيش تحصيل فلوس لسه.
      </p>
      {plans.map((plan) => <PlanRow key={plan.id} initial={toForm(plan)} isNew={false} onSaved={onPlans} />)}
      {adding ? (
        <PlanRow initial={EMPTY_PLAN} isNew onSaved={(list) => { onPlans(list); setAdding(false); }} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" className="platform-secondary" onClick={() => setAdding(true)}>باقة جديدة</button>
      )}
    </section>
  );
}

function PlanRow({ initial, isNew, onSaved, onCancel }: { initial: PlanForm; isNew: boolean; onSaved: (plans: Plan[]) => void; onCancel?: () => void }) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (field: keyof PlanForm) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [field]: event.target.value });
  return (
    <form
      className="neutral-form platform-plan"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setMessage(null);
        const result = await call("/api/platform/plans", "PUT", form);
        setBusy(false);
        if (!result.ok) return setMessage({ ok: false, text: errorOf(result.body) });
        setMessage({ ok: true, text: "اتحفظت ✓" });
        onSaved(result.body.plans as Plan[]);
      }}
    >
      <div className="platform-grid">
        <label>رمز الباقة<input dir="ltr" required disabled={!isNew} value={form.id} onChange={set("id")} placeholder="gold" /></label>
        <label>الاسم<input required value={form.name} onChange={set("name")} /></label>
        <label>السعر في الشهر (ج.م)<input type="number" min={0} required value={form.price} onChange={set("price")} /></label>
        <label>أقصى عدد منتجات<input type="number" min={1} required value={form.products} onChange={set("products")} /></label>
        <label>أقصى أوردرات في الشهر<input type="number" min={1} required value={form.ordersPerMonth} onChange={set("ordersPerMonth")} /></label>
        <label>أفراد الفريق (من غير المالك)<input type="number" min={0} required value={form.staff} onChange={set("staff")} /></label>
      </div>
      <div className="platform-actions">
        <button type="submit" className="neutral-button" disabled={busy}>{busy ? t.saving : isNew ? "ضيفي الباقة" : t.save}</button>
        {onCancel && <button type="button" className="neutral-link" onClick={onCancel}>إلغاء</button>}
        {message && <span className={message.ok ? "neutral-muted" : "neutral-error"} role={message.ok ? "status" : "alert"}>{message.text}</span>}
      </div>
    </form>
  );
}
