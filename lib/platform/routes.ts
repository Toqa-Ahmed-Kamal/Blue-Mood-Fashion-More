// Internal path of the neutral store pages (app/(neutral)/store-host). Reached only through the proxy's rewrite
// for a store other than Blue Mood; the proxy answers 404 to anyone asking for it directly.
export const INTERNAL_PREFIX = "/store-host";
