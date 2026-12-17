/**
 * money.ts — several banks, several currencies, many months.
 *
 * Each file is an account. Every amount is converted to one base currency
 * with rates the person types in (1 unit of a currency = rate × base). No rate
 * is ever fetched: the tool makes no network requests.
 *
 * Rows in a currency with no rate yet are not guessed at 1:1. They come back
 * in `pending`, so the app can say which rate is missing and leave them out of
 * the totals until it is set.
 */
import type { Transaction } from "./parse";

export interface Account {
  /** The file name the rows came from (Transaction.source). */
  source: string;
  /** Display name, e.g. "Revolut" or "Joint account". */
  name: string;
  /** Currency for rows whose file carries none. */
  currency: string | null;
}

export interface FxSetup {
  base: string;
  /** 1 unit of the key currency = rates[key] units of base. Used for every month without its own rate. */
  rates: Record<string, number>;
  /** Optional rate for one month: monthly[currency]["2026-09"]. Wins over `rates` for that month only. */
  monthly?: Record<string, Record<string, number>>;
}

export interface Converted extends Transaction {
  account: string;
  originalAmount: number;
  originalCurrency: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "revolut-aug.csv" → "Revolut aug". */
export function accountNameFromFile(file: string): string {
  const base = file.replace(/^.*[\\/]/, "").replace(/\.(csv|txt)$/i, "").replace(/[_-]+/g, " ").trim();
  return base ? base[0].toUpperCase() + base.slice(1) : file;
}

export function rowCurrency(t: Transaction, accounts: Account[], base: string): string {
  return (t.currency || accounts.find((a) => a.source === t.source)?.currency || base).toUpperCase();
}

const okRate = (r: unknown): r is number => typeof r === "number" && r > 0 && Number.isFinite(r);

/**
 * Rate from a currency to base. 1 for the base itself. With a month ("YYYY-MM"),
 * that month's own rate if one is set, else the rate for all months. null when neither is set.
 */
export function rateFor(currency: string, fx: FxSetup, month?: string): number | null {
  const cur = currency.toUpperCase();
  if (cur === fx.base.toUpperCase()) return 1;
  const m = month ? fx.monthly?.[cur]?.[month] : undefined;
  if (okRate(m)) return m;
  const r = fx.rates[cur];
  return okRate(r) ? r : null;
}

/** Set (or clear, with a bad value) one rate: for all months, or for one month. Returns a new FxSetup. */
export function setRate(fx: FxSetup, currency: string, value: number, month?: string): FxSetup {
  const cur = currency.toUpperCase();
  if (!month) {
    const rates = { ...fx.rates };
    if (okRate(value)) rates[cur] = value; else delete rates[cur];
    return { ...fx, rates };
  }
  const forCur = { ...(fx.monthly?.[cur] || {}) };
  if (okRate(value)) forCur[month] = value; else delete forCur[month];
  const monthly = { ...(fx.monthly || {}), [cur]: forCur };
  if (!Object.keys(forCur).length) delete monthly[cur];
  return { ...fx, monthly };
}

/** Every currency that appears, base first. */
export function currenciesIn(txs: Transaction[], accounts: Account[], base: string): string[] {
  const set = new Set<string>();
  for (const t of txs) set.add(rowCurrency(t, accounts, base));
  for (const a of accounts) if (a.currency) set.add(a.currency.toUpperCase());
  set.delete(base.toUpperCase());
  return [base.toUpperCase(), ...[...set].sort()];
}

export function convertAll(txs: Transaction[], accounts: Account[], fx: FxSetup): { converted: Converted[]; pending: Converted[]; missingRates: string[] } {
  const converted: Converted[] = [], pending: Converted[] = [];
  const missing = new Set<string>();
  for (const t of txs) {
    const cur = rowCurrency(t, accounts, fx.base);
    const account = accounts.find((a) => a.source === t.source)?.name || accountNameFromFile(t.source);
    const rate = rateFor(cur, fx, t.date.slice(0, 7));
    if (rate == null) {
      missing.add(cur);
      pending.push({ ...t, account, originalAmount: t.amount, originalCurrency: cur });
      continue;
    }
    converted.push({ ...t, account, originalAmount: t.amount, originalCurrency: cur, amount: r2(t.amount * rate), fee: r2(t.fee * rate), currency: fx.base.toUpperCase() });
  }
  return { converted, pending, missingRates: [...missing].sort() };
}

export interface TrendRow { month: string; in: number; out: number; net: number; cumulative: number; count: number }

/** Money in and out per month, transfers left out, with a running net. */
export function trend(txs: Transaction[]): TrendRow[] {
  const m = new Map<string, TrendRow>();
  for (const t of txs) {
    if (t.isTransfer) continue;
    const k = t.date.slice(0, 7);
    const row = m.get(k) || { month: k, in: 0, out: 0, net: 0, cumulative: 0, count: 0 };
    if (t.direction === "out") row.out += t.amount; else row.in += t.amount;
    row.count++;
    m.set(k, row);
  }
  let run = 0;
  return [...m.values()].sort((a, b) => (a.month < b.month ? -1 : 1)).map((x) => {
    const net = x.in - x.out; run += net;
    return { ...x, in: r2(x.in), out: r2(x.out), net: r2(net), cumulative: r2(run) };
  });
}

export interface AccountTotal { account: string; in: number; out: number; net: number; count: number; currencies: string[]; from: string | null; to: string | null }

/** Per account: everything in and out, transfers included, because moving money between banks changes what each one holds. */
export function accountTotals(txs: Converted[]): AccountTotal[] {
  const m = new Map<string, AccountTotal & { cur: Set<string> }>();
  for (const t of txs) {
    const row = m.get(t.account) || { account: t.account, in: 0, out: 0, net: 0, count: 0, currencies: [], from: null, to: null, cur: new Set<string>() };
    if (t.direction === "out") row.out += t.amount; else row.in += t.amount;
    row.count++;
    row.cur.add(t.originalCurrency);
    if (!row.from || t.date < row.from) row.from = t.date;
    if (!row.to || t.date > row.to) row.to = t.date;
    m.set(t.account, row);
  }
  return [...m.values()].map(({ cur, ...x }) => ({ ...x, in: r2(x.in), out: r2(x.out), net: r2(x.in - x.out), currencies: [...cur].sort() })).sort((a, b) => a.account.localeCompare(b.account));
}

export interface AccountMonth { month: string; byAccount: Record<string, number>; total: number }

/** Net change per account per month (transfers included), for the funds view. */
export function monthlyByAccount(txs: Converted[]): { accounts: string[]; rows: AccountMonth[] } {
  const accounts = [...new Set(txs.map((t) => t.account))].sort();
  const m = new Map<string, AccountMonth>();
  for (const t of txs) {
    const k = t.date.slice(0, 7);
    const row = m.get(k) || { month: k, byAccount: Object.fromEntries(accounts.map((a) => [a, 0])), total: 0 };
    const v = t.direction === "out" ? -t.amount : t.amount;
    row.byAccount[t.account] += v; row.total += v;
    m.set(k, row);
  }
  const rows = [...m.values()].sort((a, b) => (a.month < b.month ? -1 : 1)).map((r) => ({
    month: r.month, total: r2(r.total), byAccount: Object.fromEntries(Object.entries(r.byAccount).map(([k, v]) => [k, r2(v)])),
  }));
  return { accounts, rows };
}
