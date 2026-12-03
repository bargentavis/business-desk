/// <reference types="vite/client" />
import "./styles.css";
import type { Api } from "../shared/api";
import type { InvoiceRead } from "../shared/invoice";
import { COLLS, EXPENSE_CATS, IMPORTANT, INCOME_CATS, S, TONE, type Coll, type Field, type Row, type Settings, type Store } from "../shared/schema";
import {
  addLogLine, clientFolder, clientProgress, comingUp, daysUntil, fmtDate, ISO, isoToday, kr, linked, matches, missing, num, overdue, parseAmount,
  sales12, searchAll, sortRows, totals, years, moneyCsv, type Totals
} from "../shared/logic";

declare global { interface Window { api?: Api } }

type View = "overview" | Coll | "settings" | "client";
type Kid = Node | string | null | undefined | false | Kid[];

// ---------- DOM helper: text always goes in as text nodes, never as HTML ----------
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Record<string, unknown> | null, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = String(v);
    else if (k === "text") e.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  const add = (list: Kid[]) => { for (const c of list) { if (c == null || c === false) continue; if (Array.isArray(c)) add(c); else e.append(c); } };
  add(kids);
  return e;
}

const GROUPS: [string, View[]][] = [
  ["Today", ["overview", "inbox"]], ["Sales", ["customers", "orders", "mails", "reviews"]],
  ["Money", ["money", "equipment"]], ["Web", ["sites", "domains"]]
];
const MAIN_LABEL: Record<Coll, string> = {
  inbox: "To-do", customers: "Company", orders: "Order", money: "Entry", equipment: "Item",
  domains: "Domain", sites: "Site", mails: "To", reviews: "Customer"
};
const label = (v: View) => (v === "overview" ? "Overview" : v === "settings" ? "Settings" : v === "client" ? "Customer" : S[v].label);
const today = () => isoToday();
const blank = (v: unknown) => v === "" || v == null;
const isHttps = (v: unknown) => typeof v === "string" && /^https:\/\/[^\s]+$/.test(v);

// ---------- state ----------
const api = window.api;
let store: Store;
let dataDir = "";
let view: View = "overview";
let clientId = ""; // the customer shown when view is "client"
let query = "";
let year = today().slice(0, 4);
let showDone = false;
let navOpen = false;
interface PanelState { c: Coll; id: string | null; mode: "view" | "edit"; draft?: Row; dirty: boolean; escArmed: boolean; paidPrompt?: boolean; error?: string }
let panel: PanelState | null = null;
const trash: { c: Coll; row: Row; index: number }[] = []; // undo list, lives until the app closes
let warning = "";
let saveState: "saved" | "saving" | "error" = "saved";
let saveError = "";
let pendingImport: { store: Store; path: string; armed: boolean } | null = null;
let settingsNote = "";

// ---------- page skeleton ----------
const app = document.getElementById("app")!;
const side = h("aside", { class: "side" });
const mainEl = h("main", { class: "main", id: "main" });
const panelEl = h("aside", { class: "panel", "aria-label": "Details", hidden: true });
const toastEl = h("div", { class: "toast", role: "status", "aria-live": "polite", hidden: true });
const qs = h("dialog", { class: "qs", "aria-label": "Search everything" });
const inv = h("dialog", { class: "qs inv", "aria-labelledby": "inv-title" });
app.append(side, mainEl, panelEl);
document.body.append(toastEl, qs, inv);

// ---------- saving ----------
// Saves and outside-change checks run one at a time, so a save never races a check (that could drop Claude's additions).
let chain: Promise<unknown> = Promise.resolve();
const serial = (fn: () => Promise<void>) => { chain = chain.then(fn, fn); };
let saveQueued = false;
function persist() {
  if (saveQueued) return; // the queued save sends the newest data anyway
  saveQueued = true;
  serial(async () => {
    saveQueued = false;
    saveState = "saving"; renderStatus();
    const r = await api!.save(store);
    if (r.ok) { saveState = "saved"; saveError = ""; if (r.warning) warning = r.warning; if (r.merged) takeOutside(r.merged); }
    else { saveState = "error"; saveError = r.error; }
    renderStatus();
    if (saveState === "error" || warning) renderMain();
  });
}
function checkOutside() {
  serial(async () => {
    if (saveQueued) return; // that save merges outside additions itself
    const next = await api!.checkExternal();
    if (next) takeOutside(next);
  });
}
function commit() { render(); void persist(); }

/** Records added outside the app (by Claude). Only adds, so nothing typed in the meantime is replaced. */
function takeOutside(next: Store) {
  const added = COLLS.flatMap((c) => { const have = new Set(store[c].map((r) => r.id)); return next[c].filter((r) => !have.has(r.id)).map((r) => ({ c, r })); });
  if (!added.length) return;
  for (const { c, r } of added) store[c].push(r);
  render();
  if (added.length === 1) toast(`Added from Claude: “${String(added[0].r[S[added[0].c].main] || S[added[0].c].one)}”.`, "Open", () => openRecord(added[0].c, added[0].r.id));
  else if (added.length) toast(`${added.length} items were added from Claude.`);
}

// ---------- small pieces ----------
function pill(v: string) { return h("span", { class: "pill " + (TONE[v] ?? "info"), text: v }); }

function dueBits(c: Coll, r: Row, k: string): Kid[] {
  const v = r[k];
  if (blank(v)) return [];
  const out: Kid[] = [fmtDate(v)];
  if (overdue(c, r, today())) out.push(" ", pill("Overdue"));
  else if (ISO.test(String(v)) && !(c === "inbox" && r.done)) {
    const d = daysUntil(String(v), today()), limit = c === "domains" ? 60 : 14;
    if (d === 0) out.push(" ", h("span", { class: "pill warn", text: "Today" }));
    else if (d > 0 && d <= limit) out.push(" ", h("span", { class: "pill warn", text: `in ${d} day${d === 1 ? "" : "s"}` }));
  }
  return out;
}

function toast(msg: string, actionLabel?: string, action?: () => void) {
  clearTimeout((toast as unknown as { t?: number }).t);
  toastEl.replaceChildren(h("span", { text: msg }), ...(action ? [h("button", { class: "btn", type: "button", onclick: () => { toastEl.hidden = true; action(); } }, actionLabel)] : []));
  toastEl.hidden = false;
  (toast as unknown as { t?: number }).t = window.setTimeout(() => { toastEl.hidden = true; }, action ? 10000 : 3500);
}

function header(title: string, intro: string, add?: Coll) {
  return h("header", { class: "head" },
    h("div", { class: "head-text" }, h("h1", { id: "page-title", tabindex: "-1", text: title }), intro ? h("p", { class: "intro", text: intro }) : null),
    add ? h("button", { class: "btn primary add", type: "button", id: "add-btn", onclick: () => tryOpenNew(add) }, "Add " + S[add].one) : null);
}

function card(title: string, ...kids: Kid[]) { return h("section", { class: "card" }, h("h2", { text: title }), ...kids); }

// ---------- navigation ----------
function navCount(v: View): Kid {
  if (v === "inbox") {
    const open = store.inbox.filter((m) => !m.done), urgent = open.filter((m) => m.urgency === "Urgent").length;
    if (urgent) return h("span", { class: "count hot", text: `${urgent} urgent` });
    return open.length ? h("span", { class: "count", text: String(open.length) }) : null;
  }
  if (v === "overview" || v === "settings" || v === "client") return null;
  return h("span", { class: "count", text: String(store[v].length) });
}
function navItem(v: View) {
  const here = v === view || (v === "customers" && view === "client");
  return h("button", { type: "button", class: "nav-item", "aria-current": here ? "page" : null, onclick: () => go(v) }, h("span", { text: label(v) }), navCount(v));
}
function saveText() {
  return saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved – see the message on the page" : "All changes saved";
}
function renderStatus() {
  const el = document.getElementById("save-status");
  if (el) { el.className = "save " + saveState; el.textContent = saveText(); }
}
function renderSide() {
  side.replaceChildren(
    h("div", { class: "side-top" },
      h("div", { class: "brand" }, "Business Desk", h("span", { class: "brand-sub", text: "Websites · photo · Roblox" })),
      h("button", { class: "btn menu-btn", type: "button", "aria-expanded": String(navOpen), "aria-controls": "nav", onclick: () => { navOpen = !navOpen; renderSide(); } }, navOpen ? "Close menu" : "Menu")),
    h("nav", { id: "nav", class: "nav" + (navOpen ? " open" : ""), "aria-label": "Sections" },
      GROUPS.map(([g, vs]) => h("div", { class: "group" }, h("h2", { class: "group-label", text: g }), vs.map(navItem))),
      h("div", { class: "group group-end" }, navItem("settings"),
        h("button", { class: "nav-item", type: "button", onclick: openSearch }, h("span", { text: "Search" }), h("kbd", { text: "Ctrl K" })),
        h("p", { id: "save-status", class: "save " + saveState, role: "status", text: saveText() })))
  );
}

/** Ask before throwing away typed changes. Returns true when the panel may close. */
function requestClose(): boolean {
  if (panel?.mode === "edit" && panel.dirty && !panel.escArmed) { panel.escArmed = true; renderPanel(); return false; }
  return true;
}
function go(v: View) {
  if (!requestClose()) return;
  view = v; query = ""; panel = null; navOpen = false; pendingImport = null; settingsNote = "";
  render();
  document.getElementById("page-title")?.focus();
}

// ---------- lists ----------
function rowsFor(c: Coll): Row[] {
  let rows = store[c].filter((r) => matches(r, query));
  if (c === "money") rows = rows.filter((r) => String(r.date ?? "").slice(0, 4) === year);
  const sorted = sortRows(c, rows, today());
  return c === "inbox" && showDone ? [...sorted, ...rows.filter((r) => r.done)] : sorted;
}

function emptyState(c: Coll): HTMLElement {
  if (query) return h("div", { class: "empty" }, h("p", { text: `Nothing in ${S[c].label} matches “${query}”.` }),
    h("button", { class: "btn", type: "button", onclick: () => { query = ""; renderMain(); } }, "Clear search"));
  const text = c === "money" && store.money.length ? `No entries in ${year}. ` + S.money.empty.replace(/^No entries for this year\. /, "") :
    c === "inbox" && store.inbox.length ? "Nothing waiting. Everything in the inbox is handled." : S[c].empty;
  return h("div", { class: "empty" }, h("p", { text }), h("button", { class: "btn primary", type: "button", onclick: () => tryOpenNew(c) }, "Add " + S[c].one));
}

function cellEl(c: Coll, r: Row, k: string, kind: string | undefined, lab: string) {
  const v = r[k];
  const td = h("td", { "data-label": lab, class: kind === "kr" || kind === "signed" ? "num" : kind ? "tight" : "text" });
  if (kind === "pill") { if (!blank(v)) td.append(pill(String(v))); }
  else if (kind === "kr") { if (!blank(v)) td.append(kr(v)); }
  else if (kind === "signed") td.append((r.type === "Expense" ? "− " : "+ ") + kr(v));
  else if (kind === "date") td.append(fmtDate(v));
  else if (kind === "due") td.append(...(dueBits(c, r, k) as (Node | string)[]));
  else if (kind === "stars") { if (!blank(v)) td.append(`${v} of 5`); }
  else if (kind === "progress") { const p = clientProgress(store, r); if (p.total) td.append(progressEl(p, true)); else td.classList.add("blank"); return td; }
  else if (!blank(v)) td.append(String(v));
  if (blank(v) && kind !== "signed") td.classList.add("blank");
  return td;
}

function rowEl(c: Coll, r: Row) {
  const s = S[c], sel = panel?.c === c && panel.id === r.id;
  const sub = (s.sub ?? []).map((k) => r[k]).filter((v) => !blank(v)).map(String).join(" · ");
  const miss = missing(c, r);
  const box = c === "inbox" ? h("input", { type: "checkbox", class: "check", id: "done-" + r.id, "aria-label": "Handled: " + String(r.title ?? "") }) : null;
  if (box) {
    box.checked = !!r.done;
    box.addEventListener("change", () => {
      r.done = box.checked; commit();
      toast(box.checked ? "Marked as handled." : "Moved back to open.", "Undo", () => { r.done = !box.checked; commit(); });
    });
  }
  return h("tr", { class: [sel ? "sel" : "", c === "inbox" && r.done ? "done" : ""].join(" ").trim() || null,
    onclick: (e: Event) => { if (!(e.target as HTMLElement).closest("input,button")) openRecord(c, r.id); } },
    // the flex box sits inside the cell: a flex <td> stops being a table cell and its border no longer lines up
    h("td", { class: "main-cell" }, h("div", { class: "main-flex" }, box,
      h("div", { class: "main-text" },
        h("button", { type: "button", id: "row-" + r.id, class: "rowbtn", "aria-current": sel ? "true" : null, onclick: () => openRecord(c, r.id) }, String(r[s.main] || "(no name)")),
        sub ? h("span", { class: "sub" + (c === "reviews" ? " clamp" : c === "sites" ? " url" : ""), text: sub }) : null,
        miss.length ? h("span", { class: "hint", text: "Missing: " + miss.join(", ") }) : null))),
    s.cols.map((col) => cellEl(c, r, col.k, col.kind, col.label)));
}

function listEl(c: Coll): HTMLElement {
  const rows = rowsFor(c);
  if (!rows.length) return emptyState(c);
  return h("table", { class: "list" },
    h("thead", null, h("tr", null, h("th", { scope: "col", text: MAIN_LABEL[c] }),
      S[c].cols.map((col) => h("th", { scope: "col", class: col.kind === "kr" || col.kind === "signed" ? "num" : null, text: col.label })))),
    h("tbody", null, rows.map((r) => rowEl(c, r))));
}

function searchBox(c: Coll) {
  const s = h("input", { id: "search", class: "input search", type: "search", placeholder: `Search ${S[c].label.toLowerCase()}`, "aria-label": `Search ${S[c].label.toLowerCase()}`, autocomplete: "off" });
  s.value = query;
  s.addEventListener("input", () => { query = s.value; renderContent(); });
  return s;
}
function renderContent() {
  const el = document.getElementById("content");
  if (el && view !== "overview" && view !== "settings" && view !== "client") el.replaceChildren(listEl(view));
}

function viewList(c: Coll): Kid[] {
  const tools: Kid[] = [searchBox(c)];
  if (c === "inbox") {
    const n = store.inbox.filter((m) => m.done).length;
    tools.push(h("button", { class: "btn", type: "button", "aria-pressed": String(showDone), onclick: () => { showDone = !showDone; renderMain(); } }, showDone ? "Hide handled" : `Show handled (${n})`));
  }
  const out: Kid[] = [header(S[c].label, S[c].intro, c), h("div", { class: "toolbar" }, tools), h("div", { id: "content", class: "content" }, listEl(c))];
  if (c === "equipment") {
    const sum = store.equipment.reduce((a, e) => a + num(e.price), 0);
    out.push(h("p", { class: "note", text: `Recorded purchase value: ${kr(sum)}. Fill in price and purchase date for each item, since you need both if you claim any of it as a business cost.` }));
  }
  if (c === "sites") out.push(h("p", { class: "note", text: "Open a site to see its details. “Open site in browser” shows it in your normal web browser." }));
  return out;
}

// ---------- money ----------
function figures(t: Totals, y: string) {
  const res = t.inc - t.exp, s12 = sales12(store.money, today()), share = Math.min(1, s12 / 50000), pct = Math.round((s12 / 50000) * 100);
  const state = s12 >= 50000 ? pill("Over the limit") : share >= 0.8 ? h("span", { class: "pill warn", text: "Close to the limit" }) : null;
  if (state && s12 >= 50000) state.className = "pill crit";
  const meter = h("div", { class: "meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": "50000", "aria-valuenow": String(Math.round(s12)), "aria-label": "Sales in the last 12 months against the VAT limit" },
    h("i", { class: share >= 1 ? "crit" : share >= 0.8 ? "warn" : "" }));
  (meter.firstChild as HTMLElement).style.width = (share * 100).toFixed(1) + "%";
  const stat = (dt: string, dd: string, extra?: Kid, cls = "") => h("div", { class: "stat" }, h("dt", { text: dt }), h("dd", { class: cls || null, text: dd }), extra);
  return h("dl", { class: "figures" },
    stat(`Income ${y}`, kr(t.inc)), stat(`Expenses ${y}`, kr(t.exp)),
    stat(`Result ${y}`, kr(res), h("span", { class: "small", text: "income minus expenses" }), res < 0 ? "neg" : ""),
    stat("Sales, last 12 months", kr(s12), [meter, h("span", { class: "small" }, `${pct} % of the 50 000 kr VAT limit `, state)]));
}

function chart(t: Totals) {
  const NS = "http://www.w3.org/2000/svg", W = 720, H = 260, L = 92, R = 12, T = 16, B = 40;
  const s = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text != null) e.textContent = text;
    return e;
  };
  let max = 0; t.months.forEach((m) => { max = Math.max(max, m.inc, m.exp); });
  let step = max <= 0 ? 1000 : Math.pow(10, Math.floor(Math.log10(max)));
  if (max / step < 2) step /= 2;
  const top = Math.max(step, Math.ceil(max / step) * step), ph = H - T - B, pw = W - L - R, slot = pw / 12;
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Income and expenses per month. " + t.months.map((m, i) => `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][i]}: income ${kr(m.inc)}, expenses ${kr(m.exp)}`).join("; ") });
  [0, top / 2, top].forEach((v) => {
    const y = T + ph - (v / top) * ph;
    svg.append(s("line", { class: "gridline", x1: L, x2: W - R, y1: y, y2: y }), s("text", { x: L - 8, y: y + 5, "text-anchor": "end" }, kr(v).replace(/ kr$/, "")));
  });
  t.months.forEach((m, i) => {
    const x = L + i * slot, bw = Math.min(18, slot / 2 - 5), mid = x + slot / 2, hi = (m.inc / top) * ph, he = (m.exp / top) * ph;
    if (hi > 0) svg.append(s("rect", { class: "inc", x: mid - bw - 1, y: T + ph - hi, width: bw, height: hi, rx: 2 }));
    if (he > 0) svg.append(s("rect", { class: "exp", x: mid + 1, y: T + ph - he, width: bw, height: he, rx: 2 }));
    svg.append(s("text", { x: mid, y: H - 10, "text-anchor": "middle" }, ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][i]));
  });
  return h("div", null, svg, h("p", { class: "legend" }, h("span", null, h("i", { class: "key inc" }), "Income"), h("span", null, h("i", { class: "key exp" }), "Expenses")));
}

async function exportCsv() {
  const r = await api!.saveCsv(year, moneyCsv(store.money, year));
  if (!r.ok) toast("Could not save the CSV file: " + r.error);
  else if (!r.canceled) toast("Saved " + r.path);
}

function viewMoney(): Kid[] {
  const t = totals(store.money, year);
  const sel = h("select", { class: "input", id: "year", "aria-label": "Year" }, years(store.money, today()).map((y) => h("option", { value: y, text: y })));
  sel.value = year;
  sel.addEventListener("change", () => { year = sel.value; renderMain(); });
  return [
    header("Money", S.money.intro, "money"),
    h("div", { class: "toolbar" }, h("label", { class: "inline-label", for: "year" }, "Year"), sel, searchBox("money"),
      h("button", { class: "btn", type: "button", id: "invoice-btn", onclick: () => void takeInvoices(api!.chooseInvoices()) }, "Add invoice PDF…"),
      h("button", { class: "btn", type: "button", id: "csv-btn", onclick: exportCsv }, `Export ${year} as CSV`)),
    h("p", { class: "muted", text: "Tip: paste invoice PDFs with Ctrl+V or drop them on the window, on any screen. You only choose Income or Expense." }),
    figures(t, year),
    h("div", { class: "two" },
      card(`Cash flow ${year}`, chart(t)),
      card("Totals per category", t.cats.length
        ? h("table", { class: "plain" }, h("tbody", null, t.cats.map((x) => h("tr", null, h("td", null, pill(x.type)), h("td", { text: x.category }), h("td", { class: "num", text: kr(x.sum) })))))
        : h("p", { class: "muted", text: `No entries in ${year} yet.` }))),
    h("h2", { class: "section-title", text: `Entries in ${year}` }),
    h("div", { id: "content", class: "content" }, listEl("money")),
    h("div", { class: "notes" },
      h("p", { class: "note", text: "Skatteetaten says a business must register for VAT (MVA) once sales pass 50 000 kr within 12 months, that equipment costing more than 30 000 kr and lasting over three years is written off over several years, and that an expense of 10 000 kr or more must be paid electronically to be deductible." }),
      h("p", { class: "note" }, "This page is a record, not tax advice. Keep every receipt, and check your own case at ",
        h("button", { class: "linkbtn", type: "button", onclick: () => api!.openLink("https://www.skatteetaten.no/bedrift-og-organisasjon/starte-og-drive/") }, "skatteetaten.no"), "."))
  ];
}

// ---------- client page ("folder"): what is not done, what is done, money, folder on disk, log ----------
function progressEl(p: { done: number; total: number }, small = false) {
  const meter = h("div", { class: "meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": String(p.total), "aria-valuenow": String(p.done), "aria-label": "Done" }, h("i"));
  (meter.firstChild as HTMLElement).style.width = (p.total ? (p.done / p.total) * 100 : 0).toFixed(1) + "%";
  return h("div", { class: "progress" + (small ? " small" : "") }, h("span", { text: `${p.done} of ${p.total} done` }), meter);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function newForClient(c: "inbox" | "orders") {
  const cu = store.customers.find((r) => r.id === clientId);
  if (!cu || !requestClose()) return;
  openNew(c, c === "inbox" ? { about: cu.name, urgency: "Soon" } : { customer: cu.name, status: "Suggested", date: today() });
}

function folderItem(c: Coll, row: Row): HTMLElement {
  const st = S[c].cols.find((col) => col.kind === "pill"), due = S[c].cols.find((col) => col.kind === "due");
  let box: HTMLInputElement | null = null;
  if (c === "inbox") {
    const b = h("input", { type: "checkbox", class: "check", id: "fdone-" + row.id, "aria-label": "Handled: " + String(row.title ?? "") });
    b.checked = !!row.done;
    b.addEventListener("change", () => {
      row.done = b.checked; commit();
      toast(b.checked ? "Marked as handled." : "Moved back to open.", "Undo", () => { row.done = !b.checked; commit(); });
    });
    box = b;
  }
  return h("li", null, box,
    h("div", { class: "item-text" },
      h("button", { class: "linkbtn strong", type: "button", onclick: () => openHere(c, row.id) }, String(row[S[c].main] || "(no name)")),
      h("span", { class: "sub" }, cap(S[c].one),
        c === "orders" && !blank(row.price) ? " · " + kr(row.price) : null,
        c === "money" ? [" · ", fmtDate(row.date), " · ", (row.type === "Expense" ? "− " : "+ ") + kr(row.amount)] : null,
        due && !blank(row[due.k]) ? [" · ", ...dueBits(c, row, due.k)] : null)),
    st && !blank(row[st.k]) ? pill(String(row[st.k])) : null);
}

function viewClient(): Kid[] {
  const cu = store.customers.find((r) => r.id === clientId);
  if (!cu) return [header("Customer not found", "It may have been deleted."), h("button", { class: "btn", type: "button", onclick: () => go("customers") }, "Back to Customers")];
  const f = clientFolder(store, cu, today()), p = clientProgress(store, cu);
  const list = (rows: { c: Coll; row: Row }[], empty: string) => rows.length ? h("ul", { class: "items" }, rows.map((x) => folderItem(x.c, x.row))) : h("p", { class: "muted", text: empty });
  const contact = [cu.contact, cu.email, cu.phone].filter((v) => !blank(v)).map(String).join(" · ");
  const folder = String(cu.folder ?? "");

  const logInput = h("input", { id: "log-input", class: "input", type: "text", placeholder: "What happened, e.g. reviewed the site with them", "aria-label": "New log line", autocomplete: "off" });
  const addLog = () => {
    if (!logInput.value.trim()) { logInput.focus(); return; }
    cu.log = addLogLine(cu.log, logInput.value, today());
    commit();
    document.getElementById("log-input")?.focus();
  };
  logInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addLog(); } });

  const details = (["next", "status", "source", "orgnr", "notes"] as const).map((k) => S.customers.fields.find((x) => x.k === k)!)
    .filter((fl) => !blank(cu[fl.k])).map((fl) => h("div", { class: "fv" }, h("dt", { text: fl.label }), h("dd", null, valueEl(fl, cu[fl.k]))));

  return [
    h("button", { class: "linkbtn back", type: "button", id: "back-btn", onclick: () => go("customers") }, "← All customers"),
    h("header", { class: "head" },
      h("div", { class: "head-text" },
        h("h1", { id: "page-title", tabindex: "-1", text: String(cu.name || "(no name)") }),
        h("p", { class: "intro" }, blank(cu.status) ? null : pill(String(cu.status)), contact ? " " + contact : null)),
      h("div", { class: "row-btns" },
        h("button", { class: "btn primary", type: "button", id: "client-todo", onclick: () => newForClient("inbox") }, "+ To-do"),
        h("button", { class: "btn primary", type: "button", id: "client-order", onclick: () => newForClient("orders") }, "+ Order"))),
    p.total ? progressEl(p) : h("p", { class: "muted", text: "Nothing to track yet. Add a to-do or an order for this customer." }),
    h("div", { class: "two" },
      h("div", { class: "stack" },
        card(`Not done (${f.open.length})`, list(f.open, "Nothing open for this customer.")),
        f.gaps.length ? card("Missing information", h("ul", { class: "items" }, f.gaps.map((g) => h("li", null,
          h("div", { class: "item-text" },
            h("button", { class: "linkbtn strong", type: "button", onclick: () => { if (requestClose()) { startEdit(g.c, g.row); renderMain(); } } },
              g.c === "customers" ? "This customer" : `${cap(S[g.c].one)}: ${String(g.row[S[g.c].main] || "(no name)")}`),
            h("span", { class: "sub", text: "Missing: " + g.fields.join(", ") })))))) : null,
        card(`Done (${f.done.length})`, list(f.done, "Nothing finished yet."))),
      h("div", { class: "stack" },
        card("Money", h("p", { text: `In ${kr(f.income)} · Out ${kr(f.expense)}` }), f.other.some((x) => x.c === "money") ? list(f.other.filter((x) => x.c === "money"), "") : null,
          f.other.some((x) => x.c === "reviews") ? [h("h3", { class: "small-title", text: "Reviews" }), list(f.other.filter((x) => x.c === "reviews"), "")] : null),
        card("Folder on this PC",
          folder ? h("p", null, h("code", { text: folder })) : h("p", { class: "muted", text: "No folder linked. Link the folder where you keep drafts, photos and contracts for this customer." }),
          h("div", { class: "row-btns" },
            folder ? h("button", { class: "btn primary", type: "button", id: "open-folder", onclick: async () => { if (!(await api!.openClientFolder(folder))) toast("The folder could not be opened. It may have been moved or deleted."); } }, "Open folder") : null,
            h("button", { class: "btn", type: "button", id: "choose-folder", onclick: async () => { const d = await api!.chooseClientFolder(); if (d) { cu.folder = d; commit(); } } }, folder ? "Change folder" : "Link a folder"))),
        card("Log",
          h("div", { class: "log-add" }, logInput, h("button", { class: "btn", type: "button", id: "log-add", onclick: addLog }, "Add")),
          blank(cu.log) ? h("p", { class: "muted", text: "No entries yet. Each line gets today's date." }) : h("p", { class: "pre log", text: String(cu.log) })),
        card("Details", details.length ? h("dl", { class: "fields" }, details) : h("p", { class: "muted", text: "No details yet." }),
          h("div", { class: "row-btns" },
            h("button", { class: "btn", type: "button", id: "client-edit", onclick: () => { if (requestClose()) { startEdit("customers", cu); renderMain(); } } }, "Edit details"),
            h("span", { class: "spacer" }),
            deleteBtn("customers", cu, "client-delete")))))
  ];
}

// ---------- overview ----------
function viewOverview(): Kid[] {
  const y = today().slice(0, 4), t = totals(store.money, y);
  const open = sortRows("inbox", store.inbox, today());
  const soon = comingUp(store, today());
  const gaps = (Object.keys(IMPORTANT) as Coll[]).map((c) => {
    const rows = store[c].filter((r) => missing(c, r).length);
    const fields = [...new Set(rows.flatMap((r) => missing(c, r)))];
    return { c, n: rows.length, fields };
  }).filter((g) => g.n);
  const stages = (S.customers.order ?? []).map((st) => [st, store.customers.filter((c) => c.status === st).length] as const).filter((p) => p[1]);
  const sum = (sts: string[]) => store.orders.filter((o) => sts.includes(String(o.status)));
  const agreed = sum(["Agreed", "In progress", "Delivered", "Invoiced"]), offered = sum(["Suggested", "Quoted"]);
  const total = (os: Row[]) => kr(os.reduce((a, o) => a + num(o.price), 0));

  return [
    header("Overview", "Where the business stands today.", "inbox"),
    figures(t, y),
    h("div", { class: "two" },
      card("Needs attention",
        open.length ? h("ul", { class: "items" }, open.slice(0, 6).map((m) => h("li", null,
          pill(String(m.urgency || "Info")),
          h("div", { class: "item-text" },
            h("button", { class: "linkbtn strong", type: "button", onclick: () => openRecord("inbox", m.id) }, String(m.title || "(no title)")),
            h("span", { class: "sub" }, [m.kind, m.about].filter((v) => !blank(v)).join(" · "), m.due ? [" · Due ", ...dueBits("inbox", m, "due")] : null))))) :
          h("p", { class: "muted", text: "Nothing waiting." }),
        open.length > 6 ? h("button", { class: "btn", type: "button", onclick: () => go("inbox") }, `See all ${open.length} in Inbox`) : null),
      h("div", { class: "stack" },
        card("Coming up",
          soon.length ? h("ul", { class: "items" }, soon.slice(0, 8).map((x) => h("li", null,
            h("div", { class: "item-text" },
              h("button", { class: "linkbtn strong", type: "button", onclick: () => openRecord(x.c, x.id) }, x.text),
              h("span", { class: "sub" }, fmtDate(x.when), daysUntil(x.when, today()) < 0 ? [" ", pill("Overdue")] : null))))) :
            h("p", { class: "muted", text: "No dates in the coming weeks." })),
        gaps.length ? card("Missing information", h("ul", { class: "items" }, gaps.map((g) => h("li", null,
          h("button", { class: "linkbtn strong", type: "button", onclick: () => go(g.c) },
            `${S[g.c].label}: ${g.n} ${g.n === 1 ? S[g.c].one : S[g.c].one + "s"} without ${g.fields.join(" or ")}`))))) : null,
        card("Customers and orders",
          stages.length ? h("ul", { class: "pipeline" }, stages.map(([st, n]) => h("li", null, pill(st), h("span", { text: String(n) })))) : h("p", { class: "muted", text: "No customers yet." }),
          h("p", { text: agreed.length ? `${agreed.length} order${agreed.length === 1 ? "" : "s"} agreed but not paid, worth ${total(agreed)}.` : "No agreed orders waiting for payment." }),
          offered.length ? h("p", { text: `${offered.length} order${offered.length === 1 ? "" : "s"} suggested or quoted, worth ${total(offered)}.` }) : null)))
  ];
}

// ---------- settings ----------
function viewSettings(): Kid[] {
  const radios = (["system", "light", "dark"] as const).map((th) => {
    const r = h("input", { type: "radio", name: "theme", id: "theme-" + th, value: th });
    r.checked = store.settings.theme === th;
    r.addEventListener("change", () => { store.settings.theme = th; applyTheme(); commit(); });
    return h("label", { class: "radio", for: "theme-" + th }, r, th === "system" ? "Follow Windows" : th === "light" ? "Light" : "Dark");
  });
  const counts = (s: Store) => COLLS.map((c) => `${s[c].length} ${S[c].label.toLowerCase()}`).join(", ");
  return [
    header("Settings", "Appearance, where your data is kept, backups, import and export."),
    h("div", { class: "settings" },
      card("Appearance", h("fieldset", { class: "radios" }, h("legend", { class: "sr-only", text: "Theme" }), radios)),
      card("Your data",
        h("p", null, "Everything is stored on this computer in one file: ", h("code", { text: dataDir + "\\data.json" })),
        h("p", { class: "muted", text: "A dated copy is saved in the backups folder next to it once a day. The newest 14 are kept." }),
        h("button", { class: "btn", type: "button", onclick: () => api!.showDataFolder() }, "Show data folder")),
      card("Extra backup folder",
        h("p", { class: "muted", text: "The app folder is not synced anywhere. Choose a folder inside OneDrive to also keep the daily copies off this computer." }),
        h("p", null, store.settings.backupDir ? ["Extra copies go to ", h("code", { text: store.settings.backupDir })] : "No extra folder chosen."),
        h("div", { class: "row-btns" },
          h("button", { class: "btn", type: "button", onclick: async () => { const d = await api!.chooseFolder(); if (d) { store.settings.backupDir = d; commit(); toast("Extra backups will go to " + d); } } }, store.settings.backupDir ? "Change folder" : "Choose folder"),
          store.settings.backupDir ? h("button", { class: "btn", type: "button", onclick: () => { store.settings.backupDir = ""; commit(); } }, "Stop extra backups") : null)),
      card("Export and import",
        h("p", { class: "muted", text: "Export saves all sections to one JSON file. Import reads such a file (or the original seed.json) and replaces everything in the app." }),
        h("div", { class: "row-btns" },
          h("button", { class: "btn", type: "button", id: "export-btn", onclick: async () => {
            const r = await api!.exportJson(store);
            settingsNote = !r.ok ? "Could not export: " + r.error : r.canceled ? "" : "Exported to " + r.path;
            renderMain();
          } }, "Export all data (JSON)"),
          h("button", { class: "btn", type: "button", id: "import-btn", onclick: async () => {
            const r = await api!.importJson();
            if (!r.ok) { settingsNote = "Could not import: " + r.error; pendingImport = null; }
            else if (r.store) { pendingImport = { store: r.store, path: r.path ?? "", armed: false }; settingsNote = ""; }
            renderMain();
          } }, "Import from JSON…")),
        pendingImport ? h("div", { class: "callout" },
          h("p", null, "The file ", h("code", { text: pendingImport.path }), ` has ${counts(pendingImport.store)}.`),
          h("p", { text: `Importing replaces what is in the app now (${counts(store)}). Export first if you want to keep a copy of the current data.` }),
          h("div", { class: "row-btns" },
            h("button", { class: "btn danger" + (pendingImport.armed ? " armed" : ""), type: "button", id: "import-confirm", onclick: () => {
              if (!pendingImport) return;
              if (!pendingImport.armed) { pendingImport.armed = true; renderMain(); document.getElementById("import-confirm")?.focus(); return; }
              const keep = store.settings;
              store = { ...pendingImport.store, settings: keep };
              pendingImport = null; panel = null; settingsNote = "Import done.";
              commit();
            } }, pendingImport.armed ? "Click again to replace all data" : "Replace all data"),
            h("button", { class: "btn", type: "button", onclick: () => { pendingImport = null; renderMain(); } }, "Cancel"))) : null,
        settingsNote ? h("p", { role: "status", text: settingsNote }) : null),
      card("Recently deleted",
        h("p", { class: "muted", text: "Deleted items can be restored until the app is closed." }),
        trash.length ? h("ul", { class: "items" }, trash.map((t) => h("li", null,
          h("div", { class: "item-text" }, h("strong", { text: String(t.row[S[t.c].main] || "(no name)") }), h("span", { class: "sub", text: S[t.c].label })),
          h("button", { class: "btn", type: "button", onclick: () => restore(t) }, "Restore")))) : h("p", { text: "Nothing deleted in this session." })),
      card("Keyboard",
        h("dl", { class: "keys" },
          h("dt", null, h("kbd", { text: "Ctrl K" })), h("dd", { text: "Search everything" }),
          h("dt", null, h("kbd", { text: "N" })), h("dd", { text: "Add a new item on the current screen" }),
          h("dt", null, h("kbd", { text: "Esc" })), h("dd", { text: "Close the search or the detail panel" }))))
  ];
}

// ---------- detail panel ----------
function valueEl(f: Field, v: unknown): Kid {
  if (f.type === "check") return v ? "Yes" : "No";
  if (blank(v)) return h("span", { class: "notset", text: "Not set" });
  if (f.type === "select" && TONE[String(v)]) return pill(String(v));
  if (f.type === "number" && f.label.includes("(kr)")) return kr(v);
  if (f.k === "business") return `${v} %`;
  if (f.k === "rating") return `${v} of 5`;
  if (f.type === "date") return fmtDate(v);
  if (f.type === "textarea") return h("span", { class: "pre", text: String(v) });
  return String(v);
}

function linkedEl(name: string): HTMLElement {
  const items = linked(store, name);
  const byColl = COLLS.map((c) => [c, items.filter((x) => x.c === c)] as const).filter(([, xs]) => xs.length);
  return h("section", { class: "linked" }, h("h3", { text: "Linked to this customer" }),
    byColl.length ? byColl.map(([c, xs]) => h("div", null, h("h4", { text: `${S[c].label} (${xs.length})` }),
      h("ul", { class: "items compact" }, xs.map(({ row }) => {
        const st = S[c].cols.find((col) => col.kind === "pill");
        return h("li", null, h("button", { class: "linkbtn", type: "button", onclick: () => openRecord(c, row.id) }, String(row[S[c].main] || "(no name)")),
          st && !blank(row[st.k]) ? pill(String(row[st.k])) : null);
      })))) : h("p", { class: "muted", text: "Nothing else mentions this customer yet." }));
}

function closeBtn() {
  return h("button", { class: "btn quiet", type: "button", "aria-label": "Close panel", onclick: () => { if (requestClose()) closePanel(); } }, "Close");
}

function deleteBtn(c: Coll, row: Row, id = "panel-delete") {
  let armed = false, timer = 0;
  const b = h("button", { class: "btn danger", type: "button", id }, "Delete");
  b.addEventListener("click", () => {
    if (!armed) {
      armed = true; b.classList.add("armed"); b.textContent = "Click again to delete";
      timer = window.setTimeout(() => { armed = false; b.classList.remove("armed"); b.textContent = "Delete"; }, 5000);
      return;
    }
    clearTimeout(timer);
    const index = store[c].findIndex((r) => r.id === row.id);
    if (index === -1) return;
    const [gone] = store[c].splice(index, 1);
    const entry = { c, row: gone, index };
    trash.unshift(entry);
    panel = null;
    if (c === "customers" && view === "client" && clientId === row.id) view = "customers";
    commit();
    toast(`Deleted “${String(gone[S[c].main] || S[c].one)}”.`, "Undo", () => restore(entry));
    document.getElementById("page-title")?.focus();
  });
  return b;
}

function restore(entry: { c: Coll; row: Row; index: number }) {
  const i = trash.indexOf(entry);
  if (i !== -1) trash.splice(i, 1);
  if (!store[entry.c].some((r) => r.id === entry.row.id)) store[entry.c].splice(Math.min(entry.index, store[entry.c].length), 0, entry.row);
  commit();
  toast(`Restored “${String(entry.row[S[entry.c].main] || S[entry.c].one)}”.`);
}

function panelView(c: Coll, row: Row): HTMLElement {
  const s = S[c], p = panel!;
  const extra = Object.keys(row).filter((k) => k !== "id" && !s.fields.some((f) => f.k === k));
  return h("div", { class: "panel-inner" },
    h("div", { class: "panel-head" }, h("h2", { id: "panel-title", tabindex: "-1", text: String(row[s.main] || "(no name)") }), closeBtn()),
    h("p", { class: "panel-kind" }, S[c].label, overdue(c, row, today()) ? [" ", pill("Overdue")] : null),
    p.paidPrompt ? h("div", { class: "callout", role: "status" },
      h("p", { text: `This order is now paid. Record ${kr(row.price)} from ${String(row.customer || "the customer")} as income in Money?` }),
      h("div", { class: "row-btns" },
        h("button", { class: "btn primary", type: "button", id: "paid-add", onclick: () => {
          year = today().slice(0, 4);
          openNew("money", { type: "Income", amount: row.price, description: row.item, customer: row.customer, date: today() }, true);
        } }, "Add to Money"),
        h("button", { class: "btn", type: "button", onclick: () => { p.paidPrompt = false; renderPanel(); } }, "Not now"))) : null,
    c === "sites" && isHttps(row.url) ? h("button", { class: "btn", type: "button", onclick: () => api!.openLink(String(row.url)) }, "Open site in browser") : null,
    c === "money" && /\.pdf$/i.test(String(row.receipt ?? "")) ? h("button", { class: "btn", type: "button", id: "open-receipt", onclick: async () => {
      if (!(await api!.openReceipt(String(row.receipt)))) toast("The receipt could not be opened. The file may have been moved or deleted.");
    } }, "Open receipt") : null,
    h("dl", { class: "fields" },
      s.fields.filter((f) => f.k !== s.main).map((f) => h("div", { class: "fv" }, h("dt", { text: f.label }), h("dd", null, valueEl(f, row[f.k])))),
      extra.map((k) => h("div", { class: "fv" }, h("dt", { text: k }), h("dd", { text: String(row[k]) })))),
    c === "customers" ? linkedEl(String(row.name ?? "")) : null,
    h("div", { class: "panel-actions" },
      h("button", { class: "btn primary", type: "button", id: "panel-edit", onclick: () => startEdit(c, row) }, "Edit"),
      c === "inbox" ? h("button", { class: "btn", type: "button", onclick: () => { row.done = !row.done; commit(); } }, row.done ? "Mark as open" : "Mark as handled") : null,
      h("span", { class: "spacer" }),
      deleteBtn(c, row)));
}

function fieldEl(f: Field, d: Row): HTMLElement {
  const id = "f-" + f.k, v = d[f.k];
  const dirty = () => { if (panel) { panel.dirty = true; } };
  if (f.type === "check") {
    const cb = h("input", { type: "checkbox", id, class: "check" });
    cb.checked = !!v;
    cb.addEventListener("change", () => { d[f.k] = cb.checked; dirty(); });
    return h("div", { class: "field" }, h("label", { class: "check-label", for: id }, cb, f.label));
  }
  let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  if (f.type === "select") {
    const opts = [...(f.options ?? [])];
    if (!blank(v) && !opts.includes(String(v))) opts.push(String(v)); // keep values that are not in the list
    input = h("select", { id, class: "input" }, h("option", { value: "", text: "Not set" }), opts.map((o) => h("option", { value: o, text: o })));
  } else if (f.type === "textarea") {
    input = h("textarea", { id, class: "input", rows: "4" });
  } else {
    // A date field holding something that is not a date stays a text box, so nothing typed earlier is lost.
    const type = f.type === "number" ? "text" : f.type === "date" && !blank(v) && !ISO.test(String(v)) ? "text" : f.type ?? "text";
    input = h("input", { id, class: "input", type, inputmode: f.type === "number" ? "decimal" : null, autocomplete: "off", spellcheck: f.type ? "false" : null });
  }
  input.value = blank(v) ? "" : String(v);
  input.addEventListener("input", () => { d[f.k] = input.value; dirty(); });
  return h("div", { class: "field" }, h("label", { for: id }, f.label, f.req ? h("span", { class: "req", text: " (required)" }) : null), input);
}

function panelForm(c: Coll, row: Row | null): HTMLElement {
  const s = S[c], p = panel!, d = p.draft!;
  const form = h("form", { class: "panel-inner", novalidate: true },
    h("div", { class: "panel-head" }, h("h2", { id: "panel-title", tabindex: "-1", text: row ? `Edit ${s.one}` : `Add ${s.one}` }), closeBtn()),
    p.error ? h("p", { class: "form-error", role: "alert", text: p.error }) : null,
    p.escArmed ? h("p", { class: "callout", role: "alert", text: "You have changes that are not saved. Press Esc or Close again to throw them away, or Save to keep them." }) : null,
    s.fields.map((f) => fieldEl(f, d)),
    h("div", { class: "panel-actions" },
      h("button", { class: "btn primary", type: "submit", id: "panel-save" }, "Save"),
      h("button", { class: "btn", type: "button", onclick: () => { if (row && c !== "customers") { panel = { c, id: row.id, mode: "view", dirty: false, escArmed: false }; renderPanel(); renderMain(); } else closePanel(); } }, "Cancel")));
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(c, row); });
  return form;
}

function submit(c: Coll, row: Row | null) {
  const p = panel!, d = p.draft!;
  const body: Row = { ...(row ?? {}), id: row?.id ?? crypto.randomUUID() };
  let bad = "", badField = "";
  const flag = (msg: string, k: string) => { if (!bad) { bad = msg; badField = k; } };
  for (const f of S[c].fields) {
    let v: unknown = d[f.k];
    if (f.type === "check") v = !!v;
    else if (f.type === "number") {
      const n = parseAmount(String(v ?? ""));
      if (n !== "" && !Number.isFinite(n)) flag(`${f.label.replace(/ \(.*\)$/, "")} must be a number.`, f.k);
      v = n;
      if (f.k === "rating" && n !== "" && (n < 1 || n > 5)) flag("Rating must be from 1 to 5.", f.k);
      if (f.k === "business" && n !== "" && (n < 0 || n > 100)) flag("Business use must be from 0 to 100 %.", f.k);
    } else v = String(v ?? "").trim();
    if (f.req && blank(v)) flag(`Fill in “${f.label.replace(/ \(.*\)$/, "")}”.`, f.k);
    if (f.type === "url" && v && !isHttps(v)) flag("The address must start with https://", f.k);
    body[f.k] = v;
  }
  if (bad) { p.error = bad; renderPanel(); document.getElementById("f-" + badField)?.focus(); return; }
  const becamePaid = c === "orders" && body.status === "Paid" && row?.status !== "Paid" && num(body.price) > 0;
  if (row) store[c][store[c].findIndex((r) => r.id === row.id)] = body;
  else store[c].push(body);
  if (c === "customers") { // a customer's details live on its own page, not in the panel
    panel = null; view = "client"; clientId = body.id;
    commit(); toast(row ? "Saved." : "Added customer.");
    document.getElementById("page-title")?.focus();
    return;
  }
  panel = { c, id: body.id, mode: "view", dirty: false, escArmed: false, paidPrompt: becamePaid };
  commit();
  toast(row ? "Saved." : `Added ${S[c].one}.`);
  document.getElementById(becamePaid ? "paid-add" : "panel-title")?.focus();
}

function renderPanel() {
  const p = panel;
  const row = p?.id ? store[p.c].find((r) => r.id === p.id) ?? null : null;
  if (!p || (p.id && !row)) { panel = null; app.classList.remove("with-panel"); panelEl.hidden = true; panelEl.replaceChildren(); return; }
  app.classList.add("with-panel");
  panelEl.hidden = false;
  const focusId = keepFocus();
  panelEl.replaceChildren(p.mode === "view" ? panelView(p.c, row!) : panelForm(p.c, row));
  restoreFocus(focusId);
}

function defaults(c: Coll, preset: Record<string, unknown> = {}): Row {
  const d: Row = { id: "" };
  for (const f of S[c].fields) {
    d[f.k] = f.type === "check" ? false
      : f.type === "select" && !(c === "money" && f.k === "category") ? f.options![0]
      : f.type === "date" && f.req ? today() : "";
  }
  for (const [k, v] of Object.entries(preset)) d[k] = blank(v) ? "" : v;
  return d;
}

function openClient(id: string) {
  if (!requestClose()) return;
  view = "client"; clientId = id; query = ""; panel = null; navOpen = false;
  render();
  document.getElementById("page-title")?.focus();
}
/** Shows a record in the side panel without leaving the client page. */
function openHere(c: Coll, id: string) {
  if (!requestClose()) return;
  panel = { c, id, mode: "view", dirty: false, escArmed: false };
  render();
  document.getElementById("panel-title")?.focus();
}
function openRecord(c: Coll, id: string) {
  if (c === "customers") return openClient(id);
  if (!requestClose()) return;
  if (view !== c) { view = c; query = ""; }
  if (c === "money") { const r = store.money.find((m) => m.id === id); if (r && ISO.test(String(r.date))) year = String(r.date).slice(0, 4); }
  if (c === "inbox" && store.inbox.find((m) => m.id === id)?.done) showDone = true;
  navOpen = false;
  panel = { c, id, mode: "view", dirty: false, escArmed: false };
  render();
  document.getElementById("panel-title")?.focus();
}
function openNew(c: Coll, preset?: Record<string, unknown>, goThere = false) {
  if (goThere && view !== c) { view = c; query = ""; }
  panel = { c, id: null, mode: "edit", draft: defaults(c, preset), dirty: !!preset, escArmed: false };
  render();
  (panelEl.querySelector(".input, .check") as HTMLElement | null)?.focus();
}
function tryOpenNew(c: Coll) { if (requestClose()) openNew(c); }
function startEdit(c: Coll, row: Row) {
  panel = { c, id: row.id, mode: "edit", draft: { ...row }, dirty: false, escArmed: false };
  renderPanel();
  (panelEl.querySelector(".input, .check") as HTMLElement | null)?.focus();
}
function closePanel() {
  const id = panel?.id;
  panel = null;
  render();
  (document.getElementById("row-" + id) ?? document.getElementById("page-title"))?.focus();
}

// ---------- quick search (Ctrl+K) ----------
function openSearch() {
  if (qs.open) return;
  let active = 0;
  let items: { label: string; sub: string; go: () => void }[] = [];
  const input = h("input", { class: "input", type: "search", placeholder: "Search customers, orders, money, sites…", "aria-label": "Search everything", "aria-controls": "qs-results", autocomplete: "off" });
  const list = h("ul", { id: "qs-results", class: "qs-results", role: "listbox", "aria-label": "Results" });
  const hint = h("p", { class: "muted qs-hint" });
  const pick = (i: number) => { const it = items[i]; if (!it) return; qs.close(); it.go(); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const views: View[] = ["overview", ...COLLS, "settings"];
    items = q ? [
      ...views.filter((v) => label(v).toLowerCase().includes(q)).map((v) => ({ label: `Go to ${label(v)}`, sub: "Section", go: () => go(v) })),
      ...searchAll(store, q).map(({ c, row }) => ({
        label: String(row[S[c].main] || "(no name)"),
        sub: [S[c].label, ...(S[c].sub ?? []).map((k) => row[k]).filter((v) => !blank(v)).map(String)].join(" · "),
        go: () => openRecord(c, row.id)
      }))
    ] : [];
    active = Math.min(active, Math.max(0, items.length - 1));
    list.replaceChildren(...items.map((it, i) => h("li", { id: "qs-" + i, role: "option", "aria-selected": String(i === active), class: i === active ? "active" : null, onclick: () => pick(i) },
      h("span", { class: "qs-label", text: it.label }), h("span", { class: "qs-sub", text: it.sub }))));
    input.setAttribute("aria-activedescendant", items.length ? "qs-" + active : "");
    hint.textContent = !q ? "Type to search every section. Use the arrow keys and Enter to open a result, Esc to close." : items.length ? "" : `Nothing found for “${input.value.trim()}”.`;
    document.getElementById("qs-" + active)?.scrollIntoView({ block: "nearest" });
  };
  input.addEventListener("input", () => { active = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(active + 1, items.length - 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(active - 1, 0); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(active); }
  });
  qs.replaceChildren(h("div", { class: "qs-box" }, input, hint, list));
  draw();
  qs.showModal();
  input.focus();
}
qs.addEventListener("click", (e) => { if (e.target === qs) qs.close(); });

// ---------- invoice PDFs: paste, drop or choose, then one click on Income or Expense ----------
const invQueue: InvoiceRead[] = [];
let invTotal = 0, invSaved = 0;
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const fromFiles = async (files: File[]) => api!.readInvoices(await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))));

async function takeInvoices(p: Promise<InvoiceRead[]>) {
  if (!store) return;
  let list: InvoiceRead[];
  try { list = await p; } catch (e) { toast("The PDF could not be read: " + (e instanceof Error ? e.message : String(e))); return; }
  if (!list.length) return;
  invQueue.push(...list);
  invTotal += list.length;
  if (!inv.open) nextInvoice();
  else inv.querySelector("#inv-count")!.textContent = `${invTotal - invQueue.length} of ${invTotal}`;
}

function finishInvoices() {
  if (inv.open) inv.close();
  const saved = invSaved;
  invTotal = 0; invSaved = 0;
  if (saved && view !== "money" && requestClose()) { view = "money"; query = ""; panel = null; render(); }
}

function nextInvoice() {
  const next = invQueue.shift();
  if (!next) return finishInvoices();
  const it = next;
  const g = it.guess;
  const d: Record<string, string> = {
    date: g?.date ?? "", amount: g ? String(g.amount).replace(".", ",") : "", vat: g ? String(g.vat).replace(".", ",") : "",
    party: g?.seller ?? "", description: g?.number ? `Invoice ${g.number}` : it.name.replace(/\.pdf$/i, ""), category: g?.expenseCat || g?.incomeCat || ""
  };
  const touched = new Set<string>();
  const err = h("p", { class: "form-error", role: "alert", hidden: true });
  const skip = () => { void api!.forgetInvoice(it.token); nextInvoice(); };

  const field = (k: string, lab: string, type = "text") => {
    const id = "inv-" + k;
    const input = k === "category"
      ? h("select", { id, class: "input" }, h("option", { value: "", text: "Not set" }),
          h("optgroup", { label: "Income" }, INCOME_CATS.map((o) => h("option", { value: o, text: o }))),
          h("optgroup", { label: "Expense" }, EXPENSE_CATS.map((o) => h("option", { value: o, text: o }))))
      : h("input", { id, class: "input", type, inputmode: type === "text" && /amount|vat/.test(k) ? "decimal" : null, autocomplete: "off" });
    input.value = d[k];
    input.addEventListener("input", () => { d[k] = input.value; touched.add(k); });
    input.addEventListener("change", () => { d[k] = input.value; touched.add(k); });
    return h("div", { class: "field" }, h("label", { for: id }, lab), input);
  };

  async function save(type: "Income" | "Expense") {
    const amount = parseAmount(d.amount), vat = parseAmount(d.vat);
    const bad = !ISO.test(d.date) ? ["Fill in the date.", "date"]
      : amount === "" || !Number.isFinite(amount) || amount <= 0 ? ["Fill in the amount in kroner.", "amount"]
      : vat !== "" && !Number.isFinite(vat) ? ["VAT must be a number.", "vat"]
      : !d.description.trim() ? ["Fill in what it was.", "description"] : null;
    if (bad) { err.textContent = bad[0]; err.hidden = false; (document.getElementById("inv-" + bad[1]) as HTMLElement | null)?.focus(); return; }
    // The invoice names both sides: on income the other party is the customer, on an expense the seller.
    const party = (!touched.has("party") && type === "Income" && g?.buyer ? g.buyer : d.party).trim();
    const category = touched.has("category") ? d.category : type === "Income" ? g?.incomeCat ?? "" : g?.expenseCat ?? "";
    inv.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    const kept = await api!.keepReceipt(it.token, d.date, party);
    const row: Row = {
      id: crypto.randomUUID(), date: d.date, type, amount, category, description: d.description.trim(), customer: party,
      vat, receipt: kept.ok ? kept.path : "", paidBy: ""
    };
    store.money.push(row);
    invSaved++;
    year = d.date.slice(0, 4);
    commit();
    const note = !kept.ok ? ` The PDF copy could not be kept: ${kept.error}` : kept.warning ? " " + kept.warning : "";
    toast(`${type} saved: ${kr(amount)}${party ? ", " + party : ""}${category ? ", " + category : ""}.${note}`, "Undo", () => {
      const i = store.money.findIndex((m) => m.id === row.id);
      if (i !== -1) { store.money.splice(i, 1); commit(); toast("Entry removed. The PDF copy stays in the receipts folder."); }
    });
    nextInvoice();
  }

  const notes: Kid[] = [];
  if (it.duplicate) notes.push(h("p", { class: "callout", role: "status" }, "This exact PDF was added before (copy: ", h("code", { text: it.duplicate }), "). Saving it again makes a second entry."));
  if (it.noText) notes.push(h("p", { class: "callout", text: "This PDF has no text to read. It is probably a scan or a photo, so fill in the fields yourself." }));
  if (g?.foreign) notes.push(h("p", { class: "callout", text: `The invoice is in ${g.foreign}. Fill in the kroner amount from your bank statement.` }));

  const n = invTotal - invQueue.length;
  inv.replaceChildren(h("div", { class: "qs-box inv-box" },
    h("div", { class: "panel-head" },
      h("h2", { id: "inv-title", tabindex: "-1", text: it.error ? "This file could not be added" : "Add invoice" }),
      h("span", { id: "inv-count", class: "muted", text: invTotal > 1 ? `${n} of ${invTotal}` : "" })),
    h("p", { class: "inv-file" }, h("strong", { text: it.name })),
    it.error ? [h("p", { class: "form-error", text: it.error }),
      h("div", { class: "row-btns" }, h("button", { class: "btn primary", type: "button", id: "inv-skip", onclick: skip }, invQueue.length ? "Next" : "OK"))] : [
      notes, err,
      h("div", { class: "inv-grid" },
        field("date", "Date", "date"), field("amount", "Amount (kr)"), field("vat", "VAT included (kr)"),
        field("party", "From or to"), field("description", "What it was"), field("category", "Category")),
      h("div", { class: "row-btns inv-actions" },
        h("button", { class: "btn primary", type: "button", id: "inv-income", onclick: () => void save("Income") }, "Income"),
        h("button", { class: "btn primary", type: "button", id: "inv-expense", onclick: () => void save("Expense") }, "Expense"),
        h("span", { class: "spacer" }),
        h("button", { class: "btn", type: "button", id: "inv-skip", onclick: skip }, "Skip"))
    ]));
  if (!inv.open) inv.showModal();
  const firstEmpty = ["date", "amount"].find((k) => !d[k]);
  (document.getElementById(firstEmpty ? "inv-" + firstEmpty : "inv-title") as HTMLElement | null)?.focus();
  inv.oncancel = (e) => { e.preventDefault(); skip(); }; // Esc skips this invoice and goes on to the next
}

document.addEventListener("paste", (e) => {
  if (!store || inv.open || qs.open) return;
  const files = [...(e.clipboardData?.files ?? [])];
  const pdfs = files.filter(isPdf);
  if (pdfs.length) { e.preventDefault(); void takeInvoices(fromFiles(pdfs)); return; }
  if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return; // ordinary text paste
  if (files.length) { toast("Only PDF invoices can be pasted."); return; }
  void takeInvoices(api!.clipboardInvoices()); // a PDF copied in Explorer may only be on the clipboard as a file path
});

let dragDepth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
const dropOff = () => { dragDepth = 0; document.body.classList.remove("dropping"); };
window.addEventListener("dragenter", (e) => { if (hasFiles(e) && store) { dragDepth++; document.body.classList.add("dropping"); } });
window.addEventListener("dragleave", (e) => { if (hasFiles(e) && --dragDepth <= 0) dropOff(); });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; } });
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dropOff();
  if (!store) return;
  const pdfs = [...e.dataTransfer!.files].filter(isPdf);
  if (pdfs.length) void takeInvoices(fromFiles(pdfs)); else toast("Only PDF invoices can be dropped here.");
});

// ---------- render ----------
function keepFocus() {
  const a = document.activeElement as HTMLInputElement | null;
  return a?.id ? { id: a.id, start: (a as HTMLInputElement).selectionStart ?? null } : null;
}
function restoreFocus(f: { id: string; start: number | null } | null) {
  if (!f) return;
  const el = document.getElementById(f.id) as HTMLInputElement | null;
  if (!el || el === document.activeElement) return;
  el.focus();
  if (f.start != null && typeof el.setSelectionRange === "function" && /^(text|search)$/.test(el.type)) el.setSelectionRange(f.start, f.start);
}
let updateReady = false;
function banners(): Kid {
  return [
    updateReady ? h("div", { class: "banner", role: "status" }, h("p", { text: "A new version of Business Desk is ready. Restart to use it. Your data stays as it is." }),
      h("button", { class: "btn primary", type: "button", id: "restart-btn", onclick: () => { if (requestClose()) serial(() => api!.restart()); } }, "Restart")) : null,
    saveState === "error" ? h("div", { class: "banner crit", role: "alert" },
      h("p", { text: `Your last change could not be saved: ${saveError}. It is still shown here, but it is not on disk yet.` }),
      h("button", { class: "btn", type: "button", onclick: () => void persist() }, "Try saving again")) : null,
    warning ? h("div", { class: "banner", role: "status" }, h("p", { text: warning }),
      h("button", { class: "btn", type: "button", onclick: () => { warning = ""; renderMain(); } }, "Dismiss")) : null
  ];
}
function renderMain() {
  const f = keepFocus();
  const body = view === "overview" ? viewOverview() : view === "settings" ? viewSettings() : view === "client" ? viewClient() : view === "money" ? viewMoney() : viewList(view);
  mainEl.replaceChildren(h("div", { class: "page" }, banners(), body));
  restoreFocus(f);
}
function render() { renderSide(); renderMain(); renderPanel(); }

function applyTheme() {
  const th = store.settings.theme;
  if (th === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = th;
  void api!.setTheme(th as Settings["theme"]);
}

// ---------- keyboard ----------
window.addEventListener("keydown", (e) => {
  if (!store || inv.open) return; // the invoice box handles its own keys

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); return; }
  if (qs.open) return; // the dialog handles its own keys, Esc included
  if (e.key === "Escape") {
    if (panel) { e.preventDefault(); if (requestClose()) closePanel(); }
    else if (navOpen) { navOpen = false; renderSide(); }
    return;
  }
  const t = e.target as HTMLElement;
  const typing = t.closest("textarea, select, [contenteditable]") || (t instanceof HTMLInputElement && !/^(checkbox|radio|button|submit)$/.test(t.type));
  if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing) {
    if (view === "client") { e.preventDefault(); newForClient("inbox"); return; }
    const c: Coll | null = view === "overview" ? "inbox" : view === "settings" ? null : view;
    if (c) { e.preventDefault(); tryOpenNew(c); }
  }
});

// ---------- start ----------
async function boot() {
  if (!api) { mainEl.replaceChildren(h("p", { class: "banner crit", text: "This page has to run inside the Business Desk app." })); return; }
  const r = await api.load();
  if (!r.ok) {
    mainEl.replaceChildren(h("div", { class: "page" }, h("h1", { text: "Your data could not be opened" }), h("p", { class: "banner crit", text: r.error }),
      h("p", { text: "Nothing was changed or overwritten. Close the app, check the file, and start it again." })));
    return;
  }
  store = r.store; dataDir = r.dataDir; warning = r.warning ?? "";
  applyTheme();
  render();
  setInterval(checkOutside, 1000);
  api.onUpdateReady(() => { updateReady = true; renderMain(); });
}
void boot();
