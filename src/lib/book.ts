/**
 * book.ts — carry on month after month.
 *
 * The saved dashboard (.html) is also the save file. Inside it, next to the
 * figures, travels a "book": every row as the bank gave it (original currency,
 * before any change), the account names, the rates, and every change the
 * person made (categories, edited rows, rows added by hand, rows removed, their
 * category rules). Open it again, add next month's statements, and nothing is
 * lost or counted twice. Nothing is kept anywhere else.
 */
import type { Direction, ParseResult, Transaction } from "./parse";
import type { Rule } from "./categorise";
import type { FxSetup, Account, Converted } from "./money";
import { mergeStatements, parseDate, parseAmount, cleanMerchant } from "./parse.js";
import { categoriseAll, mergeRules, DEFAULT_RULES } from "./categorise.js";
import { convertAll, accountNameFromFile } from "./money.js";
import { MANUAL_SOURCE } from "./table.js";

export const BOOK_APP = "statement-to-dashboard";
export const BOOK_VERSION = 1;

/** One statement file that went into the book. Several files can share one account name. */
export interface BookFile {
  source: string;
  name: string;
  currency: string | null;
  /** Which columns the bank's export has, so next month's file from the same bank can be matched. */
  signature: string;
  from: string | null;
  to: string | null;
  rows: number;
}

/** A change to one row. Only the fields that changed are present. */
export interface RowEdit {
  date?: string;
  merchant?: string;
  amount?: number;
  direction?: Direction;
  /** Move the row to another file's account. */
  source?: string;
}

export interface Book {
  app: typeof BOOK_APP;
  version: typeof BOOK_VERSION;
  savedAt: string;
  fx: FxSetup;
  files: BookFile[];
  /** Rows as read from the statements (and added by hand), original currency, before edits. */
  rows: Transaction[];
  overrides: Record<string, string>;
  edits: Record<string, RowEdit>;
  removed: string[];
  rules: Rule[];
}

export function emptyBook(base = "EUR"): Book {
  return { app: BOOK_APP, version: BOOK_VERSION, savedAt: new Date().toISOString(), fx: { base, rates: {} }, files: [], rows: [], overrides: {}, edits: {}, removed: [], rules: [] };
}

const rowKey = (t: Transaction) => `${t.date}|${t.direction}|${t.amount}|${t.merchant.toLowerCase()}`;

/** The shape of a bank's export: its column roles and currency. Same bank, same signature. */
export function fileSignature(r: ParseResult): string {
  const cols = Object.keys(r.meta?.columns || {}).sort().join(",");
  return `${cols}|${(r.meta?.currency || "").toUpperCase()}`;
}

/** A file name not already used: "statement.csv" → "statement (2).csv". */
export function uniqueSource(name: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(name)) return name;
  const m = /^(.*?)(\.[^.]*)?$/.exec(name)!;
  for (let i = 2; ; i++) { const n = `${m[1]} (${i})${m[2] || ""}`; if (!set.has(n)) return n; }
}

export interface AccountMatch { name: string; currency: string | null; by: "overlap" | "format"; overlap: number }

/**
 * Which existing account a new statement belongs to.
 * First: the account sharing the most identical rows (exports often overlap by a few days).
 * Else: the only account whose file has the same columns and currency (same bank, next month).
 * Else null: it's a new account, and the app asks for a name.
 */
export function matchAccount(incoming: ParseResult, existing: { file: BookFile; rows: Transaction[] }[]): AccountMatch | null {
  const keys = new Set(incoming.transactions.map(rowKey));
  let best: AccountMatch | null = null;
  const byName = new Map<string, number>();
  for (const e of existing) {
    let n = 0;
    for (const t of e.rows) if (keys.has(rowKey(t))) n++;
    byName.set(e.file.name, (byName.get(e.file.name) || 0) + n);
  }
  for (const [name, n] of byName) {
    if (n > 0 && (!best || n > best.overlap)) {
      const f = existing.find((e) => e.file.name === name)!.file;
      best = { name, currency: f.currency, by: "overlap", overlap: n };
    }
  }
  if (best) return best;
  const sig = fileSignature(incoming);
  const same = [...new Set(existing.filter((e) => e.file.signature === sig).map((e) => e.file.name))];
  if (same.length === 1 && incoming.transactions.length) {
    const f = existing.find((e) => e.file.name === same[0])!.file;
    return { name: f.name, currency: f.currency, by: "format", overlap: 0 };
  }
  return null;
}

/** Apply row edits. Bad values in an edit are ignored, never half-applied. */
export function applyRowEdits<T extends Transaction>(txs: T[], edits: Record<string, RowEdit>): T[] {
  return txs.map((t) => {
    const e = edits[t.id];
    if (!e) return t;
    const n = { ...t };
    if (e.date) { const d = parseDate(e.date); if (d) n.date = d; }
    if (e.merchant && e.merchant.trim()) n.merchant = cleanMerchant(e.merchant);
    if (e.amount != null && Number.isFinite(e.amount) && e.amount > 0) n.amount = Math.round(e.amount * 100) / 100;
    if (e.direction === "in" || e.direction === "out") n.direction = e.direction;
    if (e.source) n.source = e.source;
    return n;
  });
}

/** Check one edit as typed in the app. Returns the edit or a plain-English error. */
export function makeRowEdit(input: { date?: string; merchant?: string; amount?: string | number; direction?: Direction; source?: string }): { ok: true; edit: RowEdit } | { ok: false; error: string } {
  const edit: RowEdit = {};
  if (input.date !== undefined) { const d = parseDate(input.date); if (!d) return { ok: false, error: "That date doesn't look right. Use the date picker or YYYY-MM-DD." }; edit.date = d; }
  if (input.merchant !== undefined) { if (!input.merchant.trim()) return { ok: false, error: "Say who the payment was to or from." }; edit.merchant = input.merchant.trim(); }
  if (input.amount !== undefined) {
    const a = parseAmount(input.amount);
    if (!a || !(Math.abs(a.value) > 0)) return { ok: false, error: "Type the amount as a number above zero, like 12.50." };
    edit.amount = Math.abs(a.value);
  }
  if (input.direction) edit.direction = input.direction;
  if (input.source) edit.source = input.source;
  return { ok: true, edit };
}

/** Group the book's statement rows back into one ParseResult per file, so de-duplication works as on first load. */
export function bookResults(book: Book): { source: string; result: ParseResult }[] {
  const by = new Map<string, Transaction[]>();
  for (const t of book.rows) {
    if (t.id.startsWith("manual-")) continue;
    if (!by.has(t.source)) by.set(t.source, []);
    by.get(t.source)!.push(t);
  }
  return book.files.map((f) => {
    const txs = by.get(f.source) || [];
    return {
      source: f.source,
      result: {
        transactions: txs,
        warnings: [],
        meta: {
          delimiter: ",", headerRow: null, columns: Object.fromEntries((f.signature.split("|")[0] || "").split(",").filter(Boolean).map((k) => [k, k])),
          guessedColumns: false, dayFirst: true, ambiguousDates: false, rowsTotal: txs.length, rowsParsed: txs.length, rowsSkipped: 0, rowsHeld: 0,
          currency: f.signature.split("|")[1] || null, dateRange: f.from && f.to ? { from: f.from, to: f.to } : null,
        },
      },
    };
  });
}

export interface AppendReport { file: string; source: string; account: string; matched: AccountMatch | null; rows: number; newRows: number; duplicates: number }

/**
 * Add statements to a book. Each file is matched to an account (or named after
 * itself), and rows already in the book are skipped. Returns a new book.
 * `names` lets the caller say which account a file belongs to (file name → account name).
 */
export function appendStatements(book: Book, files: { name: string; result: ParseResult }[], names: Record<string, string> = {}): { book: Book; report: AppendReport[] } {
  const next: Book = { ...book, files: [...book.files], rows: [...book.rows] };
  const report: AppendReport[] = [];
  for (const f of files) {
    const source = uniqueSource(f.name, next.files.map((x) => x.source));
    const result: ParseResult = { ...f.result, transactions: f.result.transactions.map((t) => ({ ...t, source })) };
    const existing = next.files.map((file) => ({ file, rows: next.rows.filter((t) => t.source === file.source) }));
    const matched = names[f.name] ? null : matchAccount(result, existing);
    const name = names[f.name] || matched?.name || accountNameFromFile(f.name);
    const currency = result.meta?.currency || matched?.currency || existing.find((e) => e.file.name === name)?.file.currency || null;
    const before = mergeStatements(bookResults(next).map((x) => x.result)).transactions.length;
    const after = mergeStatements([...bookResults(next).map((x) => x.result), result]).transactions.length;
    const newRows = after - before;
    next.files.push({ source, name, currency, signature: fileSignature(result), from: result.meta?.dateRange?.from ?? null, to: result.meta?.dateRange?.to ?? null, rows: result.transactions.length });
    next.rows.push(...result.transactions);
    report.push({ file: f.name, source, account: name, matched, rows: result.transactions.length, newRows, duplicates: result.transactions.length - newRows });
  }
  return { book: next, report };
}

/** Accounts as money.ts wants them: one per file, named by the book. */
export function bookAccounts(book: Book): Account[] {
  const list: Account[] = book.files.map((f) => ({ source: f.source, name: f.name, currency: f.currency }));
  if (book.rows.some((t) => t.source === MANUAL_SOURCE)) list.push({ source: MANUAL_SOURCE, name: "Cash and other", currency: book.fx.base });
  return list;
}

/** Everything the dashboard shows, worked out from a book: the same steps the app takes. */
export function bookView(book: Book): { rows: Transaction[]; converted: Converted[]; pending: Converted[]; missingRates: string[]; duplicatesRemoved: number } {
  const merged = mergeStatements(bookResults(book).map((x) => x.result));
  const added = book.rows.filter((t) => t.id.startsWith("manual-"));
  const removed = new Set(book.removed);
  const edited = applyRowEdits([...merged.transactions, ...added], book.edits);
  const rows = categoriseAll(edited, mergeRules(book.rules, DEFAULT_RULES), false)
    .map((t) => (book.overrides[t.id] !== undefined ? { ...t, category: book.overrides[t.id] } : t))
    .filter((t) => !removed.has(t.id));
  const conv = convertAll(rows, bookAccounts(book), book.fx);
  return { rows, ...conv, duplicatesRemoved: merged.duplicatesRemoved };
}

/** Rows with no category, money out only, for "show me what you couldn't sort". */
export function uncategorised(view: { converted: Converted[]; pending: Converted[] }): Converted[] {
  return [...view.converted, ...view.pending].filter((t) => !t.category && !t.isTransfer && t.direction === "out");
}

/** JSON safe to put inside a <script> tag. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * Read a saved dashboard back. Works for files saved by this version (full book)
 * and by 0.3.0 (rows only: the rates are worked out from the rows, and the
 * categories shown then are kept as your choices).
 */
export function readBook(html: string): { ok: true; book: Book; note: string | null } | { ok: false; error: string } {
  const pick = (id: string) => {
    const m = new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`).exec(html);
    if (!m) return undefined;
    try { return JSON.parse(m[1]) as unknown; } catch { return null; }
  };
  const book = pick("std-book");
  if (book === null) return { ok: false, error: "The saved data inside this file is damaged, so it can't be continued." };
  if (isObj(book)) {
    if (book.app !== BOOK_APP || typeof book.version !== "number") return { ok: false, error: "This file wasn't saved by Statement to Dashboard." };
    if (book.version > BOOK_VERSION) return { ok: false, error: "This file was saved by a newer version. Reload the app and try again." };
    if (!Array.isArray(book.rows) || !Array.isArray(book.files) || !isObj(book.fx)) return { ok: false, error: "The saved data inside this file is incomplete." };
    const b = book as unknown as Book;
    return { ok: true, note: null, book: { ...emptyBook(), ...b, fx: { base: b.fx.base || "EUR", rates: b.fx.rates || {}, monthly: b.fx.monthly }, overrides: b.overrides || {}, edits: b.edits || {}, removed: b.removed || [], rules: b.rules || [] } };
  }
  const data = pick("std-data");
  if (Array.isArray(data)) return { ok: true, book: fromOldRows(data, html), note: "Saved by an older version: rates were worked out from the rows, and categories are kept as they were. Account names are kept; check the currencies." };
  if (data === null) return { ok: false, error: "The saved data inside this file is damaged, so it can't be continued." };
  return { ok: false, error: "No saved data found. Is this a dashboard saved from Statement to Dashboard?" };
}

/** 0.3.0 files carried converted rows only. */
function fromOldRows(data: unknown[], html: string): Book {
  const base = (/every amount in <strong>([A-Z]{3})</.exec(html)?.[1]) || "EUR";
  const b = emptyBook(base);
  const ratios = new Map<string, number[]>();
  const files = new Map<string, BookFile>();
  data.forEach((x, i) => {
    if (!isObj(x)) return;
    const acct = String(x.a || "Account");
    const cur = String(x.oc || base).toUpperCase();
    const oa = Number(x.oa), amt = Number(x.amt);
    const t: Transaction = {
      id: `old-${i}-${x.d}`, date: String(x.d), merchant: String(x.m || ""), description: String(x.desc || ""),
      amount: Math.abs(oa) || Math.abs(amt), direction: x.dir === "in" ? "in" : "out", currency: cur, fee: 0,
      isTransfer: !!x.tr, time: null, category: "", source: acct, rawDate: String(x.d),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !(t.amount > 0)) return;
    b.rows.push(t);
    if (x.c) b.overrides[t.id] = String(x.c);
    if (cur !== base && oa) { if (!ratios.has(cur)) ratios.set(cur, []); ratios.get(cur)!.push(amt / oa); }
    const f = files.get(acct) || { source: acct, name: acct, currency: cur, signature: `old|${cur}`, from: t.date, to: t.date, rows: 0 };
    f.rows++; if (t.date < f.from!) f.from = t.date; if (t.date > f.to!) f.to = t.date;
    files.set(acct, f);
  });
  b.files = [...files.values()];
  for (const [cur, rs] of ratios) { rs.sort((a, z) => a - z); b.fx.rates[cur] = Math.round(rs[Math.floor(rs.length / 2)] * 10000) / 10000; }
  return b;
}
