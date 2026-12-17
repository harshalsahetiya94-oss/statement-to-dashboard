import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import {
  parseStatement, mergeStatements, categoriseAll, convertAll, makeManualTransaction,
  toOfflineHtml, monthLabel, escapeHtml, type Account,
} from "../src/lib";

const pub = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");

function sample() {
  const files = [parseStatement(pub("sample.csv"), { fileName: "sample.csv" }), parseStatement(pub("sample-gbp.csv"), { fileName: "sample-gbp.csv" })];
  const accounts: Account[] = [
    { source: "sample.csv", name: "Current account", currency: "EUR" },
    { source: "sample-gbp.csv", name: "UK account", currency: "GBP" },
  ];
  return convertAll(categoriseAll(mergeStatements(files).transactions), accounts, { base: "EUR", rates: { GBP: 1.17 } }).converted;
}
const embedded = (html: string) => JSON.parse(/<script type="application\/json" id="std-data">([\s\S]*?)<\/script>/.exec(html)![1]);

describe("labels", () => {
  it("writes months in words", () => {
    expect(monthLabel("2026-05")).toBe("May 2026");
    expect(monthLabel("2026-12", true)).toBe("Dec 26");
    expect(monthLabel("2026-13")).toBe("2026-13");
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});

describe("offline dashboard", () => {
  const rows = sample();
  const html = toOfflineHtml(rows, { base: "EUR", rates: { GBP: 1.17 }, generatedAt: "2026-12-17T10:00:00Z" });

  it("carries every row inside the file", () => {
    const data = embedded(html);
    expect(data).toHaveLength(rows.length);
    expect(data[0]).toEqual(expect.objectContaining({ d: expect.any(String), a: expect.any(String), amt: expect.any(Number), oc: expect.any(String) }));
    expect(data.filter((r: { oc: string }) => r.oc === "GBP").length).toBe(rows.filter((t) => t.originalCurrency === "GBP").length);
  });

  it("works offline: nothing is loaded from the internet", () => {
    expect(html).not.toMatch(/\b(src|href)\s*=\s*["']?(https?:)?\/\//i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
    expect(html).not.toMatch(/fetch\(|XMLHttpRequest|navigator\.sendBeacon/);
  });

  it("labels the views clearly: currency, months in words, rates and a privacy note", () => {
    expect(html).toContain("Money in and out, May 2026 to Aug 2026");
    expect(html).toContain("every amount in <strong>EUR</strong>");
    expect(html).toContain("Money in (EUR)");
    expect(html).toContain("Rates used: 1 GBP = 1.17 EUR");
    expect(html).toContain("Each account, month by month");
    expect(html).toContain("<td>Jun 2026</td>");
    expect(html).toContain("Current account");
    expect(html).toContain("This file contains the transactions it shows");
    expect(html).toContain("saved 2026-12-17");
    expect((html.match(/<rect [^>]*class="bin"/g) || []).length).toBe(4);
  });

  it("ships a script that parses", () => {
    const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(js).toHaveLength(1);
    expect(() => new Script(js[0])).not.toThrow();
  });

  it("keeps hostile text inert", () => {
    const add = makeManualTransaction({ date: "2026-05-02", merchant: `</script><script>alert(1)</script><img src=x onerror=alert(2)>`, amount: 5, direction: "out" });
    if (!add.ok) throw new Error(add.error);
    const h = toOfflineHtml([add.transaction], { base: "EUR" });
    expect(h).not.toContain("</script><script>alert(1)");
    expect(h).not.toContain("<img src=x");
    expect(embedded(h)[0].m).toContain("</script><script>alert(1)");
    expect(toOfflineHtml([], { base: 'EUR"};alert(1)//' })).not.toContain("alert(1)");
  });

  it("still opens with no rows", () => {
    const h = toOfflineHtml([], { base: "EUR" });
    expect(embedded(h)).toEqual([]);
    expect(h).toContain("No months to show.");
  });
});
