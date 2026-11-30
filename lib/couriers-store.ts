// Server-only storage for the shipping companies table (same Upstash Redis, no TTL — kept until deleted).
//
// Keys (prefix bm:{prod|preview|dev}:v1:)
//   couriers:companies  HASH  companyId → JSON CourierCompany (name, optional phone and note, own scooter or not)
//   couriers:transfers  HASH  transferId → JSON CourierTransfer (one payment from a company, split over its orders)
//   couriers:charges    HASH  chargeId → JSON CompanyCharge (money a company kept that belongs to no single order)
// Orders keep the company's name in their own shipment box, so deleting a company here leaves the orders as they are.
import { keyPrefix, redisPipeline } from "./redis.ts";
import type { CompanyCharge, CourierCompany, CourierTransfer } from "./shipment.ts";

const COMPANIES = () => `${keyPrefix()}couriers:companies`;
const TRANSFERS = () => `${keyPrefix()}couriers:transfers`;
const CHARGES = () => `${keyPrefix()}couriers:charges`;

export async function loadCourierCompanies(): Promise<CourierCompany[]> {
  const [flat] = await redisPipeline([["HGETALL", COMPANIES()]], "read", 5000);
  const list = Array.isArray(flat) ? flat : [];
  const values: CourierCompany[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      values.push(JSON.parse(String(list[index])) as CourierCompany);
    } catch {
      // Skip a corrupt entry instead of failing the whole list.
    }
  }
  return values.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Adds or replaces a company, and reads it back before reporting success. */
export async function saveCourierCompany(company: CourierCompany) {
  const [, stored] = await redisPipeline([["HSET", COMPANIES(), company.id, JSON.stringify(company)], ["HGET", COMPANIES(), company.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as CourierCompany) : null;
}

export async function deleteCourierCompany(id: string) {
  const [removed] = await redisPipeline([["HDEL", COMPANIES(), id]], "write");
  return Number(removed) === 1;
}

function parseHash<T>(flat: unknown): T[] {
  const list = Array.isArray(flat) ? flat : [];
  const values: T[] = [];
  for (let index = 1; index < list.length; index += 2) {
    try {
      values.push(JSON.parse(String(list[index])) as T);
    } catch {
      // Skip a corrupt entry instead of failing the whole page.
    }
  }
  return values;
}

/** Transfers and company charges, newest first (one round trip). */
export async function loadCourierLedger(): Promise<{ transfers: CourierTransfer[]; charges: CompanyCharge[] }> {
  const [transfers, charges] = await redisPipeline([["HGETALL", TRANSFERS()], ["HGETALL", CHARGES()]], "read", 5000);
  const newest = <T extends { date: string; createdAt: string }>(a: T, b: T) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
  return { transfers: parseHash<CourierTransfer>(transfers).toSorted(newest), charges: parseHash<CompanyCharge>(charges).toSorted(newest) };
}

export async function loadCompanyCharges(): Promise<CompanyCharge[]> {
  const [flat] = await redisPipeline([["HGETALL", CHARGES()]], "read", 5000);
  return parseHash<CompanyCharge>(flat);
}

/**
 * Saves a transfer once: the ID comes from the transfer window (one per opening), so a double click or a retried
 * request finds the first one already there and changes nothing. `created` = false when it already existed.
 */
export async function saveCourierTransferOnce(transfer: CourierTransfer): Promise<{ transfer: CourierTransfer; created: boolean } | null> {
  const [added, stored] = await redisPipeline([["HSETNX", TRANSFERS(), transfer.id, JSON.stringify(transfer)], ["HGET", TRANSFERS(), transfer.id]], "write");
  if (typeof stored !== "string") return null;
  return { transfer: JSON.parse(stored) as CourierTransfer, created: Number(added) === 1 };
}

/** Saves a transfer and reads it back before reporting success. */
export async function saveCourierTransfer(transfer: CourierTransfer) {
  const [, stored] = await redisPipeline([["HSET", TRANSFERS(), transfer.id, JSON.stringify(transfer)], ["HGET", TRANSFERS(), transfer.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as CourierTransfer) : null;
}

export async function deleteCourierTransfer(id: string) {
  const [removed] = await redisPipeline([["HDEL", TRANSFERS(), id]], "write");
  return Number(removed) === 1;
}

export async function saveCompanyCharge(charge: CompanyCharge) {
  const [, stored] = await redisPipeline([["HSET", CHARGES(), charge.id, JSON.stringify(charge)], ["HGET", CHARGES(), charge.id]], "write");
  return typeof stored === "string" ? (JSON.parse(stored) as CompanyCharge) : null;
}

export async function deleteCompanyCharge(id: string) {
  const [removed] = await redisPipeline([["HDEL", CHARGES(), id]], "write");
  return Number(removed) === 1;
}
