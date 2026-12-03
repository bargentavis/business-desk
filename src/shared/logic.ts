// Pure functions: formatting, money sums, sorting, CSV, import checks. No DOM, no Electron, so tests can run them.
import { COLLS, CUSTOMER_FIELD, IMPORTANT, S, URGENCY, type Coll, type Data, type Row, type Settings, type Store } from "./schema.js";

const NBSP = " ";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** 4900 -> "4 900 kr" (non-breaking spaces, so it never wraps mid-number). */
export function kr(v: unknown): string {
  const n = Math.round(num(v));
  const digits = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return (n < 0 ? "−" : "") + digits + NBSP + "kr";
}

/** "2026-12-02" -> "2 Dec 2026". Anything else is returned as it was typed. */
export function fmtDate(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (!ISO.test(s)) return s;
  return Number(s.slice(8)) + " " + MONTHS[Number(s.slice(5, 7)) - 1] + " " + s.slice(0, 4);
}

export function isoToday(d = new Date()): string {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function daysUntil(iso: string, today: string): number {
  const t = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((t(iso) - t(today)) / 86400000);
}

/** "4 900", "4900,50", "4 900 kr" -> number. Empty -> "". Garbage -> NaN. */
export function parseAmount(s: string): number | "" {
  const t = s.replace(/[\s  ]/g, "").replace(/kr$/i, "").replace(",", ".");
  return t === "" ? "" : Number(t);
}

const isIncome = (m: Row) => m.type !== "Expense"; // blank type counted as income, as in the original page

export interface Totals { inc: number; exp: number; months: { inc: number; exp: number }[]; cats: { type: string; category: string; sum: number }[] }

export function totals(money: Row[], year: string): Totals {
  const months = Array.from({ length: 12 }, () => ({ inc: 0, exp: 0 }));
  const cats = new Map<string, { type: string; category: string; sum: number }>();
  let inc = 0, exp = 0;
  for (const m of money) {
    const d = String(m.date ?? "");
    if (!ISO.test(d) || d.slice(0, 4) !== year) continue;
    const a = num(m.amount), mo = Number(d.slice(5, 7)) - 1, type = isIncome(m) ? "Income" : "Expense";
    if (type === "Income") { inc += a; months[mo].inc += a; } else { exp += a; months[mo].exp += a; }
    const category = String(m.category || "Uncategorised"), key = type + "|" + category;
    const c = cats.get(key) ?? { type, category, sum: 0 };
    c.sum += a; cats.set(key, c);
  }
  const list = [...cats.values()].sort((a, b) => a.type.localeCompare(b.type) || a.category.localeCompare(b.category));
  return { inc, exp, months, cats: list };
}

/** Income dated after the same day one year ago (the rule from the original page). */
export function sales12(money: Row[], today: string): number {
  const from = String(Number(today.slice(0, 4)) - 1) + today.slice(4);
  let sum = 0;
  for (const m of money) {
    const d = String(m.date ?? "");
    if (isIncome(m) && ISO.test(d) && d > from) sum += num(m.amount);
  }
  return sum;
}

export function years(money: Row[], today: string): string[] {
  const set = new Set([today.slice(0, 4)]);
  for (const m of money) if (ISO.test(String(m.date ?? ""))) set.add(String(m.date).slice(0, 4));
  return [...set].sort().reverse();
}

const dueKey = (v: unknown) => (ISO.test(String(v ?? "")) ? String(v) : "9999-99-99");

/** Open inbox items: Urgent, Soon, Later, Info; within each, earliest due date first, no date last. */
export function sortInbox(rows: Row[]): Row[] {
  const rank = (r: Row) => { const i = URGENCY.indexOf(String(r.urgency || "Info")); return i === -1 ? URGENCY.length : i; };
  return rows.filter((r) => !r.done).sort((a, b) => rank(a) - rank(b) || dueKey(a.due).localeCompare(dueKey(b.due)));
}

/** Past its date and not finished (suggestion 5). */
export function overdue(c: Coll, r: Row, today: string): boolean {
  const past = (v: unknown) => ISO.test(String(v ?? "")) && String(v) < today;
  if (c === "inbox") return !r.done && past(r.due);
  if (c === "mails") return r.status !== "Replied" && r.status !== "Declined" && past(r.follow);
  if (c === "orders") return !["Paid", "Cancelled", "Delivered"].includes(String(r.status)) && past(r.due);
  if (c === "domains") return past(r.renews);
  return false;
}

/** List order for a section: overdue first, then the section's own rule. */
export function sortRows(c: Coll, rows: Row[], today: string): Row[] {
  if (c === "inbox") {
    const open = sortInbox(rows);
    return [...open.filter((r) => overdue(c, r, today)), ...open.filter((r) => !overdue(c, r, today))];
  }
  const s = S[c];
  return [...rows].sort((a, b) => {
    const od = Number(overdue(c, b, today)) - Number(overdue(c, a, today));
    if (od) return od;
    if (s.order && s.orderBy) {
      const ra = s.order.indexOf(String(a[s.orderBy])), rb = s.order.indexOf(String(b[s.orderBy]));
      const d = (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb);
      if (d) return d;
    }
    if (s.sortDesc) return String(b[s.sortDesc] ?? "").localeCompare(String(a[s.sortDesc] ?? ""));
    if (s.sortAsc) return dueKey(a[s.sortAsc]).localeCompare(dueKey(b[s.sortAsc]));
    return String(a[s.main] ?? "").localeCompare(String(b[s.main] ?? ""), "nb");
  });
}

/** Important fields left empty, e.g. ["price", "purchase date"] (suggestion 4). */
export function missing(c: Coll, r: Row): string[] {
  return (IMPORTANT[c] ?? [])
    .filter((f) => (!f.when || f.when(r)) && (r[f.k] === "" || r[f.k] == null))
    .map((f) => f.say);
}

/** Records in other sections that name this customer (suggestion 1). */
export function linked(data: Data, name: string): { c: Coll; row: Row }[] {
  const n = name.trim().toLowerCase();
  if (!n) return [];
  const out: { c: Coll; row: Row }[] = [];
  for (const c of COLLS) {
    const k = CUSTOMER_FIELD[c];
    if (!k) continue;
    for (const row of data[c]) {
      const v = String(row[k] ?? "").trim().toLowerCase();
      if (c === "inbox" ? v.includes(n) : v === n) out.push({ c, row });
    }
  }
  return out;
}

/** Whether a linked record still needs work; null for records that are never "done" (money, reviews). */
export function isOpen(c: Coll, r: Row): boolean | null {
  if (c === "inbox") return !r.done;
  if (c === "orders") return !["Paid", "Cancelled"].includes(String(r.status));
  if (c === "sites") return !["Live for customer", "Taken down"].includes(String(r.status));
  if (c === "mails") return r.status === "Draft" || (!["Replied", "Declined"].includes(String(r.status)) && ISO.test(String(r.follow ?? "")));
  if (c === "domains") return ["Not set up", "Expiring"].includes(String(r.status));
  return null;
}

export interface ClientFolder {
  open: { c: Coll; row: Row }[];
  done: { c: Coll; row: Row }[];
  other: { c: Coll; row: Row }[];            // money and reviews
  gaps: { c: Coll; row: Row; fields: string[] }[];
  income: number; expense: number;
}

/** Everything about one customer: what is not done (most urgent first), what is done, money in and out, missing info. */
export function clientFolder(data: Data, customer: Row, today: string): ClientFolder {
  const items = linked(data, String(customer.name ?? ""));
  const f: ClientFolder = { open: [], done: [], other: [], gaps: [], income: 0, expense: 0 };
  const own = missing("customers", customer);
  if (own.length) f.gaps.push({ c: "customers", row: customer, fields: own });
  for (const it of items) {
    const o = isOpen(it.c, it.row);
    (o === null ? f.other : o ? f.open : f.done).push(it);
    const m = missing(it.c, it.row);
    if (m.length) f.gaps.push({ ...it, fields: m });
    if (it.c === "money") { if (it.row.type === "Expense") f.expense += num(it.row.amount); else f.income += num(it.row.amount); }
  }
  const rank = ({ c, row }: { c: Coll; row: Row }) =>
    overdue(c, row, today) ? 0 : c === "inbox" ? 1 + Math.max(0, URGENCY.indexOf(String(row.urgency || "Info"))) : 6;
  f.open.sort((a, b) => rank(a) - rank(b));
  return f;
}

/** "3 of 5 done" for a customer; total 0 when nothing trackable is linked yet. */
export function clientProgress(data: Data, customer: Row): { done: number; total: number } {
  let done = 0, total = 0;
  for (const it of linked(data, String(customer.name ?? ""))) {
    const o = isOpen(it.c, it.row);
    if (o === null) continue;
    total++; if (!o) done++;
  }
  return { done, total };
}

/** Adds a dated line to the top of a customer's log: "2 Dec 2026 – text". */
export function addLogLine(log: unknown, text: string, today: string): string {
  const old = String(log ?? "").trim();
  return `${fmtDate(today)} – ${text.trim()}` + (old ? "\n" + old : "");
}

export function matches(row: Row, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return Object.entries(row).some(([k, v]) => k !== "id" && v != null && String(v).toLowerCase().includes(t));
}

export function searchAll(data: Data, q: string, limit = 30): { c: Coll; row: Row }[] {
  if (!q.trim()) return [];
  const out: { c: Coll; row: Row }[] = [];
  for (const c of COLLS) for (const row of data[c]) if (out.length < limit && matches(row, q)) out.push({ c, row });
  return out;
}

export interface Upcoming { when: string; text: string; c: Coll; id: string }

/** Dates coming up soon, from the original Overview rules. */
export function comingUp(data: Data, today: string): Upcoming[] {
  const soon: Upcoming[] = [];
  const near = (v: unknown, days: number) => ISO.test(String(v ?? "")) && daysUntil(String(v), today) <= days;
  for (const d of data.domains) if (near(d.renews, 60)) soon.push({ when: String(d.renews), text: d.domain + " renews", c: "domains", id: d.id });
  for (const m of data.mails) if (m.status !== "Replied" && m.status !== "Declined" && near(m.follow, 14)) soon.push({ when: String(m.follow), text: "Follow up " + (m.company || m.to || "mail"), c: "mails", id: m.id });
  for (const o of data.orders) if (!["Paid", "Cancelled", "Delivered"].includes(String(o.status)) && near(o.due, 30)) soon.push({ when: String(o.due), text: (o.item || "Order") + " is due", c: "orders", id: o.id });
  for (const m of data.inbox) if (!m.done && near(m.due, 14)) soon.push({ when: String(m.due), text: String(m.title ?? ""), c: "inbox", id: m.id });
  return soon.sort((a, b) => a.when.localeCompare(b.when));
}

/** Money entries for one year as CSV (semicolon, as Norwegian Excel expects), oldest first. */
export function moneyCsv(money: Row[], year: string): string {
  const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows: unknown[][] = [["Date", "Type", "Amount", "Category", "Description", "Customer or seller", "VAT included", "Receipt", "Paid with"]];
  money
    .filter((m) => String(m.date ?? "").slice(0, 4) === year && ISO.test(String(m.date)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .forEach((m) => rows.push([m.date, m.type || "Income", m.amount, m.category, m.description, m.customer, m.vat, m.receipt, m.paidBy]));
  return rows.map((r) => r.map(q).join(";")).join("\r\n");
}

export const DEFAULT_SETTINGS: Settings = { theme: "system", backupDir: "" };

/** Checks a JSON file from outside (seed, import) and returns clean data, or throws with a readable message. */
export function normalizeStore(input: unknown, newId: () => string): Store {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("The file is not a Business Desk data file.");
  const obj = input as Record<string, unknown>;
  if (!COLLS.some((c) => Array.isArray(obj[c]))) throw new Error("The file has none of the sections (inbox, customers, orders, money, …).");
  const out = {} as Store;
  for (const c of COLLS) {
    const list = obj[c] ?? [];
    if (!Array.isArray(list)) throw new Error(`"${c}" must be a list.`);
    const seen = new Set<string>();
    out[c] = list.map((raw, i) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Item ${i + 1} in "${c}" is not a record.`);
      const row: Row = { id: "" };
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") row[k] = v;
        else if (v != null) throw new Error(`Item ${i + 1} in "${c}" has a field "${k}" that is not plain text or a number.`);
      }
      let id = typeof row.id === "string" && row.id ? row.id : newId();
      if (seen.has(id)) id = newId();
      seen.add(id);
      row.id = id;
      return row;
    });
  }
  const st = (obj.settings ?? {}) as Partial<Settings>;
  out.settings = {
    theme: st.theme === "light" || st.theme === "dark" ? st.theme : "system",
    backupDir: typeof st.backupDir === "string" ? st.backupDir : ""
  };
  return out;
}
