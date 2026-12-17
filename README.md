<p align="center"><img src="docs/logo.svg" alt="Statement to Dashboard" width="640"></p>

<p align="center">
  <a href="https://github.com/harshalsahetiya94-oss/statement-to-dashboard/actions"><img src="https://github.com/harshalsahetiya94-oss/statement-to-dashboard/actions/workflows/ci-and-pages.yml/badge.svg" alt="tests"></a>
  <img src="https://img.shields.io/badge/licence-MIT-0e1628" alt="MIT licence">
  <img src="https://img.shields.io/badge/runs-in%20your%20browser-0e1628" alt="runs in your browser">
</p>

A personal finance dashboard for every bank and every currency, kept up month after month.

Load the CSV exports from each of your bank accounts. Statement to Dashboard reads them, converts every currency to one base currency at rates you set, and shows money in and out month by month for all your accounts together. You can fix, add or remove rows and take the result to Excel. Save the dashboard as one file; next month, open it, drop in the new statements, and it carries on.

Nothing is uploaded. The page makes no network requests once it has loaded.

**[Open it with sample data →](https://harshalsahetiya94-oss.github.io/statement-to-dashboard/?sample)** · **[See a month being added →](https://harshalsahetiya94-oss.github.io/statement-to-dashboard/?sample=continue)**

![A saved July dashboard carried on with August's statements: the five steps, each new file matched to its account, the month-by-month trend](docs/screenshot-dashboard.png)

## How to use it

The app shows these five steps at the top and marks the one you're on.

![The start screen: continue from a saved dashboard, or start fresh](docs/screenshot-start.png)

**The first time**

1. **Get your statements.** On each bank's website or app, find the transactions or statements page and download them as **CSV** (sometimes labelled "Excel" or "spreadsheet"; PDF won't work). One file per account; a few months in each is ideal.
2. **Start fresh** and choose the files, or drop them into the box. Each file becomes an account.
3. **Check accounts and rates.** Give each account a name you'll recognise. Pick your base currency, the one you think in. If an account is in another currency, type its rate (for example `1 GBP = 1.17 EUR`). Until you do, that account's rows are listed but left out of the totals.
4. **Check and tidy.** Read the month-by-month chart and the account table. In the transactions table, fix a category (keep *remember* ticked and it learns the merchant), fix a row with ✎, add a cash payment the banks don't know about, or remove a row that doesn't belong.
5. **Save dashboard.** You get one file, `dashboard-2026-08.html` for example, with everything inside. Keep it.

**Every month after that**

1. **Continue from a saved dashboard:** open last month's file. Your accounts, rates, categories and fixes are all back.
2. **Add this month's statements.** Each file is matched to its account: by rows it shares with that account, or else by being the same bank's format. You can change the match by retyping the account name. Rows already in the dashboard are skipped, so it's fine if the export overlaps last month.
3. **Set this month's rate** with *by month*, so last month keeps the rate it had.
4. **Tick "only new"** in the table to check just the new rows.
5. **Save dashboard** again. That file is next month's starting point.

**Other exports:** Excel to keep working on the numbers, and CSV or JSON for other tools.

Nothing you load leaves your computer. The page itself keeps only your category rules, rates and settings; your transactions live in the dashboard file you save.

## Let an AI agent do the monthly update

If you use an AI coding agent on your own computer (Claude Code, for example), it can run the routine for you with the command-line version. Put this month's CSVs in a folder with last month's dashboard, open the agent there, and paste:

> Use github.com/harshalsahetiya94-oss/statement-to-dashboard and follow its AGENTS.md. Continue from dashboard-2026-08.html, add the CSV files in this folder, use 1 GBP = 1.18 EUR for September, and save dashboard-2026-09.html. Then show me the month-by-month totals and the payments you couldn't categorise, and ask me before changing anything.

[AGENTS.md](AGENTS.md) tells the agent the commands and the rules: work only on your computer, ask before changing categories, never fetch rates.

One thing to know: an agent reads your transactions to do this. An agent running on your computer keeps the files there. Pasting statements into a chat website uploads them.

## Why I built it

Every bank exports its own CSV: dates day-first or month-first, amounts as `1.234,56` or `(45.00)` or `45.00 DR`, the shop name buried in `POS TESCO STORES 4321 12AUG26`. With more than one bank, or money in more than one currency, seeing a month as a whole means cleaning and matching files by hand before you can look at anything.

A finance team has the same problem with any data from many sources: before anyone can analyse it, someone has to make the inputs agree. This tool does that step, shows each judgement it made, and gives back one clean table.

## What it does

**Reads your banks.** Revolut, AIB, Bank of Ireland, N26, Monzo, Wise, typical US and German exports, and files with no header row (it works out the columns from the data). Day-first or month-first dates are worked out from the file, with a warning when it can't tell. Pending rows are held back.

**Brings accounts and currencies together.** Each file belongs to an account; files with the same account name add up as one. Pick a base currency and type a rate for each other currency: one for all months, and, if you like, a different one for a given month, so a new rate never rewrites last month. No rate is fetched and none is guessed: rows without a rate are listed but left out of the totals, and the page says which rate is missing.

**Carries on month after month.** The saved dashboard holds every row as the bank gave it, plus everything you changed. Open it, add the new statements, and the months join up. Duplicates from overlapping exports are skipped, new rows are tagged, and dashboards saved by 0.3.0 open too.

**Shows the months.**
- Money in, money out and a running net for every month, all accounts together.
- Net change for each account, each month. Transfers between your own accounts count here, because they move money from one bank to another. They are left out of the in and out totals, so they never show up as spending or income.
- Spend by category, top merchants, and recurring payments with a yearly cost and the next expected date.

**Gives you the table.** Edit any row (date, who, amount, in or out, account); the bank's version stays underneath, so *undo edit* puts it back. Add a row by hand (cash, or anything missing from an export), remove a row (you can restore it), and filter by text, account, category, or money in vs out. The line under the filters totals what you can see. Change a category and tick *remember*, and it learns that merchant. Your rules stay in this browser.

**Exports to Excel.** The `.xlsx` file has four sheets:

| Sheet | What is in it |
|---|---|
| Transactions | Real dates and numbers, the account, the amount in your base currency next to the original amount and currency, filters on every column, header row frozen |
| By month | In, out, net and running net |
| By category | Spend per category as `SUMIFS` formulas over the Transactions sheet, so re-categorising in Excel moves the totals |
| By account | In, out and net change per account, with the dates covered |

CSV and JSON exports are there too.

![The transactions table: this month's rows tagged new, with edit, remove and filters](docs/screenshot-table.png)

**Saves an offline dashboard.** One `.html` file, about 50 KB for a few hundred rows, with everything inside: the summary, the month-by-month chart, each account by month, spend by category, recurring payments, and the full transactions table with search, filters and a CSV download of the rows you filtered. It loads nothing from the internet, needs no install, and prints cleanly. The rates you used are written on it, so whoever opens it can check the conversion.

![The offline dashboard file opened in a browser](docs/screenshot-offline.png)

## How it decides

Every decision is a plain function in `src/lib/`, with tests in `tests/`.

| Question | Rule |
|---|---|
| Which column is the date? | Known header names first (`Date`, `Completed Date`, `Buchungstag` and others). With no header, the column where most cells read as dates. |
| Day-first or month-first? | Count rows where the first number must be a day against rows where the second must be. No evidence either way: assume day-first and say so. |
| Money in or out? | Separate debit and credit columns win; otherwise the sign, brackets, `DR`/`CR`, or a type column. |
| Is it a transfer? | The description mentions a top-up, savings, an internal transfer or your own account; refunds excluded. |
| Is it recurring? | Three or more payments to one merchant, within 15% of the usual amount, at a steady weekly, monthly or yearly gap. |
| Is it a duplicate? | Same date, direction, amount and merchant in two different files. Two identical coffees in one file are both kept. |
| What currency is a row in? | The file's currency column; if there isn't one, the currency you set for that account. |
| Which category? | Keyword rules matched at the start of a word, so `bp` (the petrol station) never matches inside `GBP`. Your own rules win; then the longer keyword. Money moved between your own accounts is filed as Transfers. |

The library is TypeScript with no runtime dependencies. The Excel file is written by hand (an `.xlsx` is a zip of small XML files), so there is no spreadsheet package to trust. The app is React and Vite. There is a small command-line tool in `bin/`.

## Try it

```bash
npm install
npm run dev
```

Open the address it prints and press **Try it with sample data**, or add `?sample` to the address. The sample is two made-up accounts, one in EUR and one in GBP, over four months. It contains no real person's data.

## Use it from code or the command line

```bash
npm run build:lib
node bin/statement-parse.mjs statement.csv another.csv            # summary
node bin/statement-parse.mjs statement.csv --csv > clean.csv        # clean CSV
node bin/statement-parse.mjs statement.csv --rules my-rules.json    # your own category rules
node bin/statement-parse.mjs statement.csv --month-first            # when 03/04 means 4 March

# the monthly routine
node bin/statement-parse.mjs current.csv uk.csv --base EUR --rate GBP=1.17 \
  --account current.csv="Current account" --account uk.csv="UK account" --save dashboard-2026-08.html
node bin/statement-parse.mjs --continue dashboard-2026-08.html sep/*.csv \
  --rate GBP@2026-09=1.18 --uncategorised --save dashboard-2026-09.html
```

```ts
import { parseStatement, mergeStatements, categoriseAll, convertAll, trend, toXlsx } from "statement-to-dashboard";

const files = [parseStatement(eurCsv, { fileName: "current.csv" }), parseStatement(gbpCsv, { fileName: "uk.csv" })];
const txs = categoriseAll(mergeStatements(files).transactions);
const accounts = [
  { source: "current.csv", name: "Current account", currency: "EUR" },
  { source: "uk.csv", name: "UK account", currency: "GBP" },
];
const { converted, missingRates } = convertAll(txs, accounts, { base: "EUR", rates: { GBP: 1.17 } });
console.log(trend(converted));                    // money in and out per month
const xlsx = toXlsx(converted, { base: "EUR" });  // Uint8Array, write it to a .xlsx file
```

## Status

- It works: app, library and command line. I built it for my own accounts, use it myself, and then rebuilt it as a standalone tool.
- 59 tests: nine bank formats, overlapping files, recurring payments, category matching, the table, row edits, currency conversion and rates by month, the Excel file (unzipped and checked), the offline dashboard (checked to load nothing from the internet), and saving then continuing (same totals, no double counting). All passing on 17 Dec 2026. Run them with `npm test`.
- No users or usage numbers to report; there are none.
- Rates are per currency and, if you set them, per month; not per day. That is fine for a monthly picture; it is not accounting-grade revaluation.
- It shows how much each account went up or down, not its balance. Balances are next.
- If your bank's export isn't read correctly, see [CONTRIBUTING.md](CONTRIBUTING.md). A header row and two made-up lines are all I need.

## Privacy

Your files are read by the page in your browser and go nowhere else. There is no server, no account, no analytics, and no exchange-rate lookup. The browser keeps three small things in `localStorage`: your category rules (`std.rules.v1`), your base currency and rates (`std.fx.v1`), and whether you hid the step guide (`std.guide.hidden.v1`). Your transactions are never stored by the page; to keep them, save the dashboard. That file holds your transactions, so keep it where you keep your statements. **Clear** empties the page.

## Licence

MIT. Built by Harshal Sahetiya, with the code written by Claude Code under my direction. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
