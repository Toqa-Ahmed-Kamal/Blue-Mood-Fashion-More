// Platform passwords: bcrypt (bcryptjs, pure JS — no native build on Vercel). Cost 12.
import bcrypt from "bcryptjs";

export const BCRYPT_COST = 12;

export const hashPlatformPassword = (password: string) => bcrypt.hash(password, BCRYPT_COST);

export async function verifyPlatformPassword(password: string, hash: string | null): Promise<boolean> {
  if (!hash || !hash.startsWith("$2") || password.length === 0 || password.length > 128) return false;
  return bcrypt.compare(password, hash);
}

let dummy: string | null = null;
/** A real bcrypt hash of a random value, compared against when an e-mail is unknown (same timing as a wrong password). */
export function dummyPasswordHash() {
  dummy ??= bcrypt.hashSync(Math.random().toString(36), BCRYPT_COST);
  return dummy;
}
