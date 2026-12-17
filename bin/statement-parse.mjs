#!/usr/bin/env node
/**
 * statement-parse — bank CSV in, clean transactions or a saved dashboard out.
 *
 *   statement-parse statement.csv [more.csv ...] [--csv | --json] [--rules rules.json] [--month-first]
 *
 * The monthly routine (what an AI agent on your computer can run for you):
 *
 *   statement-parse --continue dashboard-2026-08.html sep-*.csv --save dashboard-2026-09.html
 *   statement-parse sample.csv sample-gbp.csv --base EUR --rate GBP=1.17 \
 *     --account sample.csv="Current account" --save dashboard.html --uncategorised
 *
 *   --continue FILE      start from a saved dashboard (everything in it is kept)
 *   --save FILE          write the dashboard, with everything needed to carry on next month
 *   --base CUR           the currency to add everything up in (default: the saved one, else EUR)
 *   --rate CUR=RATE      1 CUR = RATE base, for all months (repeat for each currency)
 *   --rate CUR@YYYY-MM=RATE   a rate for one month only
 *   --account FILE=NAME  which account a statement belongs to (default: matched, else from the file name)
 *   --uncategorised      list money out with no category, so you can decide
 *
 * Nothing is fetched or sent anywhere: rates are the ones you give.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const libPath = join(here, "..", "dist", "lib", "index.js");
if (!existsSync(libPath)) { console.error("Library not built. Run: npm run build:lib"); process.exit(1); }
const lib = await import(libPath);

const VALUED = new Set(["--rules", "--continue", "--save", "--base", "--rate", "--account"]);
const args = process.argv.slice(2);
const files = [], opt = { rate: [], account: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUED.has(a)) {
    const v = args[++i];
    if (v === undefined) fail(`${a} needs a value.`);
    if (a === "--rate" || a === "--account") opt[a.slice(2)].push(v); else opt[a.slice(2)] = v;
  } else if (a.startsWith("--")) opt[a.slice(2)] = true;
  else files.push(a);
}
function fail(msg) { console.error(msg); process.exit(1); }
const monthFirst = !!opt["month-first"];
const read = (f) => lib.parseStatement(readFileSync(f, "utf8"), { fileName: basename(f), dayFirstDefault: !monthFirst });

if (opt.continue || opt.save || opt.base || opt.rate.length || opt.account.length || opt.uncategorised) dashboard();
else plain();

function dashboard() {
  let book = lib.emptyBook("EUR");
  if (opt.continue) {
    const r = lib.readBook(readFileSync(opt.continue, "utf8"));
    if (!r.ok) fail(`${opt.continue}: ${r.error}`);
    book = r.book;
    if (r.note) console.error(r.note);
    const last = book.files.reduce((m, f) => (f.to && f.to > m ? f.to : m), "");
    console.log(`Opened ${opt.continue}: ${book.files.length} file(s), runs to ${last || "?"}.`);
  }
  if (opt.base) book = { ...book, fx: { ...book.fx, base: opt.base.toUpperCase() } };
  for (const r of opt.rate) {
    const m = /^([A-Za-z]{3})(?:@(\d{4}-\d{2}))?=([\d.]+)$/.exec(r);
    if (!m || !(parseFloat(m[3]) > 0)) fail(`--rate ${r}: write it as GBP=1.17 or GBP@2026-09=1.18`);
    book = { ...book, fx: lib.setRate(book.fx, m[1], parseFloat(m[3]), m[2]) };
  }
  if (opt.rules) book = { ...book, rules: [...JSON.parse(readFileSync(opt.rules, "utf8")).map((x) => ({ ...x, source: "user" })), ...book.rules] };
  const names = {};
  for (const a of opt.account) { const i = a.indexOf("="); if (i < 1) fail(`--account ${a}: write it as file.csv="Account name"`); names[basename(a.slice(0, i))] = a.slice(i + 1); }

  const parsed = files.map((f) => ({ name: basename(f), result: read(f) }));
  for (const p of parsed) for (const w of p.result.warnings) console.error(`[${p.name}] ${w}`);
  const { book: next, report } = lib.appendStatements(book, parsed, names);
  for (const r of report) {
    const how = names[r.file] ? "as you said" : r.matched ? (r.matched.by === "overlap" ? `matched by ${r.matched.overlap} shared rows` : "matched by bank format") : "new account";
    console.log(`${r.file} → ${r.account} (${how}): ${r.newRows} new row(s), ${r.duplicates} already there.`);
  }

  const v = lib.bookView(next);
  const base = next.fx.base;
  const money = (n) => `${base} ${n.toFixed(2)}`;
  console.log(`\nMonth by month, all accounts, in ${base}, transfers left out`);
  for (const m of lib.trend(v.converted)) console.log(`  ${lib.monthLabel(m.month).padEnd(9)} in ${money(m.in).padStart(14)}  out ${money(m.out).padStart(14)}  net ${money(m.net).padStart(14)}`);
  if (v.missingRates.length) console.log(`\nNo rate yet for ${v.missingRates.join(", ")}: ${v.pending.length} row(s) left out of the totals. Add --rate ${v.missingRates[0]}=…`);

  if (opt.uncategorised) {
    const left = lib.uncategorised(v);
    console.log(`\n${left.length} payment(s) out with no category${left.length ? ":" : "."}`);
    for (const t of left) console.log(`  ${t.date}  ${t.account.padEnd(16)} ${t.merchant.padEnd(28)} ${t.originalCurrency} ${t.originalAmount.toFixed(2)}`);
  }
  if (opt.save) {
    writeFileSync(opt.save, lib.toOfflineHtml(v.converted, { base, rates: next.fx.rates, monthly: next.fx.monthly, book: { ...next, savedAt: new Date().toISOString() } }));
    console.log(`\nSaved ${opt.save}. Open it in a browser; next month, continue from it.`);
  } else if (files.length) console.log("\nNothing saved. Add --save dashboard.html to keep this.");
}

function plain() {
  if (!files.length) fail("Usage: statement-parse <file.csv> [...] [--csv|--json] [--rules rules.json] [--month-first]\n       statement-parse --continue dashboard.html new.csv --save dashboard-next.html   (see the top of this file)");
  let rules = lib.DEFAULT_RULES;
  if (opt.rules) rules = lib.mergeRules(JSON.parse(readFileSync(opt.rules, "utf8")), lib.DEFAULT_RULES);
  const results = files.map(read);
  for (const r of results) for (const w of r.warnings) console.error(`[${r.transactions[0]?.source || "?"}] ${w}`);
  const merged = lib.mergeStatements(results);
  const txs = lib.categoriseAll(merged.transactions, rules, false);

  if (opt.csv) { process.stdout.write(lib.toCleanCsv(txs)); return; }
  if (opt.json) { process.stdout.write(lib.toJson(txs) + "\n"); return; }

  const s = lib.summary(txs);
  const cur = s.currency || "";
  const money = (n) => `${cur ? cur + " " : ""}${n.toFixed(2)}`;
  console.log(`\n${txs.length} transactions  ${s.from} → ${s.to}  (${merged.duplicatesRemoved} duplicates removed across files)`);
  console.log(`Money out ${money(s.totalOut)}   Money in ${money(s.totalIn)}   Net ${money(s.net)}   Transfers ${s.transfers}   Uncategorised ${s.uncategorised}\n`);
  console.log("By month");
  for (const m of lib.monthly(txs)) console.log(`  ${m.month}  out ${money(m.out).padStart(14)}  in ${money(m.in).padStart(14)}  net ${money(m.net).padStart(14)}`);
  console.log("\nBy category");
  for (const c of lib.byCategory(txs)) console.log(`  ${c.category.padEnd(18)} ${money(c.total).padStart(14)}  ${String(c.share).padStart(5)}%  (${c.count})`);
  const rec = lib.recurring(txs);
  if (rec.length) { console.log("\nRecurring"); for (const r of rec) console.log(`  ${r.merchant.padEnd(18)} ${money(r.amount).padStart(12)}  ${r.cadence.padEnd(8)} ×${r.count}  next ~${r.nextExpected}  ≈${money(r.annualised)}/yr`); }
  console.log("");
}
