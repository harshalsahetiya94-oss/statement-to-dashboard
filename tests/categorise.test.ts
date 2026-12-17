import { describe, it, expect } from "vitest";
import { categoriseOne, mergeRules, DEFAULT_RULES, makeManualTransaction, type Transaction } from "../src/lib";

function tx(merchant: string, over: Partial<Transaction> = {}): Transaction {
  const r = makeManualTransaction({ date: "2026-05-01", merchant, amount: 10, direction: "out" });
  if (!r.ok) throw new Error(r.error);
  return { ...r.transaction, description: merchant, ...over };
}

describe("category rules match whole words", () => {
  it("does not read a currency code as a petrol station", () => {
    expect(categoriseOne(tx("Card payment 12.00 GBP refunded")).category).not.toBe("Fuel");
    expect(categoriseOne(tx("BP Connect Ennis")).category).toBe("Fuel");
  });
  it("does not find a short keyword inside a longer word", () => {
    expect(categoriseOne(tx("Coca-Cola vending")).category).not.toBe("Transport"); // "ola"
    expect(categoriseOne(tx("Ola ride Bangalore")).category).toBe("Transport");
    expect(categoriseOne(tx("Transport for London")).category).toBe("Transport");
  });
  it("files money moved between your own accounts as Transfers, unless you set a rule", () => {
    const own = tx("Transfer from own account GBP", { direction: "in", isTransfer: true });
    expect(categoriseOne(own).category).toBe("Transfers");
    const mine = mergeRules([{ keyword: "own account", category: "Other", source: "user" }], DEFAULT_RULES);
    expect(categoriseOne(own, mine).category).toBe("Other");
  });
});
