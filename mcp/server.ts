// Business Desk for Claude: a local MCP server over stdin/stdout (JSON-RPC, one message per line).
// Lets the Claude desktop app read the tracker and add inbox to-dos. No network, no dependencies.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  comingUp, fmtDate, ISO, isoToday, kr, missing, normalizeStore, sales12, searchAll, sortRows, totals
} from "../src/shared/logic.js";
import { COLLS, IMPORTANT, S, URGENCY, type Coll, type Row, type Store } from "../src/shared/schema.js";
import { dailyBackup, writeAtomic } from "../electron/store.js";

const DIR = process.env.BD_DATA_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Business Desk");
const FILE = path.join(DIR, "data.json");

function read(): Store {
  if (!fs.existsSync(FILE)) throw new Error(`No Business Desk data at ${FILE}. Open the Business Desk app once first.`);
  return normalizeStore(JSON.parse(fs.readFileSync(FILE, "utf8")), randomUUID);
}

const clean = (r: Row) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== ""));

function overview(s: Store): string {
  const today = isoToday(), y = today.slice(0, 4), t = totals(s.money, y), s12 = sales12(s.money, today);
  const open = sortRows("inbox", s.inbox, today);
  const lines = [
    `Business Desk on ${fmtDate(today)}`,
    "",
    `Money ${y}: income ${kr(t.inc)}, expenses ${kr(t.exp)}, result ${kr(t.inc - t.exp)}.`,
    `Sales in the last 12 months: ${kr(s12)}, ${Math.round((s12 / 50000) * 100)} % of the 50 000 kr VAT limit.`,
    "",
    `Inbox: ${open.length} open.`,
    ...open.map((m) => `- [${m.urgency || "Info"}] ${m.title}${m.about ? ` (${m.about})` : ""}${m.due ? `, due ${fmtDate(m.due)}` : ""}`),
    "",
    "Coming up:",
    ...(comingUp(s, today).map((x) => `- ${fmtDate(x.when)}: ${x.text}`).slice(0, 10)),
    "",
    "Customers by status: " + (S.customers.order ?? []).map((st) => `${st} ${s.customers.filter((c) => c.status === st).length}`).join(", ") + ".",
    "Orders: " + s.orders.map((o) => `${o.item} (${o.customer || "no customer"}, ${o.status || "no status"}, ${o.price === "" ? "no price" : kr(o.price)})`).join("; ") + "."
  ];
  const gaps = (Object.keys(IMPORTANT) as Coll[]).map((c) => [c, s[c].filter((r) => missing(c, r).length).length] as const).filter(([, n]) => n);
  if (gaps.length) lines.push("Missing information: " + gaps.map(([c, n]) => `${n} in ${S[c].label}`).join(", ") + ".");
  lines.push("", "This is a record, not tax advice.");
  return lines.join("\n");
}

const SECTION = { type: "string", enum: [...COLLS], description: "inbox, customers, orders, money, equipment, domains, sites, mails or reviews" };
const TOOLS = [
  {
    name: "business_overview",
    description: "Summary of the Business Desk tracker: money this year, VAT-limit progress, open inbox items by urgency, dates coming up, customers and orders.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: "list_section",
    description: "All records in one Business Desk section, in the app's order (inbox: most urgent first). Optional text filter.",
    inputSchema: { type: "object", properties: { section: SECTION, search: { type: "string", description: "Only records containing this text" } }, required: ["section"] },
    annotations: { readOnlyHint: true }
  },
  {
    name: "search",
    description: "Search every Business Desk section for records containing the text.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    annotations: { readOnlyHint: true }
  },
  {
    name: "add_todo",
    description: "Add a to-do, error, message or reminder to the Business Desk inbox. It shows up in the open app within a couple of seconds.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What it is" },
        urgency: { type: "string", enum: URGENCY },
        kind: { type: "string", enum: S.inbox.fields.find((f) => f.k === "kind")!.options },
        about: { type: "string", description: "Customer or site it is about" },
        due: { type: "string", description: "Due date as YYYY-MM-DD" },
        notes: { type: "string" }
      },
      required: ["title"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false }
  }
];

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function callTool(name: string, a: Args): string {
  if (name === "business_overview") return overview(read());
  if (name === "list_section") {
    const c = a.section as Coll;
    if (!COLLS.includes(c)) throw new Error(`Unknown section "${String(a.section)}".`);
    const s = read();
    const rows = sortRows(c, s[c].filter((r) => !str(a.search) || JSON.stringify(r).toLowerCase().includes(str(a.search).toLowerCase())), isoToday());
    const all = c === "inbox" ? [...rows, ...s.inbox.filter((r) => r.done)] : rows;
    return JSON.stringify({ section: S[c].label, count: all.length, records: all.map(clean) }, null, 1);
  }
  if (name === "search") {
    if (!str(a.query)) throw new Error("Give a search text.");
    const hits = searchAll(read(), str(a.query), 50);
    return JSON.stringify(hits.map(({ c, row }) => ({ section: S[c].label, ...clean(row) })), null, 1);
  }
  if (name === "add_todo") {
    const title = str(a.title);
    if (!title) throw new Error("A to-do needs a title.");
    const urgency = str(a.urgency) || "Soon", kind = str(a.kind) || "To do", due = str(a.due);
    if (!URGENCY.includes(urgency)) throw new Error(`Urgency must be one of ${URGENCY.join(", ")}.`);
    if (due && !ISO.test(due)) throw new Error("Due must be a date like 2026-12-24.");
    const s = read(); // read right before writing so nothing the app saved is lost
    const row: Row = { id: randomUUID(), title, urgency, kind, about: str(a.about), due, notes: str(a.notes), done: false };
    s.inbox.push(row);
    dailyBackup(FILE, path.join(DIR, "backups"), isoToday());
    writeAtomic(FILE, JSON.stringify(s, null, 1));
    return `Added to the inbox: [${urgency}] ${title}${due ? `, due ${fmtDate(due)}` : ""}.`;
  }
  throw new Error(`Unknown tool "${name}".`);
}

function reply(id: unknown, result?: unknown, error?: { code: number; message: string }) {
  process.stdout.write(JSON.stringify(error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result }) + "\n");
}

function handle(msg: { id?: unknown; method?: string; params?: Args }) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // notifications (initialized, cancelled) need no answer
  if (method === "initialize") {
    return reply(id, {
      protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "business-desk", version: "1.0.0" },
      instructions: "Business Desk is the user's private tracker for a one-person business (websites, photo/drone, Roblox commissions). Amounts are Norwegian kroner. Never invent records; only report what the tools return."
    });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: TOOLS });
  if (method === "tools/call") {
    try { return reply(id, { content: [{ type: "text", text: callTool(String(params.name), (params.arguments ?? {}) as Args) }] }); }
    catch (e) { return reply(id, { content: [{ type: "text", text: (e as Error).message }], isError: true }); }
  }
  reply(id, undefined, { code: -32601, message: `Method not found: ${method}` });
}

if (require.main === module) {
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return reply(null, undefined, { code: -32700, message: "Parse error" }); }
    try { handle(msg); } catch (e) { reply(msg?.id ?? null, undefined, { code: -32603, message: (e as Error).message }); }
  });
}
