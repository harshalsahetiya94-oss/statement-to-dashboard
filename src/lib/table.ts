/**
 * table.ts — the transactions table: add a row by hand, remove rows, filter.
 *
 * Pure functions, so the app and the tests share one set of rules.
 * Removing never deletes the source data: removed ids are kept in a set and
 * can be restored.
 */
import type { Direction, Transaction } from "./parse";
import { parseAmount, parseDate, cleanMerchant } from "./parse.js";

export const MANUAL_SOURCE = "added by hand";

export interface ManualInput {
  date: string;
  merchant: string;
  amount: string | number;
  direction: Direction;
  category?: string;
  currency?: string | null;
}

export type ManualResult = { ok: true; transaction: Transaction } | { ok: false; error: string };

/** Build a transaction from the add-row form. Returns an error message instead of throwing. */
export function makeManualTransaction(input: ManualInput, seq = 0): ManualResult {
  const date = parseDate(String(input.date ?? "").trim(), true);
  if (!date) return { ok: false, error: "Enter a date, for example 2026-05-14." };
  const name = String(input.merchant ?? "").trim();
  if (!name) return { ok: false, error: "Enter who the money went to or came from." };
  const amt = typeof input.amount === "number" ? { value: Math.abs(input.amount), negative: input.amount < 0 } : parseAmount(String(input.amount ?? ""));
  if (!amt || !(amt.value > 0)) return { ok: false, error: "Enter an amount above zero." };
  const direction: Direction = input.direction === "in" ? "in" : "out";
  const amount = Math.round(amt.value * 100) / 100;
  const merchant = cleanMerchant(name) || name;
  return {
    ok: true,
    transaction: {
      id: `manual-${seq}-${date}-${direction}-${amount}-${merchant.toLowerCase()}`,
      date, merchant, description: name, amount, direction,
      currency: input.currency ?? null, fee: 0, isTransfer: false, time: null,
      category: input.category ?? "", source: MANUAL_SOURCE, rawDate: String(input.date),
    },
  };
}

/** Rows read from files, plus rows added by hand, minus rows removed. Newest first. */
export function applyEdits(read: Transaction[], added: Transaction[], removed: ReadonlySet<string>): Transaction[] {
  return [...read, ...added]
    .filter((t) => !removed.has(t.id))
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
}

export interface TableFilter {
  /** Free text: matched against merchant, description and category. */
  query?: string;
  /** A category name, "Uncategorised" for spends without one, or "" for all. */
  category?: string;
  direction?: Direction | "";
  /** Inclusive bounds on the positive amount. */
  min?: number | null;
  max?: number | null;
  /** Account name (rows converted by money.ts carry one), or "" for all. */
  account?: string;
  /** "YYYY-MM", or "" for all months. */
  month?: string;
}

export function filterTransactions<T extends Transaction & { account?: string }>(txs: T[], f: TableFilter): T[] {
  const q = (f.query || "").trim().toLowerCase();
  return txs.filter((t) => {
    if (f.account && t.account !== f.account) return false;
    if (f.month && !t.date.startsWith(f.month)) return false;
    if (f.direction && t.direction !== f.direction) return false;
    if (f.category === "Uncategorised") { if (t.category) return false; }
    else if (f.category && t.category !== f.category) return false;
    if (f.min != null && t.amount < f.min) return false;
    if (f.max != null && t.amount > f.max) return false;
    if (q && !`${t.merchant} ${t.description} ${t.category}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Total out, total in and count of a set of rows, for the line under the table. */
export function totals(txs: Transaction[]): { out: number; in: number; count: number } {
  let out = 0, inn = 0;
  for (const t of txs) if (t.direction === "out") out += t.amount; else inn += t.amount;
  return { out: Math.round(out * 100) / 100, in: Math.round(inn * 100) / 100, count: txs.length };
}
