// The Claude connection (mcp/server.ts) and how the app keeps what it adds.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataFile } from "../electron/store";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd-claude-"));
process.env.BD_DATA_DIR = dir; // must be set before the server module reads it
let callTool: (name: string, a: Record<string, unknown>) => string;
let n = 0;
const newId = () => "id" + n++;
const disk = () => JSON.parse(fs.readFileSync(path.join(dir, "data.json"), "utf8"));

beforeAll(async () => { ({ callTool } = await import("../mcp/server")); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("Claude tools", () => {
  it("explains that the app must be opened once when there is no data yet", () => {
    expect(() => callTool("business_overview", {})).toThrow(/Open the Business Desk app once first/);
  });

  it("reads the tracker", () => {
    new DataFile(dir, path.resolve("seed.json"), newId).load("2026-12-02");
    const o = callTool("business_overview", {});
    expect(o).toContain("Inbox: 10 open.");
    expect(o).toContain("[Soon] Upload the four revised draft sites");
    expect(o).toContain("This is a record, not tax advice.");
    const list = JSON.parse(callTool("list_section", { section: "customers", search: "flis" }));
    expect(list.records.map((r: { name: string }) => r.name).sort()).toEqual(["Flis og Fuge AS", "Steinflis AS"]);
    expect(JSON.parse(callTool("search", { query: "airbnb" }))[0]).toMatchObject({ section: "Inbox", title: "Get the Airbnb listing link" });
    expect(() => callTool("list_section", { section: "secrets" })).toThrow(/Unknown section/);
  });

  it("adds a to-do and checks what it is given", () => {
    expect(callTool("add_todo", { title: "Call Kari", urgency: "Urgent", due: "2026-12-05", about: "Fjellro Gard" })).toContain("Added to the inbox");
    const added = disk().inbox.at(-1);
    expect(added).toMatchObject({ title: "Call Kari", urgency: "Urgent", kind: "To do", due: "2026-12-05", done: false });
    expect(() => callTool("add_todo", { title: " " })).toThrow(/needs a title/);
    expect(() => callTool("add_todo", { title: "x", urgency: "Whenever" })).toThrow(/Urgency/);
    expect(() => callTool("add_todo", { title: "x", due: "5 Dec" })).toThrow(/date like/);
    expect(disk().inbox).toHaveLength(11);
  });
});

describe("the app keeps what Claude adds", () => {
  it("a save from an app that has not seen Claude's to-do keeps it", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bd-merge-"));
    process.env.BD_DATA_DIR = d;
    const db = new DataFile(d, path.resolve("seed.json"), newId);
    const app = db.load("2026-12-02").store;
    // Claude writes while the app is open
    const onDisk = JSON.parse(fs.readFileSync(db.file, "utf8"));
    onDisk.inbox.push({ id: "claude-1", title: "From Claude", urgency: "Soon", done: false });
    fs.writeFileSync(db.file, JSON.stringify(onDisk));
    // the app saves its own change without knowing
    app.customers.pop();
    const r = db.save(app, "2026-12-02");
    expect(r.merged?.inbox.some((m) => m.id === "claude-1")).toBe(true);
    const after = JSON.parse(fs.readFileSync(db.file, "utf8"));
    expect(after.inbox.some((m: { id: string }) => m.id === "claude-1")).toBe(true);
    expect(after.customers).toHaveLength(10);
    fs.rmSync(d, { recursive: true, force: true });
  });

  it("a to-do the user deleted after seeing it does not come back", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bd-merge-"));
    const db = new DataFile(d, path.resolve("seed.json"), newId);
    const app = db.load("2026-12-02").store;
    const onDisk = JSON.parse(fs.readFileSync(db.file, "utf8"));
    onDisk.inbox.push({ id: "claude-2", title: "From Claude", done: false });
    fs.writeFileSync(db.file, JSON.stringify(onDisk));
    const seen = db.checkExternal();
    expect(seen?.inbox.some((m) => m.id === "claude-2")).toBe(true);
    expect(db.checkExternal()).toBeNull(); // only reported once
    app.inbox.push(seen!.inbox.at(-1)!); // window shows it
    app.inbox = app.inbox.filter((m) => m.id !== "claude-2"); // user deletes it
    const r = db.save(app, "2026-12-02");
    expect(r.merged).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(db.file, "utf8")).inbox.some((m: { id: string }) => m.id === "claude-2")).toBe(false);
    fs.rmSync(d, { recursive: true, force: true });
  });

  it("the app's own saves are not reported as outside changes", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bd-merge-"));
    const db = new DataFile(d, path.resolve("seed.json"), newId);
    const app = db.load("2026-12-02").store;
    expect(db.checkExternal()).toBeNull();
    app.orders.pop();
    db.save(app, "2026-12-02");
    expect(db.checkExternal()).toBeNull();
    fs.rmSync(d, { recursive: true, force: true });
  });
});
