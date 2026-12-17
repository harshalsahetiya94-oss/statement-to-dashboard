# Contributing

The most useful thing you can send is **a bank export that isn't read correctly.**

## Reporting a bank format

Open an issue with:

1. The bank and the country.
2. The header row of the export, exactly as it appears.
3. Two or three lines of **made-up** data in the same shape: same date style, same amount style, same columns.

Please don't paste real transactions, account numbers or names. The parser only needs the shape.

## Adding a format yourself

1. Put your made-up file in `tests/fixtures/` (for example `mybank.csv`).
2. Add a test in `tests/parse.test.ts` that parses it and checks the row count, one date, one amount and one merchant.
3. Run `npm test`. If it fails, the header names are in `HEAD` in `src/lib/parse.ts`; most banks only need a new name added to one of those lists.
4. Run `npm run typecheck`, then open a pull request.

## Ground rules

- The library (`src/lib/`) has no runtime dependencies and makes no network calls. Please keep it that way.
- Every rule that makes a judgement (a date order, a transfer, a duplicate) needs a test that shows it.
- Sample and fixture data is made up. No real statements, ever.
