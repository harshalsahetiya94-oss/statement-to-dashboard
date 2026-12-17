/**
 * report.ts — the offline dashboard: one .html file with the data inside.
 *
 * The file needs no internet and no install: styles, charts (drawn here as
 * SVG) and a small script for the transactions table are all inline, and the
 * rows travel inside the file as JSON. Open it in any browser, email it, or
 * keep it with the month's paperwork.
 *
 * It holds the person's own transactions, so the page says so at the top.
 */
import type { Transaction } from "./parse";
import { byCategory, recurring } from "./analyse.js";
import { trend, accountTotals, monthlyByAccount, type Converted } from "./money.js";
import { scriptJson, type Book } from "./book.js";

type Row = Transaction & { account?: string; originalAmount?: number; originalCurrency?: string };

export interface ReportOptions {
  /** The currency every amount is in. */
  base: string;
  /** Rates used, 1 unit = rate × base. Shown so the reader can check them. */
  rates?: Record<string, number>;
  /** Rates set for single months: monthly[currency]["2026-09"]. */
  monthly?: Record<string, Record<string, number>>;
  /** ISO timestamp for "saved on"; defaults to now. */
  generatedAt?: string;
  /** Everything needed to carry on next month. Travels inside the file; see book.ts. */
  book?: Book;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-05" → "May 2026". Anything else comes back unchanged. */
export function monthLabel(m: string, short = false): string {
  const x = /^(\d{4})-(\d{2})$/.exec(m);
  if (!x || +x[2] < 1 || +x[2] > 12) return m;
  return `${MONTHS[+x[2] - 1]} ${short ? x[1].slice(2) : x[1]}`;
}

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmt(n: number): string {
  const s = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (n < 0 ? "−" : "") + s;
}

/** Round a step to 1, 2 or 5 × a power of ten, for chart gridlines. */
function niceStep(range: number): number {
  if (!(range > 0)) return 1;
  const raw = range / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

function trendSvg(rows: ReturnType<typeof trend>, base: string): string {
  if (!rows.length) return `<p class="empty">No months to show.</p>`;
  const W = 960, H = 300, L = 70, R = 16, T = 16, B = 40;
  const hi = Math.max(0, ...rows.flatMap((r) => [r.in, r.out, r.cumulative]));
  const lo = Math.min(0, ...rows.map((r) => r.cumulative));
  const step = niceStep(hi - lo);
  const top = Math.ceil(hi / step) * step || step, bottom = Math.floor(lo / step) * step;
  const y = (v: number) => T + (H - T - B) * (1 - (v - bottom) / (top - bottom));
  const band = (W - L - R) / rows.length, bw = Math.min(34, band * 0.3);
  const parts: string[] = [];
  for (let v = bottom; v <= top + 1e-9; v += step) {
    parts.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/>`);
    parts.push(`<text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="tick">${fmt(v).replace(/\.00$/, "")}</text>`);
  }
  parts.push(`<text x="14" y="${(T + (H - T - B) / 2).toFixed(1)}" class="tick" transform="rotate(-90 14 ${(T + (H - T - B) / 2).toFixed(1)})" text-anchor="middle">${escapeHtml(base)}</text>`);
  const pts: string[] = [];
  rows.forEach((r, i) => {
    const cx = L + band * i + band / 2;
    parts.push(`<rect x="${(cx - bw - 2).toFixed(1)}" y="${y(r.in).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(r.in)).toFixed(1)}" rx="3" class="bin"><title>${monthLabel(r.month)}: money in ${base} ${fmt(r.in)}</title></rect>`);
    parts.push(`<rect x="${(cx + 2).toFixed(1)}" y="${y(r.out).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(r.out)).toFixed(1)}" rx="3" class="bout"><title>${monthLabel(r.month)}: money out ${base} ${fmt(r.out)}</title></rect>`);
    parts.push(`<text x="${cx.toFixed(1)}" y="${H - 14}" text-anchor="middle" class="tick">${monthLabel(r.month, true)}</text>`);
    pts.push(`${cx.toFixed(1)},${y(r.cumulative).toFixed(1)}`);
  });
  parts.push(`<polyline points="${pts.join(" ")}" class="net"/>`);
  rows.forEach((r, i) => parts.push(`<circle cx="${(L + band * i + band / 2).toFixed(1)}" cy="${y(r.cumulative).toFixed(1)}" r="3.5" class="dot"><title>${monthLabel(r.month)}: running net ${base} ${fmt(r.cumulative)}</title></circle>`));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Money in and out by month, with running net, in ${escapeHtml(base)}">${parts.join("")}</svg>
<div class="legend"><span><i class="k in"></i>Money in</span><span><i class="k out"></i>Money out</span><span><i class="k net"></i>Running net (in minus out, added up month by month)</span></div>`;
}

export function toOfflineHtml(txs: Row[], opts: ReportOptions): string {
  const base = opts.base.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "XXX";
  const rows: Converted[] = txs.map((t) => ({ ...t, account: t.account || t.source, originalAmount: t.originalAmount ?? t.amount, originalCurrency: t.originalCurrency || t.currency || base }));
  const when = opts.generatedAt || new Date().toISOString();
  const months = trend(rows);
  const accounts = accountTotals(rows);
  const grid = monthlyByAccount(rows);
  const cats = byCategory(rows);
  const recur = recurring(rows);
  const totalIn = months.reduce((s, m) => s + m.in, 0), totalOut = months.reduce((s, m) => s + m.out, 0);
  const transfers = rows.filter((t) => t.isTransfer).length;
  const span = months.length ? `${monthLabel(months[0].month)} to ${monthLabel(months[months.length - 1].month)}` : "no dates";
  const rates = Object.entries(opts.rates || {}).filter(([c, r]) => c !== base && r > 0 && rows.some((t) => t.originalCurrency === c));
  const monthRates: [string, string, number][] = Object.entries(opts.monthly || {}).flatMap(([c, ms]) => Object.entries(ms).filter(([, r]) => r > 0).map(([m, r]) => [c, m, r] as [string, string, number])).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
  const maxCat = cats[0]?.total || 1;

  const data = rows.map((t) => ({
    d: t.date, a: t.account, m: t.merchant, c: t.category || "", dir: t.direction, amt: t.amount,
    oa: t.originalAmount, oc: t.originalCurrency, tr: t.isTransfer ? 1 : 0, desc: t.description,
  }));
  // Safe inside <script>: no "<" can close the tag early.
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

  const card = (k: string, v: string, note: string, cls = "") => `<div class="card"><div class="k">${k}</div><div class="v ${cls}">${v}</div><div class="note">${note}</div></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dashboard · ${escapeHtml(span)} · Statement to Dashboard</title>
<meta name="robots" content="noindex">
<style>
:root{--bg:#07090f;--card:#0e1628;--line:#1c2740;--ink:#e6ebf5;--muted:#8a97b2;--in:#5b8def;--out:#f5a524;color-scheme:dark;font-family:-apple-system,"Segoe UI",Inter,Roboto,Helvetica,Arial,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink)}
.wrap{max-width:1120px;margin:0 auto;padding:28px 20px 60px}
header{display:flex;gap:16px;align-items:center;margin-bottom:6px}header svg{width:44px;height:44px;flex:none}
h1{font-size:24px;margin:0}h2{font-size:16px;margin:0 0 4px}.sub{color:var(--muted);font-size:14px;margin:2px 0 0}
.explain{color:var(--muted);font-size:13px;margin:0 0 12px}
.private{border:1px solid #3a2f12;background:#1a160b;color:#f3d79b;border-radius:10px;padding:10px 14px;font-size:13px;margin:14px 0 18px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px}
.card,.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.panel{margin-bottom:14px;overflow-x:auto}
.card .k{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}.card .v{font-size:22px;font-weight:650;margin:4px 0 2px;font-variant-numeric:tabular-nums}.card .note{font-size:12px;color:var(--muted)}
.in{color:var(--in)}.out{color:var(--out)}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.05em;font-weight:600}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
tfoot td{color:var(--muted);border-bottom:none}td.wrap{white-space:normal}
svg .grid{stroke:var(--line)}svg .tick{fill:var(--muted);font-size:12px}svg .bin{fill:var(--in)}svg .bout{fill:var(--out)}svg .net{fill:none;stroke:var(--ink);stroke-width:2}svg .dot{fill:var(--ink)}
.legend{display:flex;gap:18px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-top:6px}.k.in,.k.out,.k.net{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}.k.in{background:var(--in)}.k.out{background:var(--out)}.k.net{background:var(--ink);height:2px;vertical-align:3px}
.bar{display:flex;align-items:center;gap:10px}.bar .track{flex:1;background:#0a1120;border-radius:4px;height:12px;min-width:80px}.bar .fill{background:var(--in);height:12px;border-radius:4px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;font-size:13px}
input,select,button{font:inherit;font-size:13px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:#0a1120;color:var(--ink)}button{cursor:pointer}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;background:#16254a;color:#b7c9f2;margin-left:6px}
.empty{color:var(--muted);font-size:13px}footer{margin-top:24px;color:var(--muted);font-size:12px}
@media print{body{background:#fff;color:#000}.card,.panel{border-color:#ccc;background:#fff}.toolbar,.private{display:none}}
</style></head><body><div class="wrap">
<header>
<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#0e1628" stroke="#1c2740"/><rect x="11" y="18" width="18" height="3.5" rx="1.75" fill="#8a97b2"/><rect x="11" y="26" width="14" height="3.5" rx="1.75" fill="#8a97b2"/><rect x="11" y="34" width="18" height="3.5" rx="1.75" fill="#8a97b2"/><rect x="11" y="42" width="11" height="3.5" rx="1.75" fill="#8a97b2"/><rect x="35" y="34" width="5.5" height="12" rx="1.5" fill="#5b8def"/><rect x="43" y="26" width="5.5" height="20" rx="1.5" fill="#5b8def"/><rect x="51" y="16" width="5.5" height="30" rx="1.5" fill="#f5a524"/></svg>
<div><h1>Money in and out, ${escapeHtml(span)}</h1>
<p class="sub">${accounts.length} account${accounts.length === 1 ? "" : "s"} · ${rows.length} transactions · every amount in <strong>${escapeHtml(base)}</strong> · saved ${escapeHtml(when.slice(0, 10))}</p></div>
</header>
<div class="private">This file contains the transactions it shows. It works offline and sends nothing anywhere. Share it only with people you would show your statements to.${opts.book ? " <br><strong>Next month:</strong> open Statement to Dashboard, drop this file in, then add the new statements. It carries on from here." : ""}</div>

<div class="cards">
${card(`Money in (${escapeHtml(base)})`, fmt(totalIn), "All accounts, transfers between them left out", "in")}
${card(`Money out (${escapeHtml(base)})`, fmt(totalOut), "All accounts, transfers between them left out", "out")}
${card(`Net (${escapeHtml(base)})`, fmt(totalIn - totalOut), "Money in minus money out")}
${card("Months", String(months.length), escapeHtml(span))}
${card("Transfers", String(transfers), "Moves between your own accounts")}
</div>

<div class="panel"><h2>Money in and out, month by month</h2>
<p class="explain">Bars: money in and money out each month, all accounts together, in ${escapeHtml(base)}. Line: the running net, added up from the first month. Hover a bar for the figure.</p>
${trendSvg(months, base)}</div>

<div class="panel"><h2>Each account, month by month</h2>
<p class="explain">How much each account went up (positive) or down (negative) in the month, in ${escapeHtml(base)}. Transfers between your own accounts count here, because they move money from one account to another.</p>
<table><thead><tr><th>Month</th>${grid.accounts.map((a) => `<th class="num">${escapeHtml(a)}</th>`).join("")}<th class="num">All accounts</th></tr></thead>
<tbody>${grid.rows.map((r) => `<tr><td>${monthLabel(r.month)}</td>${grid.accounts.map((a) => `<td class="num ${r.byAccount[a] < 0 ? "out" : ""}">${fmt(r.byAccount[a])}</td>`).join("")}<td class="num"><strong>${fmt(r.total)}</strong></td></tr>`).join("")}</tbody>
<tfoot><tr><td>Total in</td>${grid.accounts.map((a) => `<td class="num">${fmt(accounts.find((x) => x.account === a)?.in ?? 0)}</td>`).join("")}<td class="num">${fmt(accounts.reduce((s, x) => s + x.in, 0))}</td></tr>
<tr><td>Total out</td>${grid.accounts.map((a) => `<td class="num">${fmt(accounts.find((x) => x.account === a)?.out ?? 0)}</td>`).join("")}<td class="num">${fmt(accounts.reduce((s, x) => s + x.out, 0))}</td></tr>
<tr><td>Original currency</td>${grid.accounts.map((a) => `<td class="num">${escapeHtml(accounts.find((x) => x.account === a)?.currencies.join(", ") ?? "")}</td>`).join("")}<td></td></tr></tfoot></table>
${rates.length || monthRates.length ? `<p class="explain" style="margin-top:10px">Rates used: ${[...rates.map(([c, r]) => `1 ${escapeHtml(c)} = ${r} ${escapeHtml(base)}`), ...monthRates.map(([c, m, r]) => `${escapeHtml(monthLabel(m))}: 1 ${escapeHtml(c)} = ${r} ${escapeHtml(base)}`)].join(" · ")}. Set by hand when this file was saved.</p>` : ""}</div>

<div class="panel"><h2>Where the money went</h2>
<p class="explain">Spending by category across all accounts, in ${escapeHtml(base)}. Share is the part of all spending.</p>
${cats.length ? `<table><thead><tr><th>Category</th><th style="width:45%"></th><th class="num">Spend</th><th class="num">Share</th><th class="num">Payments</th></tr></thead><tbody>
${cats.map((c) => `<tr><td>${escapeHtml(c.category)}</td><td><div class="bar"><div class="track"><div class="fill" style="width:${Math.max(1, (c.total / maxCat) * 100).toFixed(1)}%"></div></div></div></td><td class="num">${fmt(c.total)}</td><td class="num">${c.share.toFixed(1)}%</td><td class="num">${c.count}</td></tr>`).join("")}
</tbody></table>` : `<p class="empty">No spending in these files.</p>`}</div>

<div class="panel"><h2>Recurring payments</h2>
<p class="explain">The same merchant, a steady amount, at a steady weekly, monthly or yearly rhythm. "Per year" is the typical amount times the times a year it is paid.</p>
${recur.length ? `<table><thead><tr><th>Merchant</th><th>Category</th><th>Every</th><th class="num">Typical amount</th><th class="num">Per year</th><th>Next expected</th></tr></thead><tbody>
${recur.map((r) => `<tr><td>${escapeHtml(r.merchant)}</td><td>${escapeHtml(r.category || "Uncategorised")}</td><td>${r.cadence === "weekly" ? "Week" : r.cadence === "monthly" ? "Month" : "Year"}</td><td class="num">${fmt(r.amount)}</td><td class="num">${fmt(r.annualised)}</td><td>${r.nextExpected}</td></tr>`).join("")}
</tbody></table>` : `<p class="empty">Nothing recurring found. Three or more months of statements make this useful.</p>`}</div>

<div class="panel"><h2>Transactions</h2>
<p class="explain">Every row in this file. Amounts are in ${escapeHtml(base)}; "Original" shows the amount in the account's own currency when it differs. Use the boxes to narrow the list; the totals follow what is shown.</p>
<div class="toolbar">
<input id="q" type="search" placeholder="Search merchant or description" aria-label="Search">
<select id="acct" aria-label="Account"><option value="">All accounts</option></select>
<select id="cat" aria-label="Category"><option value="">All categories</option></select>
<select id="dir" aria-label="In or out"><option value="">In and out</option><option value="in">Money in</option><option value="out">Money out</option></select>
<select id="mon" aria-label="Month"><option value="">All months</option></select>
<span id="count" class="empty"></span>
<button id="csv" type="button">Download these rows as CSV</button>
</div>
<table><thead><tr><th>Date</th><th>Account</th><th>Merchant</th><th>Category</th><th>In / out</th><th class="num">Amount (${escapeHtml(base)})</th><th class="num">Original</th></tr></thead><tbody id="rows"></tbody></table>
<noscript><p class="empty">Turn on JavaScript to list the transactions. The data is also inside this file as JSON.</p></noscript>
</div>

<footer>Made with Statement to Dashboard, which runs in the browser and uploads nothing. github.com/harshalsahetiya94-oss/statement-to-dashboard</footer>
</div>
<script type="application/json" id="std-data">${json}</script>${opts.book ? `\n<script type="application/json" id="std-book">${scriptJson(opts.book)}</script>` : ""}
<script>
(function(){
var D=JSON.parse(document.getElementById("std-data").textContent);
var $=function(id){return document.getElementById(id)};
var MN=${JSON.stringify(MONTHS)};
function ml(m){var p=m.split("-");return MN[+p[1]-1]+" "+p[0]}
function f(n){var s=Math.abs(n).toFixed(2).replace(/\\B(?=(\\d{3})+(?!\\d))/g,",");return (n<0?"\\u2212":"")+s}
function fill(sel,vals,label){vals.forEach(function(v){var o=document.createElement("option");o.value=v;o.textContent=label?label(v):v;sel.appendChild(o)})}
function uniq(k){return D.map(function(r){return r[k]}).filter(function(v,i,a){return v&&a.indexOf(v)===i}).sort()}
fill($("acct"),uniq("a"));fill($("cat"),uniq("c"));
fill($("mon"),D.map(function(r){return r.d.slice(0,7)}).filter(function(v,i,a){return a.indexOf(v)===i}).sort(),ml);
var shown=[];
function td(text,cls){var c=document.createElement("td");c.textContent=text;if(cls)c.className=cls;return c}
function render(){
 var q=$("q").value.trim().toLowerCase(),a=$("acct").value,c=$("cat").value,d=$("dir").value,m=$("mon").value;
 shown=D.filter(function(r){return(!a||r.a===a)&&(!c||r.c===c)&&(!d||r.dir===d)&&(!m||r.d.indexOf(m)===0)&&(!q||(r.m+" "+r.desc+" "+r.c).toLowerCase().indexOf(q)>=0)})
  .sort(function(x,y){return x.d<y.d?1:x.d>y.d?-1:0});
 var tb=$("rows");tb.textContent="";var tin=0,tout=0;
 shown.forEach(function(r){
  if(!r.tr){if(r.dir==="in")tin+=r.amt;else tout+=r.amt}
  var tr=document.createElement("tr");
  tr.appendChild(td(r.d));tr.appendChild(td(r.a));
  var mc=td(r.m);mc.title=r.desc;if(r.tr){var t=document.createElement("span");t.className="tag";t.textContent="transfer";mc.appendChild(t)}tr.appendChild(mc);
  tr.appendChild(td(r.c||"Uncategorised"));tr.appendChild(td(r.dir==="in"?"In":"Out"));
  tr.appendChild(td((r.dir==="in"?"+":"\\u2212")+f(r.amt),"num "+r.dir));
  tr.appendChild(td(r.oc!==${JSON.stringify(base)}?r.oc+" "+f(r.oa):"","num"));
  tb.appendChild(tr)});
 $("count").textContent=shown.length+" of "+D.length+" rows \\u00b7 in "+f(tin)+" \\u00b7 out "+f(tout)+" (transfers left out of these totals)";
}
["q","acct","cat","dir","mon"].forEach(function(id){$(id).addEventListener("input",render);$(id).addEventListener("change",render)});
$("csv").addEventListener("click",function(){
 function cell(v){v=String(v==null?"":v);if(/^[=+\\-@\\t\\r]/.test(v))v="'"+v;return /[",\\n\\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
 var lines=[["date","account","merchant","category","direction","amount_${base.toLowerCase()}","original_amount","original_currency","transfer","description"].join(",")];
 shown.forEach(function(r){lines.push([r.d,r.a,r.m,r.c||"Uncategorised",r.dir,r.amt.toFixed(2),r.oa.toFixed(2),r.oc,r.tr?"yes":"no",r.desc].map(cell).join(","))});
 var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([lines.join("\\n")+"\\n"],{type:"text/csv"}));a.download="transactions.csv";a.click();
});
render();
})();
</script></body></html>`;
}
