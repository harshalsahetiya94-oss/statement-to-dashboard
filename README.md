<p align="center"><img src="docs/logo.svg" alt="Statement to Dashboard" width="640"></p>

<p align="center">
  <a href="https://github.com/harshalsahetiya94-oss/statement-to-dashboard/actions"><img src="https://github.com/harshalsahetiya94-oss/statement-to-dashboard/actions/workflows/ci-and-pages.yml/badge.svg" alt="tests"></a>
  <img src="https://img.shields.io/badge/licence-MIT-0e1628" alt="MIT licence">
  <img src="https://img.shields.io/badge/runs-in%20your%20browser-0e1628" alt="runs in your browser">
</p>

Load the CSV exports from each of your bank accounts. Statement to Dashboard reads them, converts every currency to one base currency at rates you set, and shows money in and out month by month for all your accounts together. You can add or remove rows, filter them, and take the result to Excel.

Nothing is uploaded. The page makes no network requests once it has loaded.

**[Open it with sample data →](https://harshalsahetiya94-oss.github.io/statement-to-dashboard/?sample)**

![Dashboard with two accounts in two currencies, a month-by-month trend and spend by category](docs/screenshot-dashboard.png)

## How to use it

About two minutes. The app shows the same four steps at the top and marks the one you're on.

1. **Get your statements.** On each bank's website or app, find the transactions or statements page and download them as **CSV** (sometimes labelled "Excel" or "spreadsheet"; PDF won't work). One file per account; a few months in each file is ideal.
2. **Load them.** Open the app and drop the files into the box, or click it to choose them. Each file becomes an account.
3. **Name accounts, set rates.** Give each account a name you'll recognise. Pick your base currency, the one you think in. If an account is in another currency, type its rate (for example `1 GBP = 1.17 EUR`). Until you do, that account's rows are listed but left out of the totals.
4. **Check and tidy.** Read the month-by-month chart and the account table. In the transactions table, fix any category that's wrong (keep *remember* ticked and it learns the merchant), add a cash payment the banks don't know about, or remove a row that doesn't belong.
5. **Export.** Choose what you need:
   - **Offline dashboard:** one `.html` file with the dashboard and your data inside. It opens in any browser without internet, so you can keep it with the month's paperwork or send it to someone you'd show your statements to.
   - **Excel:** a workbook to keep working on the numbers.
   - **CSV or JSON:** for other tools.

Nothing you load leaves your computer. Close the tab, or press **Clear**, and the page forgets the files. It remembers only your category rules, rates and settings.

## Why I built it

Every bank exports its own CSV: dates day-first or month-first, amounts as `1.234,56` or `(45.00)` or `45.00 DR`, the shop name buried in `POS TESCO STORES 4321 12AUG26`. With more than one bank, or money in more than one currency, seeing a month as a whole means cleaning and matching files by hand before you can look at anything.

A finance team has the same problem with any data from many sources: before anyone can analyse it, someone has to make the inputs agree. This tool does that step, shows each judgement it made, and gives back one clean table.

## What it does

**Reads your banks.** Revolut, AIB, Bank of Ireland, N26, Monzo, Wise, typical US and German exports, and files with no header row (it works out the columns from the data). Day-first or month-first dates are worked out from the file, with a warning when it can't tell. Pending rows are held back.

**Brings accounts and currencies together.** Each file is an account; you can rename it. Pick a base currency and type one rate for each other currency. No rate is fetched and none is guessed: rows in a currency without a rate are listed but left out of the totals, and the page says which rate is missing.

**Shows the months.**
- Money in, money out and a running net for every month, all accounts together.
- Net change for each account, each month. Transfers between your own accounts count here, because they move money from one bank to another. They are left out of the in and out totals, so they never show up as spending or income.
- Spend by category, top merchants, and recurring payments with a yearly cost and the next expected date.

**Gives you the table.** Add a row by hand (cash, or anything missing from an export), remove a row (you can restore it), and filter by text, account, category, or money in vs out. The line under the filters totals what you can see. Change a category and tick *remember*, and it learns that merchant. Your rules stay in this browser.

**Exports to Excel.** The `.xlsx` file has four sheets:

| Sheet | What is in it |
|---|---|
| Transactions | Real dates and numbers, the account, the amount in your base currency next to the original amount and currency, filters on every column, header row frozen |
| By month | In, out, net and running net |
| By category | Spend per category as `SUMIFS` formulas over the Transactions sheet, so re-categorising in Excel moves the totals |
| By account | In, out and net change per account, with the dates covered |

CSV and JSON exports are there too.

![The transactions table with add, remove and filters](docs/screenshot-table.png)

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

- It works: app, library and command line. I built it for my own accounts and then rebuilt it as a standalone tool.
- 44 tests: nine bank formats, overlapping files, recurring payments, category matching, the table, currency conversion, the Excel file (unzipped and checked) and the offline dashboard (checked to load nothing from the internet). All passing on 17 Dec 2026. Run them with `npm test`.
- No users or usage numbers to report; there are none.
- Rates are one per currency, not one per day. That is fine for a monthly picture; it is not accounting-grade revaluation.
- If your bank's export isn't read correctly, see [CONTRIBUTING.md](CONTRIBUTING.md). A header row and two made-up lines are all I need.

## Privacy

Your files are read by the page in your browser and go nowhere else. There is no server, no account, no analytics, and no exchange-rate lookup. The browser keeps three small things in `localStorage`: your category rules (`std.rules.v1`), your base currency and rates (`std.fx.v1`), and whether you hid the step guide (`std.guide.hidden.v1`). Your transactions are never stored by the page; to keep them, export the offline dashboard or Excel. **Clear** empties the page.

## Licence

MIT. Built by Harshal Sahetiya, with the code written by Claude Code under my direction. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
