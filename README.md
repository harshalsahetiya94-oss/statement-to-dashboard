# Statement to Dashboard

**Messy bank exports in, clean categorised data and a spending picture out.** Everything runs in your browser; nothing is uploaded.

![Dashboard](docs/screenshot-dashboard.png)

## The business problem

Every bank exports a different CSV. Dates are day-first or month-first, amounts come as `1.234,56`, `1,234.56`, `(45.00)` or `45.00 DR`, the merchant is buried in `POS TESCO STORES 4321 12AUG26`, pending rows sit next to settled ones, and overlapping exports double-count. Spreadsheets choke on it and budgeting apps want your bank login.

It is the same problem any finance team has with data from many sources: before anyone can analyse anything, someone has to make the inputs agree. This tool does that step, shows every judgement call it made, and hands back one clean table.

## What it does

- **Reads** Revolut, AIB, Bank of Ireland, N26, Monzo, Wise, typical US and German exports, and files with no header row (columns are guessed from the data).
- **Normalises** dates (warns when day/month order is ambiguous), every amount notation, currencies, fees, and merchant names (`POS DUNNES STORES 6781 12AUG26` → `Dunnes Stores`).
- **Holds back** pending rows and **flags** your own money moving between accounts so it never counts as spending.
- **Merges** several files and removes rows repeated across overlapping exports, while keeping genuine repeats inside one file.
- **Categorises** with about 300 keyword rules. Correct a row, tick *remember*, and the merchant is learned (stored in your browser only).
- **Shows** money in and out by month, spend by category, top merchants, and **recurring payments** with annual cost and next expected date.
- **Exports** a clean CSV or JSON.

## How it works

Every judgement is a plain function in `src/lib/`, with a test in `tests/`:

| Question | Rule |
|---|---|
| Which column is the date? | Header aliases first (`Date`, `Completed Date`, `Buchungstag`, …). Without a header, the column where most cells parse as dates. |
| Day-first or month-first? | Count rows where the first number must be a day against rows where the second must be. No evidence: assume day-first and say so. |
| Debit or credit? | Separate debit/credit columns win; otherwise sign, brackets, `DR`/`CR`, or a type column. |
| Is it a transfer? | Description mentions top-up, savings, internal transfer or own account; refunds excluded. |
| Is it recurring? | 3+ spends at one merchant, amounts within 15% of the median, gaps clustering at weekly, monthly or yearly. |
| Is it a duplicate? | Same date, direction, amount and merchant in two different files. |

TypeScript, zero runtime dependencies in the library; React + Vite for the app; a small CLI in `bin/`.

## Honest status

- **Working app, CLI and library**, built for my own finances and rebuilt as a standalone tool. Tested against synthetic statements in nine bank formats (`tests/fixtures/`), plus overlap and recurring-payment cases.
- 19 tests (`npm test`, all passing on 10 Nov 2026).
- No users or usage numbers to report; there are none.
- If your bank's export isn't read correctly, its header row is the fixture I'd need.

## Run it

```bash
npm install
npm run dev      # the app at localhost
npm test
```

Command line:

```bash
npm run build:lib
node bin/statement-parse.mjs statement.csv another.csv            # summary
node bin/statement-parse.mjs statement.csv --csv > clean.csv        # clean CSV
node bin/statement-parse.mjs statement.csv --rules my-rules.json    # your own rules
node bin/statement-parse.mjs statement.csv --month-first            # when 03/04 means 4 March
```

As a library:

```ts
import { parseStatement, mergeStatements, categoriseAll, monthly, byCategory, recurring } from "statement-to-dashboard";

const { transactions } = mergeStatements([parseStatement(a, { fileName: "revolut.csv" }), parseStatement(b, { fileName: "aib.csv" })]);
const txs = categoriseAll(transactions);
console.log(monthly(txs), byCategory(txs), recurring(txs));
```

**Privacy:** no network requests after the page loads, no analytics, no backend, no account. Saved rules live in `localStorage` (`std.rules.v1`).

<!-- Live link removed: GitHub Pages is off while the repo is private (the old link now returns 404). -->

## Screenshots

![Full dashboard](docs/screenshot-full.png)

## Licence

MIT. Built by Harshal Sahetiya.
