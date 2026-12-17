import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, Cell, ComposedChart, Line, CartesianGrid, ReferenceLine } from "recharts";
import {
  parseStatement, mergeStatements, categoriseAll, categoriseOne, mergeRules, DEFAULT_RULES, CATEGORIES,
  byCategory, topMerchants, recurring, summary, toCleanCsv, toJson, toXlsx, XLSX_MIME,
  makeManualTransaction, applyEdits, filterTransactions, totals, MANUAL_SOURCE,
  accountNameFromFile, convertAll, currenciesIn, trend, accountTotals, monthlyByAccount, monthLabel, toOfflineHtml,
  readBook, bookResults, fileSignature, matchAccount, uniqueSource, applyRowEdits, makeRowEdit, setRate, BOOK_APP, BOOK_VERSION,
  type Transaction, type ParseResult, type Rule, type Account, type FxSetup, type Converted, type Direction, type Book, type BookFile, type RowEdit,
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
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  // Ids of rows that came from an opened dashboard; everything else is "new since last save".
  const [savedIds, setSavedIds] = useState<Set<string> | null>(null);
  const [savedFrom, setSavedFrom] = useState<string>("");
  const [newOnly, setNewOnly] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bookRef = useRef<HTMLInputElement>(null);

  useEffect(() => save(RULES_KEY, userRules), [userRules]);
  useEffect(() => save(FX_KEY, fx), [fx]);
  // A link ending in ?sample opens with the sample data already loaded.
  useEffect(() => { const q = new URLSearchParams(location.search); if (q.get("sample") === "continue") loadContinueSample(); else if (q.has("sample")) loadSample(); }, []);

  const rules = useMemo(() => mergeRules(userRules, DEFAULT_RULES), [userRules]);
  const merged = useMemo(() => mergeStatements(files.map((f) => f.result)), [files]);
  const accounts = useMemo<Account[]>(() => {
    const list = files.map((f) => ({ source: f.name, name: acctMeta[f.name]?.name || accountNameFromFile(f.name), currency: acctMeta[f.name]?.currency ?? f.result.meta?.currency ?? null }));
    if (added.some((t) => t.source === MANUAL_SOURCE)) list.push({ source: MANUAL_SOURCE, name: acctMeta[MANUAL_SOURCE]?.name || "Cash and other", currency: acctMeta[MANUAL_SOURCE]?.currency ?? fx.base });
    return list;
  }, [files, acctMeta, added, fx.base]);

  const all = useMemo<Transaction[]>(() => {
    const cat = categoriseAll(applyRowEdits([...merged.transactions, ...added], edits), rules, false).map((t) => (overrides[t.id] !== undefined ? { ...t, category: overrides[t.id] } : t));
    return applyEdits(cat, [], removed);
  }, [merged, added, rules, overrides, removed, edits]);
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

  const pendingIds = useMemo(() => new Set(pending.map((t) => t.id)), [pending]);
  const originals = useMemo(() => new Map([...merged.transactions, ...added].map((t) => [t.id, t])), [merged, added]);
  const isNew = (t: Transaction) => !!savedIds && !savedIds.has(t.id);
  const newCount = useMemo(() => (savedIds ? [...converted, ...pending].filter((t) => !savedIds.has(t.id)).length : 0), [converted, pending, savedIds]);
  const tableRows = useMemo<Converted[]>(() => [...converted, ...pending].filter((t) => !newOnly || !savedIds || !savedIds.has(t.id)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), [converted, pending, newOnly, savedIds]);
  const visible = useMemo(() => filterTransactions(tableRows, { query, category: catFilter, direction: dirFilter, account: acctFilter, month: month === "all" ? "" : month }), [tableRows, query, catFilter, dirFilter, acctFilter, month]);
  const visibleTotals = useMemo(() => totals(visible.filter((t) => !missingRates.includes(t.originalCurrency))), [visible, missingRates]);

  /** The files loaded so far, as the book sees them, for matching a new statement to its account. */
  function bookFiles(list: FileEntry[], meta: Record<string, AccountMeta>): { file: BookFile; rows: Transaction[] }[] {
    return list.map((f) => ({
      rows: f.result.transactions,
      file: { source: f.name, name: meta[f.name]?.name || accountNameFromFile(f.name), currency: meta[f.name]?.currency ?? f.result.meta?.currency ?? null, signature: fileSignature(f.result), from: f.result.meta?.dateRange?.from ?? null, to: f.result.meta?.dateRange?.to ?? null, rows: f.result.transactions.length },
    }));
  }

  async function readFiles(list: FileList | File[]) {
    const all = Array.from(list);
    const pages = all.filter((f) => /\.html?$/i.test(f.name));
    const csvs = all.filter((f) => !/\.html?$/i.test(f.name));
    let current = files, meta = acctMeta;
    if (pages.length) {
      if (pages.length > 1) { setMessage({ kind: "warn", text: "Open one saved dashboard at a time: the latest one has everything." }); return; }
      const r = readBook(await pages[0].text());
      if (!r.ok) { setMessage({ kind: "warn", text: `${pages[0].name}: ${r.error}` }); return; }
      if (!empty && !confirm("Replace what's on screen with this saved dashboard? Anything not saved will be lost.")) return;
      ({ current, meta } = openBook(r.book, pages[0].name, r.note));
    }
    const entries: FileEntry[] = [];
    const newNotes: Record<string, string> = {};
    const newMeta: Record<string, AccountMeta> = {};
    for (const f of csvs) {
      const source = uniqueSource(f.name, [...current, ...entries].map((e) => e.name));
      const result = parseStatement(await f.text(), { fileName: source });
      const existing = bookFiles([...current, ...entries], { ...meta, ...newMeta });
      const m = matchAccount(result, existing);
      const before = mergeStatements([...current, ...entries].map((e) => e.result)).transactions.length;
      const after = mergeStatements([...current, ...entries, { name: source, result }].map((e) => e.result)).transactions.length;
      const dup = result.transactions.length - (after - before);
      if (m) newMeta[source] = { name: m.name, currency: result.meta?.currency || m.currency };
      newNotes[source] = [
        m ? (m.by === "overlap" ? `Added to “${m.name}”: it shares ${m.overlap} row${m.overlap === 1 ? "" : "s"} with it.` : `Added to “${m.name}”: same bank format.`) + " Wrong account? Retype the name." : existing.length ? "A new account. Type the name of an existing one to add it there instead." : "",
        dup ? `${dup} row${dup === 1 ? " was" : "s were"} already there and ${dup === 1 ? "is" : "are"} skipped.` : "",
      ].filter(Boolean).join(" ");
      entries.push({ name: source, result });
    }
    if (entries.length) {
      setFiles([...current, ...entries]);
      setAcctMeta({ ...meta, ...newMeta });
      setNotes((n) => ({ ...n, ...newNotes }));
      const fresh = entries.reduce((s, e) => s + e.result.transactions.length, 0);
      if (savedIds || pages.length) setMessage({ kind: "ok", text: `Added ${entries.length} statement${entries.length === 1 ? "" : "s"}. New rows are tagged “new”; tick “only new” in the table to check them.` });
      else if (!pages.length && !fresh) setMessage({ kind: "warn", text: "No transactions found in that file. Is it a CSV export from your bank?" });
    }
  }

  /** Put a saved dashboard's book on screen. Returns the files and names, so statements dropped with it can be matched. */
  function openBook(book: Book, fileName: string, note: string | null) {
    const entries = bookResults(book).map((x) => ({ name: x.source, result: x.result }));
    const meta: Record<string, AccountMeta> = Object.fromEntries(book.files.map((f) => [f.source, { name: f.name, currency: f.currency }]));
    const manual = book.rows.filter((t) => t.id.startsWith("manual-"));
    setFiles(entries); setAcctMeta(meta); setAdded(manual); setFx(book.fx);
    setOverrides(book.overrides); setEdits(book.edits); setRemoved(new Set(book.removed));
    setUserRules((rs) => [...book.rules, ...rs.filter((r) => !book.rules.some((b) => b.keyword === r.keyword))]);
    setSavedIds(new Set(book.rows.map((t) => t.id))); setSavedFrom(fileName); setNewOnly(false); setMonth("all"); setNotes({});
    const last = book.files.reduce((m, f) => (f.to && f.to > m ? f.to : m), "");
    setMessage({ kind: note ? "warn" : "ok", text: `Opened ${fileName}${last ? `, which runs to ${last}` : ""}. Now add this month's statements.${note ? " " + note : ""}` });
    return { current: entries, meta };
  }

  function buildBook(): Book {
    return {
      app: BOOK_APP, version: BOOK_VERSION, savedAt: new Date().toISOString(), fx,
      files: bookFiles(files, acctMeta).map((x) => x.file),
      rows: [...files.flatMap((f) => f.result.transactions), ...added],
      overrides, edits, removed: [...removed], rules: userRules,
    };
  }
  function editRow(id: string, edit: RowEdit | null) {
    setEdits((e) => { const n = { ...e }; if (edit && Object.keys(edit).length) n[id] = edit; else delete n[id]; return n; });
  }
  /** ?sample=continue: open a saved sample dashboard (May to July), then add the full statements, as you would next month. */
  async function loadContinueSample() {
    const get = async (n: string, type: string) => new File([await (await fetch(n)).text()], n, { type });
    readFiles([await get("sample-dashboard-2026-07.html", "text/html"), await get("sample.csv", "text/csv"), await get("sample-gbp.csv", "text/csv")]);
  }
  async function loadSample() {
    setSavedIds(null); setSavedFrom(""); setEdits({}); setNotes({}); setMessage(null);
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
  function clearAll() { setFiles([]); setOverrides({}); setAdded([]); setRemoved(new Set()); setMonth("all"); setAcctMeta({}); setEdits({}); setSavedIds(null); setSavedFrom(""); setNotes({}); setMessage(null); setNewOnly(false); }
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
  const accountCount = new Set(accounts.map((a) => a.name)).size;
  const months = trendRows.map((r) => r.month);
  const periodLabel = month === "all" ? (months.length ? `${monthLabel(months[0])} to ${monthLabel(months[months.length - 1])}` : "") : monthLabel(month);
  function saveDashboard() {
    const stamp = months.length ? months[months.length - 1] : new Date().toISOString().slice(0, 7);
    const book = buildBook();
    download(`dashboard-${stamp}.html`, toOfflineHtml(converted, { base: fx.base, rates: fx.rates, monthly: fx.monthly, book }), "text/html");
    setSavedIds(new Set(book.rows.map((t) => t.id))); setNewOnly(false);
    setMessage({ kind: "ok", text: `Saved dashboard-${stamp}.html. Keep it: next month, open it here and add the new statements.` });
  }

  return (
    <div className="wrap">
      <header>
        <div>
          <div className="eyebrow"><img src="favicon.svg" alt="" width="22" height="22" />Statement to Dashboard</div>
          <h1>Every bank, every currency, <span className="accent">one picture</span>.</h1>
          <p className="sub">A personal finance dashboard for all your banks and currencies. Drop in your banks' CSV exports, check the months, save one file, and next month carry on from it.</p>
        </div>
        <div className="privacy"><span className="dot" />Runs entirely in your browser. Nothing is uploaded.</div>
      </header>

      <Steps loaded={!empty} continued={!!savedIds} addedNew={newCount > 0} accounts={accountCount} missingRates={missingRates} />

      {empty && (
        <div className="start">
          <button className="choice" onClick={() => bookRef.current?.click()}>
            <strong>Continue from a saved dashboard</strong>
            <span>Open last month's <code>dashboard-….html</code>, then add this month's statements. It carries on from there.</span>
          </button>
          <button className="choice" onClick={() => inputRef.current?.click()}>
            <strong>Start fresh</strong>
            <span>Choose your bank statements (CSV). One file per account; several at once is fine.</span>
          </button>
          <input ref={bookRef} type="file" accept=".html,text/html" hidden onChange={(e) => { if (e.target.files) readFiles(e.target.files); e.target.value = ""; }} />
        </div>
      )}

      <div className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); readFiles(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}>
        <input ref={inputRef} type="file" accept=".csv,text/csv,text/plain,.html,text/html" multiple onChange={(e) => { if (e.target.files) readFiles(e.target.files); e.target.value = ""; }} />
        <div className="big">{empty ? "Or drop files here: a saved dashboard, CSV statements, or both" : savedIds ? "Add this month's statements here (rows already in the dashboard are skipped)" : "Add another bank or another month (rows already here are skipped)"}</div>
        <div className="small">Revolut, AIB, Bank of Ireland, N26, Monzo, Wise, most US and EU exports. Each new file is matched to its account; you can change it.</div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={(e) => { e.stopPropagation(); loadSample(); }}>Try it with sample data</button>
        {!empty && <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}><span className="stepno">5</span>Save</span>}
        {!empty && <button className="btn save" title="One .html file with the dashboard and everything needed to carry on next month. Opens without internet." onClick={saveDashboard}>Save dashboard</button>}
        {!empty && <button className="btn" onClick={() => download("transactions.xlsx", toXlsx(converted, { base: fx.base }), XLSX_MIME)}>Export to Excel</button>}
        {!empty && <button className="btn" onClick={() => download("transactions-clean.csv", toCleanCsv(converted), "text/csv")}>Export CSV</button>}
        {!empty && <button className="btn" onClick={() => download("transactions.json", toJson(converted), "application/json")}>Export JSON</button>}
        {!empty && <button className="btn" onClick={clearAll}>Clear</button>}
        {message && <div className={`message ${message.kind}`} role="status">{message.text}<button className="btn link" aria-label="Dismiss" onClick={() => setMessage(null)}>×</button></div>}
        {userRules.length > 0 && <span className="muted" style={{ fontSize: 13 }}>{userRules.length} saved rule{userRules.length === 1 ? "" : "s"} <button className="btn link" onClick={() => { if (confirm("Forget all saved category rules?")) setUserRules([]); }}>forget</button></span>}
      </div>

      {!empty && (
        <>
          <div className="grid2" style={{ marginTop: 14 }}>
            <div className="panel">
              <h2><span className="stepno">3</span>Files and accounts <span className="hint">files with the same account name add up as one account</span></h2>
              <table>
                <thead><tr><th>Account name · file</th><th>Currency</th><th className="num">Rows read</th><th>Dates covered</th></tr></thead>
                <tbody>
                  {accounts.map((a) => {
                    const f = files.find((x) => x.name === a.source);
                    const m = f?.result.meta;
                    return (
                      <tr key={a.source}>
                        <td><input type="text" aria-label={`Name for ${a.source}`} value={a.name} onChange={(e) => setAcctMeta((s) => ({ ...s, [a.source]: { name: e.target.value, currency: a.currency } }))} /><div className="muted small-note">{a.source}{savedIds && savedIds.size && f && f.result.transactions.some((t) => !savedIds.has(t.id)) ? <span className="tag new">new</span> : null}</div>{notes[a.source] && <div className="small-note note-ok">{notes[a.source]}</div>}</td>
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
              {merged.duplicatesRemoved > 0 && <div className="muted small-note" style={{ marginTop: 8 }}>{merged.duplicatesRemoved} row{merged.duplicatesRemoved === 1 ? "" : "s"} appeared in more than one file and {merged.duplicatesRemoved === 1 ? "is" : "are"} counted once.</div>}
            </div>
            <div className="panel">
              <h2><span className="stepno">3</span>Currencies <span className="hint">everything is added up in one base currency</span></h2>
              <div className="toolbar">
                <label>Base currency <select value={fx.base} onChange={(e) => setFx((f) => ({ ...f, base: e.target.value }))}>
                  {[...new Set([fx.base, ...COMMON, ...currencies])].map((c) => <option key={c}>{c}</option>)}
                </select></label>
              </div>
              {currencies.length > 1 ? (
                <table>
                  <thead><tr><th>Currency</th><th>Rate to {fx.base}, all months</th><th className="num">Rows in it</th></tr></thead>
                  <tbody>{currencies.filter((c) => c !== fx.base).map((c) => (
                    <RateRow key={c} cur={c} fx={fx} setFx={setFx} rows={[...converted, ...pending].filter((t) => t.originalCurrency === c)} />))}
                  </tbody>
                </table>
              ) : <div className="empty">All accounts are in {fx.base}. Add a file in another currency and its rate goes here.</div>}
              {missingRates.length > 0 && <div className="warn" style={{ marginTop: 8 }}>⚠ Set a rate for {missingRates.join(", ")}. Until then those {pending.length} rows are listed but left out of every total.</div>}
              <div className="muted small-note" style={{ marginTop: 8 }}>You set the rates; none are fetched, so nothing leaves the browser. Use “by month” to give a month its own rate, so a new rate never rewrites past months.</div>
            </div>
          </div>

          <div className="panel">
            <h2><span className="stepno">4</span>Money in and out, month by month</h2>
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
            <div className="card"><div className="k">Accounts</div><div className="v">{accountCount}</div><div className="note">{files.length} file{files.length === 1 ? "" : "s"}, {currencies.length} currenc{currencies.length === 1 ? "y" : "ies"}</div></div>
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
            <h2><span className="stepno">4</span>Transactions</h2>
            <p className="explain">Every row from every account, newest first. Change a category (keep “remember” ticked to teach it that merchant), fix a row with ✎, add a payment the files missed (cash, say), or remove one with ×. Your changes are kept when you save. Amounts in {fx.base}; “Original amount” is in the account's own currency.</p>
            <AddRow accounts={accounts} base={fx.base} currencies={[...new Set([fx.base, ...currencies, ...COMMON])]} seq={added.length} onAdd={addRow} />
            <div className="toolbar">
              <input type="text" placeholder="Search merchant, description, category" value={query} onChange={(e) => setQuery(e.target.value)} style={{ minWidth: 240 }} aria-label="Search" />
              <select value={acctFilter} onChange={(e) => setAcctFilter(e.target.value)} aria-label="Account filter">
                <option value="">All accounts</option>
                {[...new Set(accounts.map((a) => a.name))].map((n) => <option key={n} value={n}>{n}</option>)}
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
              {savedIds && <label className="muted" style={{ fontSize: 13 }}><input type="checkbox" checked={newOnly} onChange={(e) => setNewOnly(e.target.checked)} /> only new since {savedFrom || "the last save"} ({newCount})</label>}
              {Object.keys(edits).length > 0 && <span className="muted" style={{ fontSize: 13 }}>{Object.keys(edits).length} edited</span>}
              {removed.size > 0 && <span className="muted" style={{ fontSize: 13 }}>{removed.size} removed <button className="btn link" onClick={() => setRemoved(new Set())}>restore all</button></span>}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead><tr><th>Date</th><th>Account</th><th>Merchant</th><th>Category</th><th className="num">Amount ({fx.base})</th><th className="num" title="The amount in the account's own currency, when it isn't the base currency">Original amount</th><th><span className="sr">Remove</span></th></tr></thead>
                <tbody>
                  {visible.slice(0, 400).map((t) => <Row key={t.id} t={t} base={fx.base} unpriced={pendingIds.has(t.id)} isNew={isNew(t)} edit={edits[t.id]} original={originals.get(t.id)} accounts={accounts} rules={rules} onSet={setCategory} onRemove={removeRow} onEdit={editRow} />)}
                </tbody>
              </table>
              {visible.length > 400 && <div className="empty">Showing the first 400. Narrow the search or pick a month.</div>}
              {visible.length === 0 && <div className="empty">No rows match these filters.</div>}
            </div>
          </div>
        </>
      )}
      <footer>Open source, MIT. Built by Harshal Sahetiya with Claude Code. Your statements never leave this browser; the page keeps only your category rules and rates. To keep your data, save the dashboard.</footer>
    </div>
  );
}

const GUIDE_KEY = "std.guide.hidden.v1";

/** The five steps of the monthly routine, with the one you're on highlighted. Can be hidden; the choice is remembered. */
function Steps({ loaded, continued, addedNew, accounts, missingRates }: { loaded: boolean; continued: boolean; addedNew: boolean; accounts: number; missingRates: string[] }) {
  const [hidden, setHidden] = useState<boolean>(() => load(GUIDE_KEY, false));
  useEffect(() => save(GUIDE_KEY, hidden), [hidden]);
  const steps = [
    { title: "Continue or start", body: "Have last month's saved dashboard? Open it and everything you did is back. First time? Start fresh, or try the sample.", done: loaded },
    { title: "Add statements", body: "From each bank's website or app, download this month's transactions as CSV and drop them in. Rows already in the dashboard are skipped.", done: loaded && (!continued || addedNew) },
    { title: "Check accounts and rates", body: missingRates.length ? `Check each file landed in the right account. Then type a rate for ${missingRates.join(", ")}; use “by month” so last month keeps its rate.` : "Check each file landed in the right account. If an account is in another currency, type its rate; “by month” keeps each month's own rate.", done: loaded && (!continued || addedNew) && missingRates.length === 0 },
    { title: "Check and tidy", body: "Read the month-by-month view. In the table, tick “only new” to see just this month's rows; fix a category, edit a row, add cash, or remove a row.", done: false },
    { title: "Save dashboard", body: "One file with everything inside. It opens without internet. Keep it: next month, it's your step 1.", done: false },
  ];
  const current = steps.findIndex((x) => !x.done);
  if (hidden) return <div className="row" style={{ marginBottom: 12 }}><button className="btn link" onClick={() => setHidden(false)}>Show how to use it</button></div>;
  return (
    <section className="steps" aria-label="How to use it">
      <div className="steps-head"><h2>How to use it, every month</h2><span className="muted small-note">{loaded ? `${accounts} account${accounts === 1 ? "" : "s"} loaded` : "five steps, a few minutes"}</span><button className="btn link" onClick={() => setHidden(true)}>Hide</button></div>
      <ol>
        {steps.map((x, i) => (
          <li key={i} className={x.done ? "done" : i === current ? "now" : ""} aria-current={i === current ? "step" : undefined}>
            <span className="stepno">{x.done ? "✓" : i + 1}</span>
            <div><strong>{x.title}</strong><p>{x.body}</p></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** One currency: its rate for all months, and (opened with "by month") a rate per month. */
function RateRow({ cur, fx, setFx, rows }: { cur: string; fx: FxSetup; setFx: (f: (x: FxSetup) => FxSetup) => void; rows: Converted[] }) {
  const own = fx.monthly?.[cur] || {};
  const [open, setOpen] = useState(Object.keys(own).length > 0);
  const months = [...new Set(rows.map((t) => t.date.slice(0, 7)))].sort();
  const all = fx.rates[cur];
  return (
    <>
      <tr>
        <td><span className="tag">{cur}</span></td>
        <td>1 {cur} = <input type="number" step="0.0001" min="0" aria-label={`Rate for ${cur}, all months`} className={`rate${all || months.every((m) => own[m]) ? "" : " missing"}`} value={all ?? ""} onChange={(e) => setFx((f) => setRate(f, cur, parseFloat(e.target.value)))} /> {fx.base}
          <button className="btn link" style={{ marginLeft: 10 }} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "hide months" : "by month"}</button></td>
        <td className="num">{rows.length}</td>
      </tr>
      {open && months.map((m) => (
        <tr key={m} className="sub-row">
          <td className="muted nw">{monthLabel(m)}</td>
          <td>1 {cur} = <input type="number" step="0.0001" min="0" aria-label={`Rate for ${cur} in ${monthLabel(m)}`} className={`rate${own[m] || all ? "" : " missing"}`} placeholder={all ? String(all) : "rate"} value={own[m] ?? ""} onChange={(e) => setFx((f) => setRate(f, cur, parseFloat(e.target.value), m))} /> {fx.base} <span className="muted small-note">{own[m] ? "this month's own rate" : all ? "uses the all-months rate" : "needs a rate"}</span></td>
          <td className="num muted">{rows.filter((t) => t.date.startsWith(m)).length}</td>
        </tr>
      ))}
    </>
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

function Row({ t, base, unpriced, isNew, edit, original, accounts, rules, onSet, onRemove, onEdit }: {
  t: Converted; base: string; unpriced: boolean; isNew: boolean; edit?: RowEdit; original?: Transaction; accounts: Account[]; rules: Rule[];
  onSet: (t: Transaction, c: string, remember: boolean) => void; onRemove: (id: string) => void; onEdit: (id: string, e: RowEdit | null) => void;
}) {
  const [remember, setRemember] = useState(true);
  const [editing, setEditing] = useState(false);
  const hit = useMemo(() => categoriseOne(t, rules).rule, [t, rules]);
  const sign = t.direction === "out" ? "−" : "+";
  const was = edit && original ? `Was: ${original.date}, ${original.merchant}, ${original.direction === "out" ? "−" : "+"}${money(original.amount, t.originalCurrency)}` : "";
  if (editing) return <tr className="editing"><td colSpan={7}><EditRow t={t} accounts={accounts} edited={!!edit} onSave={(e) => { onEdit(t.id, { ...edit, ...e }); setEditing(false); }} onUndo={() => { onEdit(t.id, null); setEditing(false); }} onCancel={() => setEditing(false)} /></td></tr>;
  return (
    <tr className={unpriced ? "unpriced" : undefined}>
      <td className="nw">{t.date}</td>
      <td className="muted" style={{ fontSize: 12 }}>{t.account}</td>
      <td title={t.description}>{t.merchant}{t.isTransfer && <span className="tag tr">transfer</span>}{t.id.startsWith("manual-") ? <span className="tag">added</span> : null}{edit && <span className="tag" title={was}>edited</span>}{isNew && <span className="tag new">new</span>}</td>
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
      <td className="nw">
        <button className="btn icon" title="Edit this row" aria-label={`Edit ${t.merchant} on ${t.date}`} onClick={() => setEditing(true)}>✎</button>
        <button className="btn icon" title="Remove this row" aria-label={`Remove ${t.merchant} on ${t.date}`} onClick={() => onRemove(t.id)}>×</button>
      </td>
    </tr>
  );
}

/** Edit one row in place. The bank's original stays underneath, so "undo edit" puts it back. */
function EditRow({ t, accounts, edited, onSave, onUndo, onCancel }: { t: Converted; accounts: Account[]; edited: boolean; onSave: (e: RowEdit) => void; onUndo: () => void; onCancel: () => void }) {
  const [date, setDate] = useState(t.date);
  const [merchant, setMerchant] = useState(t.merchant);
  const [amount, setAmount] = useState(String(t.originalAmount));
  const [direction, setDirection] = useState<Direction>(t.direction);
  const [source, setSource] = useState(t.source);
  const [error, setError] = useState("");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = makeRowEdit({
      date: date !== t.date ? date : undefined, merchant: merchant !== t.merchant ? merchant : undefined,
      amount: amount !== String(t.originalAmount) ? amount : undefined, direction: direction !== t.direction ? direction : undefined,
      source: source !== t.source ? source : undefined,
    });
    if (!r.ok) { setError(r.error); return; }
    onSave(r.edit);
  }
  return (
    <form className="addrow" onSubmit={submit} aria-label={`Edit ${t.merchant}`}>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
      <input type="text" value={merchant} onChange={(e) => setMerchant(e.target.value)} aria-label="Merchant" />
      <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)} aria-label="In or out"><option value="out">Out</option><option value="in">In</option></select>
      <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 100 }} aria-label={`Amount in ${t.originalCurrency}`} /> <span className="muted" style={{ fontSize: 12 }}>{t.originalCurrency}</span>
      <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Account">
        {accounts.map((a) => <option key={a.source} value={a.source}>{a.name}{accounts.filter((x) => x.name === a.name).length > 1 ? ` (${a.source})` : ""}</option>)}
      </select>
      <button className="btn primary" type="submit">Save row</button>
      <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      {edited && <button className="btn link" type="button" onClick={onUndo}>undo edit (back to the bank's version)</button>}
      {error && <span className="warn" style={{ fontSize: 13 }}>{error}</span>}
    </form>
  );
}
