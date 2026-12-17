import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseStatement, emptyBook, appendStatements, bookView, readBook, toOfflineHtml, applyRowEdits, makeRowEdit,
  rateFor, setRate, convertAll, uniqueSource, uncategorised, makeManualTransaction, trend, type Book,
} from "../src/lib";

const pub = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");

/** The EUR sample cut by date: rows from `from` to `to` (YYYY-MM-DD), keeping the header. */
function eurSlice(from: string, to: string): string {
  const [head, ...lines] = pub("sample.csv").split(/\r?\n/).filter(Boolean);
  const iso = (l: string) => { const [d, m, y] = l.split(",")[0].split("/"); return `${y}-${m}-${d}`; };
  return [head, ...lines.filter((l) => iso(l) >= from && iso(l) <= to)].join("\n");
}
const file = (name: string, text: string) => ({ name, result: parseStatement(text, { fileName: name }) });
const save = (b: Book) => toOfflineHtml(bookView(b).converted, { base: b.fx.base, rates: b.fx.rates, monthly: b.fx.monthly, book: b });

function startBook(): Book {
  const b = { ...emptyBook("EUR"), fx: { base: "EUR", rates: { GBP: 1.17 } } };
  return appendStatements(b, [file("current-may-jul.csv", eurSlice("2026-05-01", "2026-07-31"))], { "current-may-jul.csv": "Current account" }).book;
}

describe("carry on month after month", () => {
  it("save, open, and the totals are the same", () => {
    const b = startBook();
    const back = readBook(save(b));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(trend(bookView(back.book).converted)).toEqual(trend(bookView(b).converted));
    expect(back.book.files[0].name).toBe("Current account");
  });

  it("adds next month to the right account and skips rows already there", () => {
    const opened = readBook(save(startBook()));
    if (!opened.ok) throw new Error(opened.error);
    // August's export starts a week early, so 25-31 July overlap.
    const aug = file("current-aug.csv", eurSlice("2026-07-25", "2026-08-31"));
    const { book, report } = appendStatements(opened.book, [aug]);
    expect(report[0].account).toBe("Current account");
    expect(report[0].matched?.by).toBe("overlap");
    expect(report[0].duplicates).toBeGreaterThan(0);
    // The result equals loading May-August in one go.
    const once = appendStatements({ ...emptyBook("EUR") }, [file("all.csv", eurSlice("2026-05-01", "2026-08-31"))], { "all.csv": "Current account" }).book;
    expect(bookView(book).converted.length).toBe(bookView(once).converted.length);
    expect(trend(bookView(book).converted).map((m) => m.month)).toEqual(["2026-05", "2026-06", "2026-07", "2026-08"]);
  });

  it("knows next month's file from the same bank even with no overlap", () => {
    const { book, report } = appendStatements(startBook(), [file("statement.csv", eurSlice("2026-08-01", "2026-08-31"))]);
    expect(report[0].matched?.by).toBe("format");
    expect(report[0].account).toBe("Current account");
    expect(book.files).toHaveLength(2);
  });

  it("a file from a new bank becomes a new account", () => {
    const { report } = appendStatements(startBook(), [file("sample-gbp.csv", pub("sample-gbp.csv"))]);
    expect(report[0].matched).toBeNull();
    expect(report[0].account).toBe("Sample gbp");
  });

  it("the same file name next month is kept apart, not swallowed", () => {
    expect(uniqueSource("statement.csv", ["statement.csv"])).toBe("statement (2).csv");
    const b = appendStatements(emptyBook(), [file("statement.csv", eurSlice("2026-05-01", "2026-05-31"))]).book;
    const { book, report } = appendStatements(b, [file("statement.csv", eurSlice("2026-05-25", "2026-06-30"))]);
    expect(report[0].source).toBe("statement (2).csv");
    expect(report[0].duplicates).toBeGreaterThan(0);
    expect(new Set(book.files.map((f) => f.name)).size).toBe(1);
  });

  it("keeps your changes: categories, edits, removed rows, rows added by hand", () => {
    const b = startBook();
    const v = bookView(b);
    const target = v.converted.find((t) => /tesco/i.test(t.merchant))!;
    const gone = v.converted.find((t) => /deliveroo/i.test(t.merchant))!;
    const cash = makeManualTransaction({ date: "2026-06-10", merchant: "Farmers market", amount: 20, direction: "out" }, 0);
    if (!cash.ok) throw new Error(cash.error);
    const changed: Book = { ...b, overrides: { [target.id]: "Shopping" }, edits: { [target.id]: { amount: 99.99 } }, removed: [gone.id], rows: [...b.rows, cash.transaction] };
    const opened = readBook(save(changed));
    if (!opened.ok) throw new Error(opened.error);
    const after = bookView(opened.book).converted;
    const t = after.find((x) => x.id === target.id)!;
    expect(t.category).toBe("Shopping");
    expect(t.amount).toBe(99.99);
    expect(after.some((x) => x.id === gone.id)).toBe(false);
    expect(after.some((x) => x.merchant === "Farmers market")).toBe(true);
  });

  it("opens a dashboard saved by 0.3.0", () => {
    const b = startBook();
    const old = toOfflineHtml(bookView(b).converted, { base: "EUR", rates: { GBP: 1.17 } });
    const opened = readBook(old);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.note).toMatch(/older version/);
    expect(bookView(opened.book).converted.length).toBe(bookView(b).converted.length);
  });

  it("refuses a page that isn't a saved dashboard, in plain words", () => {
    const r = readBook("<html><body>hello</body></html>");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/No saved data/);
    const bad = readBook('<script type="application/json" id="std-book">{"app":"other","version":1}</script>');
    expect(bad.ok).toBe(false);
  });

  it("lists what it couldn't sort", () => {
    const left = uncategorised(bookView(startBook()));
    expect(left.every((t) => !t.category && t.direction === "out")).toBe(true);
  });
});

describe("rates by month", () => {
  it("a month's own rate wins; other months use the rate for all months", () => {
    let fx = { base: "EUR", rates: {} as Record<string, number> };
    fx = setRate(fx, "GBP", 1.17);
    fx = setRate(fx, "GBP", 1.2, "2026-08");
    expect(rateFor("GBP", fx, "2026-08")).toBe(1.2);
    expect(rateFor("GBP", fx, "2026-07")).toBe(1.17);
    expect(rateFor("GBP", fx)).toBe(1.17);
    fx = setRate(fx, "GBP", NaN, "2026-08");
    expect(rateFor("GBP", fx, "2026-08")).toBe(1.17);
    expect(fx.monthly?.GBP).toBeUndefined();
  });

  it("changing this month's rate leaves past months alone", () => {
    const gbp = parseStatement(pub("sample-gbp.csv"), { fileName: "g.csv" }).transactions;
    const accts = [{ source: "g.csv", name: "UK", currency: "GBP" }];
    const before = trend(convertAll(gbp, accts, { base: "EUR", rates: { GBP: 1.17 } }).converted);
    const after = trend(convertAll(gbp, accts, { base: "EUR", rates: { GBP: 1.17 }, monthly: { GBP: { "2026-08": 1.3 } } }).converted);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after[3].in).toBeGreaterThan(before[3].in);
  });

  it("a month with no rate at all waits, it isn't guessed", () => {
    const gbp = parseStatement(pub("sample-gbp.csv"), { fileName: "g.csv" }).transactions;
    const r = convertAll(gbp, [{ source: "g.csv", name: "UK", currency: "GBP" }], { base: "EUR", rates: {}, monthly: { GBP: { "2026-05": 1.17 } } });
    expect(r.converted.every((t) => t.date.startsWith("2026-05"))).toBe(true);
    expect(r.missingRates).toEqual(["GBP"]);
  });

  it("prints single-month rates on the saved file", () => {
    const b = startBook();
    const html = toOfflineHtml(bookView(b).converted, { base: "EUR", rates: { GBP: 1.17 }, monthly: { GBP: { "2026-08": 1.2 } } });
    expect(html).toContain("Aug 2026: 1 GBP = 1.2 EUR");
  });
});

describe("editing a row", () => {
  it("checks what you type, in plain words", () => {
    expect(makeRowEdit({ amount: "abc" })).toMatchObject({ ok: false });
    expect(makeRowEdit({ merchant: "  " })).toMatchObject({ ok: false });
    expect(makeRowEdit({ date: "31/02/2026x" })).toMatchObject({ ok: false });
    expect(makeRowEdit({ amount: "12,50", direction: "in" })).toEqual({ ok: true, edit: { amount: 12.5, direction: "in" } });
  });
  it("changes only what was edited, and a bad stored value is ignored", () => {
    const t = parseStatement(pub("sample.csv"), { fileName: "s.csv" }).transactions[0];
    const [e] = applyRowEdits([t], { [t.id]: { merchant: "Landlord", amount: -5 } });
    expect(e.merchant).toBe("Landlord");
    expect(e.amount).toBe(t.amount);
    expect(e.date).toBe(t.date);
  });
});
