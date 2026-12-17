import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseStatement, mergeStatements, categoriseAll,
  makeManualTransaction, applyEdits, filterTransactions, totals, MANUAL_SOURCE,
  convertAll, currenciesIn, rateFor, trend, accountTotals, monthlyByAccount, accountNameFromFile,
  toXlsx, crc32, utf8, colName, excelDate, XLSX_HEADER,
  type Transaction, type Account,
} from "../src/lib";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const pub = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");

/** Read a stored (uncompressed) zip back into name → text, checking each CRC. */
function unzip(bytes: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    expect(dv.getUint16(p + 8, true)).toBe(0); // stored
    const crc = dv.getUint32(p + 14, true), size = dv.getUint32(p + 18, true), nlen = dv.getUint16(p + 26, true), xlen = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nlen));
    const data = bytes.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size);
    expect(crc32(data)).toBe(crc);
    out[name] = new TextDecoder().decode(data);
    p += 30 + nlen + xlen + size;
  }
  expect(dv.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
  return out;
}

function sampleTwoBanks() {
  const eur = parseStatement(pub("sample.csv"), { fileName: "sample.csv" });
  const gbp = parseStatement(pub("sample-gbp.csv"), { fileName: "sample-gbp.csv" });
  const txs = categoriseAll(mergeStatements([eur, gbp]).transactions);
  const accounts: Account[] = [
    { source: "sample.csv", name: "Current account", currency: "EUR" },
    { source: "sample-gbp.csv", name: "UK account", currency: "GBP" },
  ];
  return { txs, accounts, eur, gbp };
}

describe("transactions table: add, remove, filter", () => {
  it("adds a row by hand and rejects a bad one in plain words", () => {
    const ok = makeManualTransaction({ date: "2026-05-14", merchant: "Farmers market", amount: "23,50", direction: "out", category: "Groceries", currency: "EUR" });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.transaction).toMatchObject({ date: "2026-05-14", merchant: "Farmers market", amount: 23.5, direction: "out", category: "Groceries", source: MANUAL_SOURCE, currency: "EUR" });
    expect(makeManualTransaction({ date: "14/05/2026", merchant: "x", amount: "10", direction: "in" }).ok).toBe(true);
    expect(makeManualTransaction({ date: "not a date", merchant: "x", amount: "1", direction: "out" })).toEqual({ ok: false, error: expect.stringMatching(/date/) });
    expect(makeManualTransaction({ date: "2026-05-14", merchant: " ", amount: "1", direction: "out" })).toEqual({ ok: false, error: expect.stringMatching(/who/) });
    expect(makeManualTransaction({ date: "2026-05-14", merchant: "x", amount: "0", direction: "out" })).toEqual({ ok: false, error: expect.stringMatching(/amount/) });
  });

  it("gives two identical hand-added rows different ids", () => {
    const a = makeManualTransaction({ date: "2026-05-14", merchant: "Coffee", amount: 3, direction: "out" }, 0);
    const b = makeManualTransaction({ date: "2026-05-14", merchant: "Coffee", amount: 3, direction: "out" }, 1);
    expect(a.ok && b.ok && a.transaction.id !== b.transaction.id).toBe(true);
  });

  it("merges added rows, drops removed ones, newest first, and restores by clearing the set", () => {
    const read = parseStatement(fx("revolut.csv"), { fileName: "revolut.csv" }).transactions;
    const add = makeManualTransaction({ date: "2026-09-01", merchant: "Cash", amount: 20, direction: "out" });
    if (!add.ok) throw new Error(add.error);
    const gone = new Set([read[0].id]);
    const rows = applyEdits(read, [add.transaction], gone);
    expect(rows).toHaveLength(read.length);
    expect(rows[0].merchant).toBe("Cash");
    expect(rows.some((t) => t.id === read[0].id)).toBe(false);
    expect(applyEdits(read, [], new Set())).toHaveLength(read.length);
  });

  it("filters by text, category, uncategorised, direction, account, month and amount", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.17 } });
    expect(filterTransactions(converted, { query: "netflix" }).every((t) => /netflix/i.test(t.merchant))).toBe(true);
    expect(filterTransactions(converted, { category: "Groceries" }).every((t) => t.category === "Groceries")).toBe(true);
    expect(filterTransactions(converted, { category: "Uncategorised" }).every((t) => !t.category)).toBe(true);
    expect(filterTransactions(converted, { direction: "in" }).every((t) => t.direction === "in")).toBe(true);
    const uk = filterTransactions(converted, { account: "UK account" });
    expect(uk.length).toBeGreaterThan(0);
    expect(uk.every((t) => t.originalCurrency === "GBP")).toBe(true);
    expect(filterTransactions(converted, { month: "2026-06" }).every((t) => t.date.startsWith("2026-06"))).toBe(true);
    expect(filterTransactions(converted, { min: 100, max: 200 }).every((t) => t.amount >= 100 && t.amount <= 200)).toBe(true);
    expect(filterTransactions(converted, {})).toHaveLength(converted.length);
  });

  it("totals what is on screen", () => {
    const rows = [
      { amount: 10, direction: "out" }, { amount: 2.5, direction: "out" }, { amount: 100, direction: "in" },
    ] as Transaction[];
    expect(totals(rows)).toEqual({ out: 12.5, in: 100, count: 3 });
  });
});

describe("several banks and currencies", () => {
  it("names accounts from files and lists currencies base-first", () => {
    expect(accountNameFromFile("revolut_aug-2026.csv")).toBe("Revolut aug 2026");
    const { txs, accounts } = sampleTwoBanks();
    expect(currenciesIn(txs, accounts, "EUR")).toEqual(["EUR", "GBP"]);
    expect(currenciesIn(txs, accounts, "GBP")).toEqual(["GBP", "EUR"]);
  });

  it("converts to the base currency and keeps the original amount", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted, pending, missingRates } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.2 } });
    expect(pending).toHaveLength(0);
    expect(missingRates).toEqual([]);
    const pay = converted.find((t) => /northwind/i.test(t.description))!;
    expect(pay).toMatchObject({ account: "UK account", originalAmount: 1850, originalCurrency: "GBP", amount: 2220, currency: "EUR", direction: "in" });
    const rent = converted.find((t) => /rent/i.test(t.description))!;
    expect(rent).toMatchObject({ originalCurrency: "EUR", amount: rent.originalAmount });
  });

  it("never guesses a missing rate: those rows wait in pending", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted, pending, missingRates } = convertAll(txs, accounts, { base: "EUR", rates: {} });
    expect(missingRates).toEqual(["GBP"]);
    expect(pending.length).toBe(txs.filter((t) => t.source === "sample-gbp.csv").length);
    expect(converted.every((t) => t.originalCurrency === "EUR")).toBe(true);
    expect(rateFor("GBP", { base: "EUR", rates: { GBP: 0 } })).toBeNull();
    expect(rateFor("eur", { base: "EUR", rates: {} })).toBe(1);
  });

  it("uses the account's currency when the file has no currency column", () => {
    const { txs } = sampleTwoBanks();
    const asUsd: Account[] = [{ source: "sample.csv", name: "US", currency: "USD" }, { source: "sample-gbp.csv", name: "UK", currency: "GBP" }];
    const { converted } = convertAll(txs, asUsd, { base: "GBP", rates: { USD: 0.8 } });
    const rent = converted.find((t) => /rent/i.test(t.description))!;
    expect(rent.originalCurrency).toBe("USD");
    expect(rent.amount).toBeCloseTo(rent.originalAmount * 0.8, 2);
  });

  it("builds a multi-month trend with a running net, transfers left out", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.17 } });
    const t = trend(converted);
    expect(t.map((r) => r.month)).toEqual(["2026-05", "2026-06", "2026-07", "2026-08"]);
    let run = 0;
    for (const r of t) {
      expect(r.net).toBeCloseTo(r.in - r.out, 2);
      run += r.net;
      expect(r.cumulative).toBeCloseTo(run, 1);
    }
    const ownMoves = converted.filter((x) => x.isTransfer);
    expect(ownMoves.length).toBeGreaterThan(0);
    expect(t.reduce((s, r) => s + r.count, 0)).toBe(converted.length - ownMoves.length);
  });

  it("shows each bank's in, out and net change per month, transfers included", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.17 } });
    const totalsByBank = accountTotals(converted);
    expect(totalsByBank.map((a) => a.account)).toEqual(["Current account", "UK account"]);
    expect(totalsByBank.find((a) => a.account === "UK account")!.currencies).toEqual(["GBP"]);
    const grid = monthlyByAccount(converted);
    expect(grid.accounts).toEqual(["Current account", "UK account"]);
    for (const a of totalsByBank) {
      const fromGrid = grid.rows.reduce((s, r) => s + r.byAccount[a.account], 0);
      expect(fromGrid).toBeCloseTo(a.net, 1);
    }
    for (const r of grid.rows) expect(r.total).toBeCloseTo(Object.values(r.byAccount).reduce((s, v) => s + v, 0), 2);
  });
});

describe("Excel export", () => {
  it("writes the zip and XML pieces correctly", () => {
    expect(crc32(utf8("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
    expect(Array.from(utf8("€é"))).toEqual([0xe2, 0x82, 0xac, 0xc3, 0xa9]);
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(["A", "Z", "AA", "ZZ"]);
    expect(excelDate("1900-03-01")).toBe(61);
    expect(excelDate("2026-05-01")).toBe(46143);
  });

  it("builds a four-sheet workbook with real dates, numbers, base and original currency", () => {
    const { txs, accounts } = sampleTwoBanks();
    const { converted } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.17 } });
    const files = unzip(toXlsx(converted, { base: "EUR" }));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet4.xml"]));
    const wb = files["xl/workbook.xml"];
    for (const name of ["Transactions", "By month", "By category", "By account"]) expect(wb).toContain(`name="${name}"`);

    const s1 = files["xl/worksheets/sheet1.xml"];
    expect(s1).toContain(`<autoFilter ref="A1:K${converted.length + 1}"/>`);
    expect(s1).toContain('state="frozen"');
    expect(s1.match(/<row /g)).toHaveLength(converted.length + 1);
    expect(s1).toContain("Amount (EUR)");
    expect(XLSX_HEADER).toHaveLength(11);
    // A GBP payment: converted amount in F, original in H and I, and a real date in A.
    expect(s1).toMatch(/<c r="A\d+" s="1"><v>\d{5}<\/v><\/c>/);
    expect(s1).toContain(">GBP<");
    expect(s1).toMatch(/<c r="H\d+" s="2"><v>1850<\/v><\/c>/);
    expect(s1).toMatch(/<c r="F\d+" s="2"><v>2164.5<\/v><\/c>/);

    expect(files["xl/worksheets/sheet3.xml"]).toContain("SUMIFS(Transactions!$F$2:$F$");
    expect(files["xl/worksheets/sheet2.xml"]).toContain(">2026-08<");
    expect(files["xl/worksheets/sheet4.xml"]).toContain(">UK account<");
  });

  it("keeps text as text: escapes XML and never turns a description into a formula", () => {
    const add = makeManualTransaction({ date: "2026-05-01", merchant: '=HYPERLINK("x") & <b>', amount: 1, direction: "out" });
    if (!add.ok) throw new Error(add.error);
    const s1 = unzip(toXlsx([add.transaction]))["xl/worksheets/sheet1.xml"];
    expect(s1).toContain("=HYPERLINK(&quot;x&quot;) &amp; &lt;b&gt;");
    expect(s1).not.toMatch(/<f>HYPERLINK/);
  });

  it("still opens with no rows", () => {
    const files = unzip(toXlsx([]));
    expect(files["xl/worksheets/sheet1.xml"].match(/<row /g)).toHaveLength(1);
  });
});
