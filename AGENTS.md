# For AI agents: the monthly update

You are helping someone keep their personal finance dashboard up to date. Their files are bank statements: treat them as private.

## Rules

1. **Stay on their computer.** Read and write files only in the folder they gave you. Don't upload a statement or a dashboard anywhere, and don't paste their rows into a web service.
2. **Never fetch exchange rates.** Use only the rates the person gives you. If a currency has no rate, say so and ask.
3. **Ask before changing their data.** Categories, edits and removals are their decisions. List what you would change and wait for a yes.
4. **Don't overwrite last month's dashboard.** Save under a new name, `dashboard-YYYY-MM.html` for the latest month.
5. **Report plainly:** which account each file went to and why, how many rows were new and how many were already there, the month-by-month totals, and anything you couldn't sort.

## Setup (once)

```bash
git clone https://github.com/harshalsahetiya94-oss/statement-to-dashboard.git
cd statement-to-dashboard
npm ci
npm run build:lib
```

## The routine

From the repository folder, with the person's folder as `$DIR`:

```bash
node bin/statement-parse.mjs --continue "$DIR/dashboard-2026-08.html" "$DIR"/*.csv \
  --rate GBP@2026-09=1.18 --uncategorised --save "$DIR/dashboard-2026-09.html"
```

- `--continue` opens last month's dashboard. Everything in it is kept: accounts, rates, categories, edits, rows added or removed by hand.
- Each CSV is matched to an account by the rows it shares with it, or else by being the same bank's format. The output says which. If a match is wrong, run again with `--account file.csv="Account name"`.
- `--rate CUR=RATE` sets a rate for all months; `--rate CUR@YYYY-MM=RATE` for one month. Prefer the one-month form for a new month, so past months keep their rates.
- `--uncategorised` lists payments out with no category. Show them to the person.
- `--save` writes the new dashboard. It opens in any browser without internet.

The first time, with no dashboard yet:

```bash
node bin/statement-parse.mjs "$DIR/current.csv" "$DIR/uk.csv" --base EUR --rate GBP=1.17 \
  --account current.csv="Current account" --account uk.csv="UK account" --save "$DIR/dashboard-2026-08.html"
```

## After you report

The person can open the saved dashboard in a browser, or open it in the app (https://harshalsahetiya94-oss.github.io/statement-to-dashboard/) to fix categories and rows by hand, then save again. The app runs in their browser and uploads nothing.
