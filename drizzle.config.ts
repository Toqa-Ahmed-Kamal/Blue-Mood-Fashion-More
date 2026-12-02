// Migrations for the platform tables (lib/db/schema.ts). `npx drizzle-kit generate` writes SQL to drizzle/;
// they are applied by `npm run platform:db -- migrate` (see docs/platform-runbook.md), never by the build.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  strict: true,
});
