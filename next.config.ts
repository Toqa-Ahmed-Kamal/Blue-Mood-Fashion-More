import type { NextConfig } from "next";

// A production build without BM_HOSTS would answer 404 on every Blue Mood address: stop the build instead.
// (Same rule as assertProductionHosts in lib/platform/config.ts, kept inline so the config has no app imports.)
if (process.env.VERCEL_ENV === "production" && !(process.env.BM_HOSTS ?? "").split(",").some((host) => host.trim())) {
  throw new Error("BM_HOSTS is empty on a production build. Set it to every Blue Mood address (see docs/platform-runbook.md).");
}

const nextConfig: NextConfig = {
  // The one-time setup (/platform/setup) applies the SQL migrations at runtime: ship the drizzle/ folder with it.
  outputFileTracingIncludes: {
    "/api/platform/setup": ["./drizzle/**/*"],
  },
  experimental: {
    // Two root layouts (Blue Mood's and the neutral one): unmatched URLs use app/global-not-found.tsx.
    globalNotFound: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
