// Which host is which (server only). Read from the environment; nothing here touches storage.
//
//   BM_HOSTS          every address Blue Mood answers on (comma separated). Required on production.
//   PLATFORM_HOSTS    addresses where /platform (super admin) is served. Empty = /platform is off.
//   PREVIEW_STORE_SLUG  on a Vercel preview, the deployment's own URL shows this (demo) store. Default "demo".
//   ?store=<slug>     development only (next dev): pick a store on localhost.

/** Lower-case, no trailing dot, default ports dropped. Keeps a non-default port (localhost:3211). */
export function normalizeHost(raw: string | null | undefined): string {
  let host = String(raw ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (host.endsWith(":80") || host.endsWith(":443")) host = host.replace(/:(80|443)$/, "");
  return host;
}

const list = (value: string | undefined) => new Set((value ?? "").split(",").map(normalizeHost).filter(Boolean));

export type PlatformHosts = {
  bmHosts: Set<string>;
  platformHosts: Set<string>;
  /** Vercel preview only: this deployment's own addresses (shown as the preview store). */
  previewDeploymentHosts: Set<string>;
  previewStoreSlug: string;
  /** ?store=<slug> is honoured only under `next dev`. */
  devStoreParam: boolean;
};

export function platformHosts(): PlatformHosts {
  const isPreview = process.env.VERCEL_ENV === "preview";
  return {
    bmHosts: list(process.env.BM_HOSTS),
    platformHosts: list(process.env.PLATFORM_HOSTS),
    previewDeploymentHosts: isPreview ? list([process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].filter(Boolean).join(",")) : new Set(),
    previewStoreSlug: (process.env.PREVIEW_STORE_SLUG ?? "demo").trim().toLowerCase() || "demo",
    devStoreParam: process.env.NODE_ENV === "development" && !process.env.VERCEL_ENV,
  };
}

/** For next.config: a production build without BM_HOSTS would 404 Blue Mood, so it must fail instead. */
export function assertProductionHosts(env: NodeJS.ProcessEnv = process.env) {
  if (env.VERCEL_ENV === "production" && list(env.BM_HOSTS).size === 0) {
    throw new Error("BM_HOSTS is empty on a production build. Set it to every Blue Mood address (see docs/platform-runbook.md).");
  }
}
