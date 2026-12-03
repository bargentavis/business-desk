import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { addLogLine, clientFolder, clientProgress, isOpen, normalizeStore } from "../src/shared/logic";

const seed = () => normalizeStore(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "seed.json"), "utf8")), () => "x");

describe("client folders", () => {
  it("splits Fjellro Gard's records into not done, done and money, most urgent first", () => {
    const d = seed();
    const sk = d.customers.find((c) => c.id === "fjellro")!;
    d.orders.find((o) => o.id === "fjellro-site")!.status = "Paid";
    d.inbox.find((m) => m.id === "fjellro-price")!.done = true;
    d.inbox.push({ id: "u", title: "Call Kari", urgency: "Urgent", about: "Fjellro Gard", done: false });
    d.money.push({ id: "m1", type: "Income", amount: 4900, customer: "Fjellro Gard", date: "2026-12-01" });
    const f = clientFolder(d, sk, "2026-12-02");
    expect(f.open[0].row.title).toBe("Call Kari");
    expect(f.open.map((x) => x.row.id)).toEqual(expect.arrayContaining(["fjellro-confirm", "fjellro-airbnb", "fjellro-photo", "fjellro-film", "site-fjellro"]));
    expect(f.open.some((x) => x.row.id === "fjellro-site" || x.row.id === "fjellro-price")).toBe(false);
    expect(f.done.map((x) => x.row.id)).toEqual(expect.arrayContaining(["fjellro-site", "fjellro-price", "fjellro-domain"]));
    expect(f.other.map((x) => x.row.id)).toEqual(["m1"]);
    expect([f.income, f.expense]).toEqual([4900, 0]);
    expect(f.gaps.find((g) => g.c === "domains")?.fields).toEqual(["renewal date"]);
    expect(clientProgress(d, sk)).toEqual({ done: f.done.length, total: f.done.length + f.open.length });
  });

  it("asks for phone and org. number only from working customers", () => {
    const d = seed();
    const prospect = d.customers.find((c) => c.id === "steinflis")!;
    expect(clientFolder(d, prospect, "2026-12-02").gaps).toEqual([]);
    prospect.status = "In talks";
    expect(clientFolder(d, prospect, "2026-12-02").gaps[0].fields).toEqual(["phone", "org. number"]);
  });

  it("knows when each kind of record is finished", () => {
    expect(isOpen("orders", { id: "", status: "Delivered" })).toBe(true);
    expect(isOpen("orders", { id: "", status: "Cancelled" })).toBe(false);
    expect(isOpen("sites", { id: "", status: "Live for customer" })).toBe(false);
    expect(isOpen("mails", { id: "", status: "Sent", follow: "" })).toBe(false);
    expect(isOpen("mails", { id: "", status: "Sent", follow: "2026-12-10" })).toBe(true);
    expect(isOpen("mails", { id: "", status: "Draft" })).toBe(true);
    expect(isOpen("money", { id: "" })).toBe(null);
  });

  it("adds dated log lines on top", () => {
    const one = addLogLine("", "Reviewed the site", "2026-12-02");
    expect(one).toBe("2 Dec 2026 – Reviewed the site");
    expect(addLogLine(one, " Sent price ", "2026-12-03")).toBe("3 Dec 2026 – Sent price\n2 Dec 2026 – Reviewed the site");
  });
});
