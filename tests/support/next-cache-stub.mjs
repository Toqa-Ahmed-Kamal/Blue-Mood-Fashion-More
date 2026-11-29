// Lets node --test import server modules that use next/cache (stock-sync): revalidateTag becomes a no-op.
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === "next/cache") return { url: "data:text/javascript,export const revalidateTag=()=>{};", shortCircuit: true };
  return next(specifier, context);
}`));
