import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, Cell, ComposedChart, Line, CartesianGrid, ReferenceLine } from "recharts";
import {
  parseStatement, mergeStatements, categoriseAll, categoriseOne, mergeRules, DEFAULT_RULES, CATEGORIES,
  byCategory, topMerchants, recurring, summary, toCleanCsv, toJson, toXlsx, XLSX_MIME,
  makeManualTransaction, applyEdits, filterTransactions, totals, MANUAL_SOURCE,
  accountNameFromFile, convertAll, currenciesIn, trend, accountTotals, monthlyByAccount, monthLabel, toOfflineHtml,
  type Transaction, type ParseResult, type Rule, type Account, type FxSetup, type Converted, type Direction,
} from "../lib";
import "./styles.css";

const RULES_KEY = "std.rules.v1";
const FX_KEY = "std.fx.v1";
// Navy-to-steel scale for categories; amber is kept for money out and the main buttons.
const SCALE = ["#5b8def", "#7aa2f7", "#3d6fd8", "#9db8f5", "#2f57b0", "#b7c9f2", "#4767a8", "#6f86b8", "#8aa0c8", "#2a4580", "#a9b6d3", "#56709e"];
const C = { out: "#f5a524", in: "#5b8def", net: "#e6ebf5", grid: "#1c2740", tick: "#8a97b2" };
// Charts sit still for people who ask for reduced motion, and for screenshots (?still).
const ANIMATE = typeof window === "undefined" || !(new URLSearchParams(location.search).has("still") || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const COMMON = ["EUR", "GBP", "USD", "INR", "CHF", "PLN", "SEK", "AED", "CAD", "AUD"];

function load<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
function save(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } }

function money(n: number, cur: string | null) { return `${cur ? cur + " " : ""}${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function download(name: string, data: string | Uint8Array, type: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const tooltipStyle = { background: "#0e1628", border: "1px solid #1c2740", borderRadius: 8, color: "#e6ebf5", fontSize: 12 };

interface FileEntry { name: string; result: ParseResult }
interface AccountMeta { name: string; currency: string | null }

export default function App() {
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [acctMeta, setAcctMeta] = useState<Record<string, AccountMeta>>({});
  const [fx, setFx] = useState<FxSetup>(() => load(FX_KEY, { base: "EUR", rates: {} }));
  const [userRules, setUserRules] = useState<Rule[]>(() => load(RULES_KEY, []));
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<Transaction[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [month, setMonth] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [dirFilter, setDirFilter] = useState<Direction | "">("");
  const [acctFilter, setAcctFilter] = useState("");
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => save(RULES_KEY, userRules), [userRules]);
  useEffect(() => save(FX_KEY, fx), [fx]);
  // A link ending in ?sample opens with the sample data already loaded.
  useEffect(() => { if (new URLSearchParams(location.search).has("sample")) loadSample(); }, []);

  const rules = useMemo(() => mergeRules(userRules, DEFAULT_RULES), [userRules]);
  const merged = useMemo(() => mergeStatements(files.map((f) => f.result)), [files]);
  const accounts = useMemo<Account[]>(() => {
    const list = files.map((f) => ({ source: f.name, name: acctMeta[f.name]?.name || accountNameFromFile(f.name), currency: acctMeta[f.name]?.currency ?? f.result.meta?.currency ?? null }));
    if (added.some((t) => t.source === MANUAL_SOURCE)) list.push({ source: MANUAL_SOURCE, name: acctMeta[MANUAL_SOURCE]?.name || "Cash and other", currency: acctMeta[MANUAL_SOURCE]?.currency ?? fx.base });
    return list;
  }, [files, acctMeta, added, fx.base]);

  const all = useMemo<Transaction[]>(() => {
    const cat = categoriseAll([...merged.transactions, ...added], rules, false).map((t) => (overrides[t.id] !== undefined ? { ...t, category: overrides[t.id] } : t));
    return applyEdits(cat, [], removed);
  }, [merged, added, rules, overrides, removed]);
  const { converted, pending, missingRates } = useMemo(() => convertAll(all, accounts, fx), [all, accounts, fx]);
  const currencies = useMemo(() => currenciesIn(all, accounts, fx.base), [all, accounts, fx.base]);

  const trendRows = useMemo(() => trend(converted), [converted]);
  const byBank = useMemo(() => monthlyByAccount(converted), [converted]);
  const bankTotals = useMemo(() => accountTotals(converted), [converted]);
  const scoped = useMemo(() => (month === "all" ? converted : converted.filter((t) => t.date.startsWith(month))), [converted, month]);
  const sum = useMemo(() => summary(scoped, fx.base), [scoped, fx.base]);
  const cats = useMemo(() => byCategory(scoped), [scoped]);
  const merchants = useMemo(() => topMerchants(scoped, 8), [scoped]);
  const recur = useMemo(() => recurring(converted), [converted]);

  const tableRows = useMemo<Converted[]>(() => [...converted, ...pending].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), [converted, pending]);
  const visible = useMemo(() => filterTransactions(tableRows, { query, category: catFilter, direction: dirFilter, account: acctFilter, month: month === "all" ? "" : month }), [tableRows, query, catFilter, dirFilter, acctFilter, month]);
  const visibleTotals = useMemo(() => totals(visible.filter((t) => !missingRates.includes(t.originalCurrency))), [visible, missingRates]);

  async function readFiles(list: FileList | File[]) {
    const entries: FileEntry[] = [];
    for (const f of Array.from(list)) entries.push({ name: f.name, result: parseStatement(await f.text(), { fileName: f.name }) });
    setFiles((prev) => [...prev, ...entries.filter((e) => !prev.some((p) => p.name === e.name))]);
  }
  async function loadSample() {
    const get = async (n: string) => (await fetch(n)).text();
    const [eur, gbp] = await Promise.all([get("sample.csv"), get("sample-gbp.csv")]);
    setFiles([
      { name: "sample.csv", result: parseStatement(eur, { fileName: "sample.csv" }) },
      { name: "sample-gbp.csv", result: parseStatement(gbp, { fileName: "sample-gbp.csv" }) },
    ]);
    setAcctMeta({ "sample.csv": { name: "Current account", currency: "EUR" }, "sample-gbp.csv": { name: "UK account", currency: "GBP" } });
    // A made-up rate so the sample adds up at once; the panel says to set your own.
    setFx((f) => ({ base: "EUR", rates: { GBP: 1.17, ...f.rates } }));
  }
  function clearAll() { setFiles([]); setOverrides({}); setAdded([]); setRemoved(new Set()); setMonth("all"); setAcctMeta({}); }
  function setCategory(t: Transaction, category: string, remember: boolean) {
    setOverrides((o) => ({ ...o, [t.id]: category }));
    if (remember && t.merchant && t.source !== MANUAL_SOURCE) {
      const keyword = t.merchant.toLowerCase();
      setUserRules((rs) => [{ keyword, category, source: "user" }, ...rs.filter((r) => r.keyword !== keyword)]);
      setOverrides((o) => { const n = { ...o }; for (const x of all) if (x.merchant.toLowerCase() === keyword) delete n[x.id]; return n; });
    }
  }
  function removeRow(id: string) { setRemoved((s) => new Set(s).add(id)); }
  function addRow(t: Transaction) {
    setAdded((a) => [...a, t]);
    if (t.category) setOverrides((o) => ({ ...o, [t.id]: t.category }));
  }

  const empty = files.length === 0 && added.length === 0;
  const months = trendRows.map((r) => r.month);
  const periodLabel = month === "all" ? (months.length ? `${monthLabel(months[0])} to ${monthLabel(months[months.length - 1])}` : "") : monthLabel(month);
  function exportOffline() {
    const stamp = new Date().toISOString().slice(0, 10);
    download(`dashboard-${stamp}.html`, toOfflineHtml(converted, { base: fx.base, rates: fx.rates }), "text/html");
  }

  return (
    <div className="wrap">
      <header>
        <div>
          <div className="eyebrow"><img src="favicon.svg" alt="" width="22" height="22" />Statement to Dashboard</div>
          <h1>Every bank, every currency, <span className="accent">one picture</span>.</h1>
          <p className="sub">Drop your banks' CSV exports. Get clean, categorised transactions, money in and out by month, and a table you can add to, trim and export to Excel.</p>
        </div>
        <div className="privacy"><span className="dot" />Runs entirely in your browser. Nothing is uploaded.</div>
      </header>

      <Steps loaded={!empty} accounts={accounts.length} missingRates={missingRates} />

      <div className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); readFiles(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}>
        <input ref={inputRef} type="file" accept=".csv,text/csv,text/plain" multiple onChange={(e) => e.target.files && readFiles(e.target.files)} />
        <div className="big">{empty ? "Drop CSV files here, or click to choose" : "Add another bank or another month (overlapping rows are de-duplicated)"}</div>
        <div className="small">Revolut, AIB, Bank of Ireland, N26, Monzo, Wise, most US and EU exports. One file per account; several at once is fine.</div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={(e) => { e.stopPropagation(); loadSample(); }}>Try it with sample data</button>
        {!empty && <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}><span className="stepno">4</span>Export</span>}
        {!empty && <button className="btn" title="One .html file with the dashboard and your data inside. Opens without internet." onClick={exportOffline}>Export offline dashboard</button>}
        {!empty && <button className="btn" onClick={() => download("transactions.xlsx", toXlsx(converted, { base: fx.base }), XLSX_MIME)}>Export to Excel</button>}
        {!empty && <button className="btn" onClick={() => download("transactions-clean.csv", toCleanCsv(converted), "text/csv")}>Export CSV</button>}
        {!empty && <button className="btn" onClick={() => download("transactions.json", toJson(converted), "application/json")}>Export JSON</button>}
        {!empty && <button className="btn" onClick={clearAll}>Clear</button>}
        {userRules.length > 0 && <span className="muted" style={{ fontSize: 13 }}>{userRules.length} saved rule{userRules.length === 1 ? "" : "s"} <button className="btn link" onClick={() => { if (confirm("Forget all saved category rules?")) setUserRules([]); }}>forget</button></span>}
      </div>

      {!empty && (
        <>
          <div className="grid2" style={{ marginTop: 14 }}>
            <div className="panel">
              <h2><span className="stepno">2</span>Accounts <span className="hint">one per file; type a name you'll recognise</span></h2>
              <table>
                <thead><tr><th>Account name</th><th>Currency</th><th className="num">Rows read</th><th>Dates covered</th></tr></thead>
                <tbody>
                  {accounts.map((a) => {
                    const f = files.find((x) => x.name === a.source);
                    const m = f?.result.meta;
                    return (
                      <tr key={a.source}>
                        <td><input type="text" aria-label={`Name for ${a.source}`} value={a.name} onChange={(e) => setAcctMeta((s) => ({ ...s, [a.source]: { name: e.target.value, currency: a.currency } }))} /><div className="muted small-note">{a.source}</div></td>
                        <td>{m?.currency ? <span className="tag">{m.currency}</span> : (
                          <select aria-label={`Currency for ${a.source}`} value={a.currency || fx.base} onChange={(e) => setAcctMeta((s) => ({ ...s, [a.source]: { name: a.name, currency: e.target.value } }))}>
                            {[...new Set([fx.base, ...COMMON, ...currencies])].map((c) => <option key={c}>{c}</option>)}
                          </select>)}</td>
                        <td className="num">{f ? m?.rowsParsed ?? 0 : added.filter((t) => t.source === MANUAL_SOURCE).length}</td>
                        <td className="muted" style={{ fontSize: 12 }}>{m?.dateRange ? `${m.dateRange.from} to ${m.dateRange.to}` : f ? "nothing readable" : "added by hand"}
                          {f?.result.warnings.filter((w) => /could be day-first|guessed|Could not|empty|no readable/i.test(w)).map((w, k) => <div key={k} className="warn">⚠ {w}</div>)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {merged.duplicatesRemoved > 0 && <div className="muted small-note" style={{ marginTop: 8 }}>{merged.duplicatesRemoved} duplicate row{merged.duplicatesRemoved === 1 ? "" : "s"} removed across files.</div>}
            </div>
            <div className="panel">
              <h2><span className="stepno">2</span>Currencies <span className="hint">everything is added up in one base currency</span></h2>
              <div className="toolbar">
                <label>Base currency <select value={fx.base} onChange={(e) => setFx((f) => ({ ...f, base: e.target.value }))}>
                  {[...new Set([fx.base, ...COMMON, ...currencies])].map((c) => <option key={c}>{c}</option>)}
                </select></label>
              </div>
              {currencies.length > 1 ? (
                <table>
                  <thead><tr><th>Currency</th><th>Rate to {fx.base}</th><th className="num">Rows in it</th></tr></thead>
                  <tbody>{currencies.filter((c) => c !== fx.base).map((c) => (
                    <tr key={c}>
                      <td><span className="tag">{c}</span></td>
                      <td>1 {c} = <input type="number" step="0.0001" min="0" aria-label={`Rate for ${c}`} className={`rate${fx.rates[c] ? "" : " missing"}`} value={fx.rates[c] ?? ""} onChange={(e) => setFx((f) => {
                        const rates = { ...f.rates }; const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v > 0) rates[c] = v; else delete rates[c];
                        return { ...f, rates };
                      })} /> {fx.base}</td>
                      <td className="num">{[...converted, ...pending].filter((t) => t.originalCurrency === c).length}</td>
                    </tr>))}
                  </tbody>
                </table>
              ) : <div className="empty">All accounts are in {fx.base}. Add a file in another currency and its rate goes here.</div>}
              {missingRates.length > 0 && <div className="warn" style={{ marginTop: 8 }}>⚠ Set a rate for {missingRates.join(", ")}. Until then those {pending.length} rows are listed but left out of every total.</div>}
              <div className="muted small-note" style={{ marginTop: 8 }}>You set the rates; none are fetched, so nothing leaves the browser. Saved in this browser only.</div>
            </div>
          </div>

          <div className="panel">
            <h2><span className="stepno">3</span>Money in and out, month by month</h2>
            <p className="explain">Bars: money in and money out each month, all accounts together, in {fx.base}. Line: the running net (in minus out, added up month by month). Transfers between your own accounts are left out, so they don't count as income or spending.</p>
            {trendRows.length ? (
              <ResponsiveContainer width="100%" height={290}>
                <ComposedChart data={trendRows} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="month" fontSize={12} tick={{ fill: C.tick }} stroke={C.grid} tickFormatter={(m: string) => monthLabel(m, true)} />
                  <YAxis fontSize={12} width={64} tick={{ fill: C.tick }} stroke={C.grid} tickFormatter={(v: number) => v.toLocaleString()} label={{ value: fx.base, angle: -90, position: "insideLeft", fill: C.tick, fontSize: 12, dx: -6 }} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(m: string) => monthLabel(m)} formatter={(v: number) => money(v, fx.base)} cursor={{ fill: "rgba(91,141,239,0.08)" }} />
                  <Legend wrapperStyle={{ fontSize: 12, color: C.tick }} />
                  <ReferenceLine y={0} stroke={C.grid} />
                  <Bar dataKey="in" name="Money in" fill={C.in} isAnimationActive={ANIMATE} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="out" name="Money out" fill={C.out} isAnimationActive={ANIMATE} radius={[3, 3, 0, 0]} />
                  <Line dataKey="cumulative" isAnimationActive={ANIMATE} name="Running net" stroke={C.net} strokeWidth={2} dot={{ r: 3, fill: C.net }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="empty">{pending.length ? "Set the missing exchange rate to see the trend." : "No months yet."}</div>}
          </div>

          <div className="toolbar">
            <label>Show the figures below for <select value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="all">All months ({months.length})</option>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select></label>
            <span className="muted">{periodLabel}</span>
          </div>

          <div className="cards">
            <div className="card"><div className="k">Money in</div><div className="v in"><span className="cur">{fx.base}</span>{money(sum.totalIn, null)}</div><div className="note">all accounts, transfers left out</div></div>
            <div className="card"><div className="k">Money out</div><div className="v out"><span className="cur">{fx.base}</span>{money(sum.totalOut, null)}</div><div className="note">all accounts, transfers left out</div></div>
            <div className="card"><div className="k">Net</div><div className="v"><span className="cur">{fx.base}</span>{money(sum.net, null)}</div><div className="note">money in minus money out</div></div>
            <div className="card"><div className="k">Accounts</div><div className="v">{accounts.length}</div><div className="note">{currencies.length} currenc{currencies.length === 1 ? "y" : "ies"}</div></div>
            <div className="card"><div className="k">Transactions</div><div className="v">{sum.count}</div><div className="note">{sum.transfers} are transfers</div></div>
            <div className="card"><div className="k">Uncategorised</div><div className="v">{sum.uncategorised}</div><div className="note">spending with no category yet</div></div>
          </div>

          <div className="grid2">
            <div className="panel">
              <h2>Each account, month by month</h2>
              <p className="explain">How much each account went up (positive) or down (negative) in the month, in {fx.base}. Transfers between your own accounts count here, because they move money from one bank to another.</p>
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Month</th>{byBank.accounts.map((a) => <th key={a} className="num">{a}</th>)}<th className="num">All accounts</th></tr></thead>
                  <tbody>
                    {byBank.rows.map((r) => <tr key={r.month}><td className="nw">{monthLabel(r.month)}</td>{byBank.accounts.map((a) => <td key={a} className={`num ${r.byAccount[a] < 0 ? "out" : ""}`}>{money(r.byAccount[a], null)}</td>)}<td className={`num strong ${r.total < 0 ? "out" : ""}`}>{money(r.total, null)}</td></tr>)}
                  </tbody>
                  <tfoot><tr><td>Total in</td>{byBank.accounts.map((a) => <td key={a} className="num">{money(bankTotals.find((b) => b.account === a)?.in ?? 0, null)}</td>)}<td className="num">{money(bankTotals.reduce((s, b) => s + b.in, 0), null)}</td></tr>
                    <tr><td>Total out</td>{byBank.accounts.map((a) => <td key={a} className="num">{money(bankTotals.find((b) => b.account === a)?.out ?? 0, null)}</td>)}<td className="num">{money(bankTotals.reduce((s, b) => s + b.out, 0), null)}</td></tr></tfoot>
                </table>
              </div>
            </div>
            <div className="panel">
              <h2>Where the money went <span className="tag">{periodLabel}</span></h2>
              <p className="explain">Spending by category, all accounts, in {fx.base}. Hover a bar for the amount and its share of all spending.</p>
              {cats.length ? (
                <ResponsiveContainer width="100%" height={Math.max(220, cats.length * 26)}>
                  <BarChart data={cats} layout="vertical" margin={{ top: 4, right: 40, left: 8, bottom: 12 }}>
                    <XAxis type="number" fontSize={12} tick={{ fill: C.tick }} stroke={C.grid} tickFormatter={(v: number) => v.toLocaleString()} label={{ value: `Spend (${fx.base})`, position: "insideBottom", offset: -8, fill: C.tick, fontSize: 12 }} /><YAxis type="category" dataKey="category" width={120} fontSize={12} tick={{ fill: C.tick }} stroke={C.grid} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgba(91,141,239,0.08)" }} formatter={(v: number, _n, p) => [`${money(v, fx.base)} (${p.payload.share}%)`, "Spend"]} />
                    <Bar dataKey="total" isAnimationActive={ANIMATE} radius={[0, 3, 3, 0]}>{cats.map((_c, i) => <Cell key={i} fill={SCALE[i % SCALE.length]} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : <div className="empty">No spending in this period.</div>}
            </div>
          </div>

          <div className="grid2">
            <div className="panel">
              <h2>Recurring payments</h2>
              <p className="explain">The same merchant, a steady amount, at a steady weekly, monthly or yearly rhythm. “Per year” is the typical amount times the number of payments a year, in {fx.base}.</p>
              {recur.length ? (
                <table><thead><tr><th>Merchant</th><th>Every</th><th className="num">Typical amount</th><th className="num">Per year</th><th>Next expected</th></tr></thead>
                  <tbody>{recur.map((r) => <tr key={r.merchant}><td>{r.merchant}{r.category && <span className="tag">{r.category}</span>}</td><td className="nw">{r.cadence === "weekly" ? "week" : r.cadence === "monthly" ? "month" : "year"} ×{r.count}</td><td className="num">{money(r.amount, fx.base)}</td><td className="num">{money(r.annualised, fx.base)}</td><td className="nw">{r.nextExpected}</td></tr>)}</tbody></table>
              ) : <div className="empty">Nothing recurring found yet. Three or more months of statements make this useful.</div>}
            </div>
            <div className="panel">
              <h2>Top merchants <span className="tag">{periodLabel}</span></h2>
              <p className="explain">Where you spent the most, all accounts, in {fx.base}. “Visits” is the number of payments.</p>
              {merchants.length ? (
                <table><thead><tr><th>Merchant</th><th>Category</th><th className="num">Visits</th><th className="num">Total ({fx.base})</th></tr></thead>
                  <tbody>{merchants.map((m) => <tr key={m.merchant}><td>{m.merchant}</td><td>{m.category || <span className="muted">—</span>}</td><td className="num">{m.count}</td><td className="num">{money(m.total, fx.base)}</td></tr>)}</tbody></table>
              ) : <div className="empty">No spending in this period.</div>}
            </div>
          </div>

          <div className="panel">
            <h2><span className="stepno">3</span>Transactions</h2>
            <p className="explain">Every row from every account, newest first. Add a payment the files missed (cash, say), remove one with ×, and narrow the list with the boxes. Change a category and keep “remember” ticked to teach it that merchant.</p>
            <AddRow accounts={accounts} base={fx.base} currencies={[...new Set([fx.base, ...currencies, ...COMMON])]} seq={added.length} onAdd={addRow} />
            <div className="toolbar">
              <input type="text" placeholder="Search merchant, description, category" value={query} onChange={(e) => setQuery(e.target.value)} style={{ minWidth: 240 }} aria-label="Search" />
              <select value={acctFilter} onChange={(e) => setAcctFilter(e.target.value)} aria-label="Account filter">
                <option value="">All accounts</option>
                {accounts.map((a) => <option key={a.source} value={a.name}>{a.name}</option>)}
              </select>
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Category filter">
                <option value="">All categories</option>
                <option value="Uncategorised">Uncategorised</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={dirFilter} onChange={(e) => setDirFilter(e.target.value as Direction | "")} aria-label="In or out filter">
                <option value="">In and out</option><option value="in">Money in</option><option value="out">Money out</option>
              </select>
              <span className="muted" style={{ fontSize: 13 }}>{visible.length} of {tableRows.length} · in {money(visibleTotals.in, fx.base)} · out {money(visibleTotals.out, fx.base)}</span>
              {removed.size > 0 && <span className="muted" style={{ fontSize: 13 }}>{removed.size} removed <button className="btn link" onClick={() => setRemoved(new Set())}>restore all</button></span>}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead><tr><th>Date</th><th>Account</th><th>Merchant</th><th>Category</th><th className="num">Amount ({fx.base})</th><th className="num" title="The amount in the account's own currency, when it isn't the base currency">Original amount</th><th><span className="sr">Remove</span></th></tr></thead>
                <tbody>
                  {visible.slice(0, 400).map((t) => <Row key={t.id} t={t} base={fx.base} unpriced={missingRates.includes(t.originalCurrency)} rules={rules} onSet={setCategory} onRemove={removeRow} />)}
                </tbody>
              </table>
              {visible.length > 400 && <div className="empty">Showing the first 400. Narrow the search or pick a month.</div>}
              {visible.length === 0 && <div className="empty">No rows match these filters.</div>}
            </div>
          </div>
        </>
      )}
      <footer>Open source, MIT. Built by Harshal Sahetiya with Claude Code. Categories, rates and your own corrections stay in this browser only.</footer>
    </div>
  );
}

const GUIDE_KEY = "std.guide.hidden.v1";

/** The four steps, with the one you're on highlighted. Can be hidden; the choice is remembered. */
function Steps({ loaded, accounts, missingRates }: { loaded: boolean; accounts: number; missingRates: string[] }) {
  const [hidden, setHidden] = useState<boolean>(() => load(GUIDE_KEY, false));
  useEffect(() => save(GUIDE_KEY, hidden), [hidden]);
  const steps = [
    { title: "Load your statements", body: "From each bank's website or app, download the transactions as CSV. Drop the files in the box below, one file per account. No files yet? Try the sample.", done: loaded },
    { title: "Name accounts, set rates", body: missingRates.length ? `Give each account a name you'll recognise. Pick the currency you think in, then type a rate for ${missingRates.join(", ")}.` : "Give each account a name you'll recognise. Pick the currency you think in; if an account is in another currency, type its rate.", done: loaded && missingRates.length === 0 },
    { title: "Check and tidy", body: "Read the month-by-month view. In the transactions table, fix a category, add a cash payment, or remove a row that doesn't belong.", done: false },
    { title: "Export", body: "Excel to work on the numbers. Offline dashboard for one file that opens anywhere, without internet, with your data inside.", done: false },
  ];
  const current = steps.findIndex((s) => !s.done);
  if (hidden) return <div className="row" style={{ marginBottom: 12 }}><button className="btn link" onClick={() => setHidden(false)}>Show how to use it</button></div>;
  return (
    <section className="steps" aria-label="How to use it">
      <div className="steps-head"><h2>How to use it</h2><span className="muted small-note">{loaded ? `${accounts} account${accounts === 1 ? "" : "s"} loaded` : "four steps, about two minutes"}</span><button className="btn link" onClick={() => setHidden(true)}>Hide</button></div>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={s.done ? "done" : i === current ? "now" : ""} aria-current={i === current ? "step" : undefined}>
            <span className="stepno">{s.done ? "✓" : i + 1}</span>
            <div><strong>{s.title}</strong><p>{s.body}</p></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function AddRow({ accounts, base, currencies, seq, onAdd }: { accounts: Account[]; base: string; currencies: string[]; seq: number; onAdd: (t: Transaction) => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<Direction>("out");
  const [category, setCategory] = useState("");
  const [account, setAccount] = useState(MANUAL_SOURCE);
  const [currency, setCurrency] = useState(base);
  const [error, setError] = useState("");
  if (!open) return <div className="toolbar"><button className="btn" onClick={() => setOpen(true)}>+ Add a transaction</button></div>;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const acct = accounts.find((a) => a.source === account);
    const res = makeManualTransaction({ date, merchant, amount, direction, category, currency: acct && acct.source !== MANUAL_SOURCE ? acct.currency || base : currency }, seq);
    if (!res.ok) { setError(res.error); return; }
    onAdd({ ...res.transaction, source: account });
    setMerchant(""); setAmount(""); setError("");
  }
  const fileAccount = account !== MANUAL_SOURCE;
  return (
    <form className="addrow" onSubmit={submit}>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
      <input type="text" placeholder="Merchant or payer" value={merchant} onChange={(e) => setMerchant(e.target.value)} aria-label="Merchant" />
      <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)} aria-label="In or out"><option value="out">Out</option><option value="in">In</option></select>
      <input type="text" inputMode="decimal" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 100 }} aria-label="Amount" />
      <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
        <option value={MANUAL_SOURCE}>Cash and other</option>
        {accounts.filter((a) => a.source !== MANUAL_SOURCE).map((a) => <option key={a.source} value={a.source}>{a.name}</option>)}
      </select>
      {!fileAccount && <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">{currencies.map((c) => <option key={c}>{c}</option>)}</select>}
      <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
        <option value="">Category (optional)</option>
        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <button className="btn primary" type="submit">Add</button>
      <button className="btn" type="button" onClick={() => { setOpen(false); setError(""); }}>Done</button>
      {error && <span className="warn" style={{ fontSize: 13 }}>{error}</span>}
    </form>
  );
}

function Row({ t, base, unpriced, rules, onSet, onRemove }: { t: Converted; base: string; unpriced: boolean; rules: Rule[]; onSet: (t: Transaction, c: string, remember: boolean) => void; onRemove: (id: string) => void }) {
  const [remember, setRemember] = useState(true);
  const hit = useMemo(() => categoriseOne(t, rules).rule, [t, rules]);
  const sign = t.direction === "out" ? "−" : "+";
  return (
    <tr className={unpriced ? "unpriced" : undefined}>
      <td className="nw">{t.date}</td>
      <td className="muted" style={{ fontSize: 12 }}>{t.account}</td>
      <td title={t.description}>{t.merchant}{t.isTransfer && <span className="tag tr">transfer</span>}{t.source === MANUAL_SOURCE || t.id.startsWith("manual-") ? <span className="tag">added</span> : null}</td>
      <td>
        <select value={t.category} onChange={(e) => onSet(t, e.target.value, remember)} aria-label={`Category for ${t.merchant}`}>
          <option value="">— uncategorised —</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label title="Save a rule for this merchant" style={{ marginLeft: 6, fontSize: 11 }} className="muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> remember</label>
        {hit?.source === "user" && <span className="tag" title={`your rule: “${hit.keyword}”`}>yours</span>}
      </td>
      <td className={`num ${t.direction}`}>{unpriced ? <span className="muted">needs rate</span> : <>{sign}{money(t.amount, null)}</>}</td>
      <td className="num muted" style={{ fontSize: 12 }}>{t.originalCurrency !== base ? `${sign}${money(t.originalAmount, t.originalCurrency)}` : ""}</td>
      <td><button className="btn icon" title="Remove this row" aria-label={`Remove ${t.merchant} on ${t.date}`} onClick={() => onRemove(t.id)}>×</button></td>
    </tr>
  );
}
