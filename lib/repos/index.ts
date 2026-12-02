// Entry point for screens and APIs: getRepos() → the platform repositories on the configured database.
import { getDb } from "../db/client.ts";
import { createRepos } from "./pg.ts";
import type { Repos } from "./types.ts";

export type * from "./types.ts";

let repos: Repos | null = null;

export function getRepos(): Repos {
  repos ??= createRepos(getDb());
  return repos;
}
