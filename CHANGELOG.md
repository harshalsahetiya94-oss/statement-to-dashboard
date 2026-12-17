# Changelog

## 0.3.0 — 17 Dec 2026

**How to use it**
- A four-step guide at the top of the app (load, name and set rates, check and tidy, export) that marks the step you're on. It can be hidden; the choice is remembered.
- A step-by-step "How to use it" section in the README, including how to get a CSV from your bank.

**Clearer labels**
- Every chart, card and table says what it counts and in which currency.
- Months read "May 2026", not "2026-05". The chart's axes are labelled.
- Cards carry a one-line note ("all accounts, transfers left out", "money in minus money out").
- Column names say what they hold: "Rate to EUR", "Rows read", "Dates covered", "Original amount", "Next expected".

**Offline dashboard**
- "Export offline dashboard" saves one `.html` file with the dashboard and the data inside. It opens without internet and has the summary, the monthly chart, each account by month, spend by category, recurring payments, and the full transactions table with search, filters and a CSV download. The rates used are printed on it.

**Fixes**
- Category rules match at the start of a word. Before, `bp` (petrol) matched inside `GBP`, so a transfer in pounds was filed under Fuel.
- Money moved between your own accounts is filed as Transfers, unless you set your own rule.
- "Transport for London" is recognised as Transport.

Tests: 34 → 44.

## 0.2.0 — 17 Dec 2026

**Several accounts, several currencies, many months**
- Each file is an account; you can rename it and set its currency when the file has none.
- Choose a base currency and type a rate for each other currency. Rates are never fetched. Rows with no rate are listed but left out of the totals, and the page names the missing rate.
- New month-by-month chart: money in, money out and a running net for all accounts together.
- New table: net change for each account, each month, transfers between your own accounts included.

**Transactions table**
- Add a row by hand (date, merchant, amount, in or out, account, currency, category).
- Remove rows, and restore them all.
- Filter by text, account, category (including uncategorised), and money in or out. The totals under the filters follow what is visible.
- Each row shows the account and, for other currencies, the original amount.

**Excel export**
- `.xlsx` with four sheets: Transactions, By month, By category (live `SUMIFS` formulas) and By account. Real dates and numbers, filters on, header frozen. Written without a spreadsheet library.

**Look**
- Black and navy with an amber accent; a logo and favicon.
- Link previews: an `og:image` card for LinkedIn and other sites, in `public/social-preview.png`.
- `?sample` in the address opens the app with the sample data loaded. `?still` turns off chart animation, for screenshots.
- Sample data is now two made-up accounts, EUR and GBP, with transfers between them.

Tests: 19 → 34.

## 0.1.0 — 10 Nov 2026

First public version: reads bank CSV exports in nine formats, merges files and removes duplicates, categorises with keyword rules you can teach, finds recurring payments, and exports clean CSV and JSON. Library, browser app and command line.
