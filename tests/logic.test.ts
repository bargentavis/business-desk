import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { fmtDate, kr, moneyCsv, normalizeStore, parseAmount, sales12, sortInbox, sortRows, totals } from "../src/shared/logic";
import type { Row } from "../src/shared/schema";

const NB = " ";
let n = 0;
const r = (o: Record<string, unknown>): Row => ({ id: "r" + n++, ...o });

describe("formatting", () => {
  it("formats kroner the Norwegian way", () => {
    expect(kr(4900)).toBe(`4${NB}900${NB}kr`);
    expect(kr(0)).toBe(`0${NB}kr`);
    expect(kr("1234567.5")).toBe(`1${NB}234${NB}568${NB}kr`);
    expect(kr(-250)).toBe(`−250${NB}kr`);
    expect(kr("")).toBe(`0${NB}kr`);
  });
  it("formats dates as 2 Dec 2026 and leaves other text alone", () => {
    expect(fmtDate("2026-12-02")).toBe("2 Dec 2026");
    expect(fmtDate("2026-01-31")).toBe("31 Jan 2026");
    expect(fmtDate("")).toBe("");
    expect(fmtDate("sometime")).toBe("sometime");
  });
  it("reads typed amounts", () => {
    expect(parseAmount("4 900")).toBe(4900);
    expect(parseAmount("4 900 kr")).toBe(4900);
    expect(parseAmount("12,50")).toBe(12.5);
    expect(parseAmount("")).toBe("");
    expect(parseAmount("abc")).toBeNaN();
  });
});

describe("money totals", () => {
  const money = [
    r({ date: "2026-01-15", type: "Income", amount: 4900, category: "Website sale" }),
    r({ date: "2026-01-20", type: "Income", amount: "3000", category: "Photo and video" }),
    r({ date: "2026-03-02", type: "Expense", amount: 1200, category: "Software and subscriptions" }),
    r({ date: "2026-03-09", type: "Expense", amount: 300, category: "Software and subscriptions" }),
    r({ date: "2026-12-01", type: "", amount: 500, category: "" }), // blank type counts as income, as before
    r({ date: "2025-12-31", type: "Income", amount: 99999, category: "Website sale" }), // other year
    r({ date: "", type: "Income", amount: 777 }), // no date: ignored
    r({ date: "2026-06-01", type: "Expense", amount: "not a number", category: "Travel" })
  ];
  const t = totals(money, "2026");

  it("sums income and expenses for the chosen year only", () => {
    expect(t.inc).toBe(4900 + 3000 + 500);
    expect(t.exp).toBe(1500);
  });
  it("puts each entry in its month", () => {
    expect(t.months[0]).toEqual({ inc: 7900, exp: 0 });
    expect(t.months[2]).toEqual({ inc: 0, exp: 1500 });
    expect(t.months[11]).toEqual({ inc: 500, exp: 0 });
    expect(t.months.reduce((a, m) => a + m.inc, 0)).toBe(t.inc);
  });
  it("totals per type and category", () => {
    expect(t.cats).toEqual([
      { type: "Expense", category: "Software and subscriptions", sum: 1500 },
      { type: "Expense", category: "Travel", sum: 0 },
      { type: "Income", category: "Photo and video", sum: 3000 },
      { type: "Income", category: "Uncategorised", sum: 500 },
      { type: "Income", category: "Website sale", sum: 4900 }
    ]);
  });
  it("is zero for a year with nothing", () => {
    const e = totals(money, "2024");
    expect([e.inc, e.exp, e.cats.length]).toEqual([0, 0, 0]);
  });
});

describe("sales in the last 12 months (VAT limit)", () => {
  const today = "2026-12-02";
  it("counts income after the same day last year, not on it", () => {
    const money = [
      r({ date: "2025-12-02", type: "Income", amount: 1000 }), // exactly one year ago: out
      r({ date: "2025-12-03", type: "Income", amount: 2000 }), // in
      r({ date: "2026-12-02", type: "Income", amount: 4000 }), // today: in
      r({ date: "2026-06-01", type: "Expense", amount: 8000 }), // expense: never
      r({ date: "2026-05-01", type: "", amount: 16000 }), // blank type is income
      r({ date: "", type: "Income", amount: 32000 }) // no date: out
    ];
    expect(sales12(money, today)).toBe(2000 + 4000 + 16000);
  });
  it("crosses the year boundary", () => {
    expect(sales12([r({ date: "2026-01-10", amount: 100 }), r({ date: "2025-12-20", amount: 50 })], "2026-02-01")).toBe(150);
  });
  it("handles 29 February", () => {
    const money = [r({ date: "2027-02-28", amount: 1 }), r({ date: "2027-03-01", amount: 10 })];
    expect(sales12(money, "2028-02-29")).toBe(10);
  });
  it("is 0 with no entries", () => expect(sales12([], today)).toBe(0));
});

describe("sorting by urgency", () => {
  it("orders Urgent, Soon, Later, Info, then by due date with no date last, and hides handled items", () => {
    const rows = [
      r({ title: "info", urgency: "Info" }),
      r({ title: "later", urgency: "Later" }),
      r({ title: "soon-nodate", urgency: "Soon", due: "" }),
      r({ title: "soon-late", urgency: "Soon", due: "2026-12-20" }),
      r({ title: "soon-early", urgency: "Soon", due: "2026-12-05" }),
      r({ title: "urgent", urgency: "Urgent" }),
      r({ title: "done-urgent", urgency: "Urgent", done: true }),
      r({ title: "no-urgency" })
    ];
    expect(sortInbox(rows).map((x) => x.title)).toEqual(["urgent", "soon-early", "soon-late", "soon-nodate", "later", "info", "no-urgency"]);
  });
  it("puts overdue items first in the inbox list", () => {
    const rows = [r({ title: "urgent", urgency: "Urgent" }), r({ title: "late-later", urgency: "Later", due: "2026-11-01" })];
    expect(sortRows("inbox", rows, "2026-12-02").map((x) => x.title)).toEqual(["late-later", "urgent"]);
  });
  it("puts overdue mail follow-ups first, but not replied ones", () => {
    const rows = [
      r({ company: "A", status: "Replied", follow: "2026-11-01" }),
      r({ company: "B", status: "Draft", follow: "" }),
      r({ company: "C", status: "Sent", follow: "2026-11-30" })
    ];
    expect(sortRows("mails", rows, "2026-12-02").map((x) => x.company)).toEqual(["C", "A", "B"]);
  });
});

describe("CSV export", () => {
  const money = [
    r({ date: "2026-03-01", type: "Expense", amount: 1200, category: "Travel", description: "Train; Oslo", customer: "Vy", vat: 0, receipt: "Mail", paidBy: "Card" }),
    r({ date: "2026-01-15", type: "", amount: 4900, category: "Website sale", description: 'Site "Basic"', customer: "Fjellro Gard", vat: "", receipt: "", paidBy: "" }),
    r({ date: "2025-12-31", type: "Income", amount: 1, description: "Last year" }),
    r({ date: "2026-05-05", type: "Income", amount: 10, description: "Line one\nline two" })
  ];
  const csv = moneyCsv(money, "2026");
  const lines = csv.split("\r\n");

  it("has the header and one line per entry of the year, oldest first", () => {
    expect(lines[0]).toBe("Date;Type;Amount;Category;Description;Customer or seller;VAT included;Receipt;Paid with");
    expect(lines[1]).toBe('2026-01-15;Income;4900;Website sale;"Site ""Basic""";Fjellro Gard;;;');
    expect(lines[2]).toBe('2026-03-01;Expense;1200;Travel;"Train; Oslo";Vy;0;Mail;Card');
    expect(csv).not.toContain("Last year");
  });
  it("quotes line breaks so the row stays one record", () => {
    expect(csv.endsWith('2026-05-05;Income;10;;"Line one\nline two";;;;')).toBe(true);
  });
  it("is only the header for an empty year", () => {
    expect(moneyCsv(money, "2020")).toBe("Date;Type;Amount;Category;Description;Customer or seller;VAT included;Receipt;Paid with");
  });
});

describe("importing data", () => {
  let id = 0;
  const newId = () => "new" + id++;
  it("reads the original seed.json without losing anything", () => {
    const seed = JSON.parse(fs.readFileSync("seed.json", "utf8"));
    const s = normalizeStore(seed, newId);
    expect(s.inbox).toHaveLength(10);
    expect(s.customers).toHaveLength(11);
    expect(s.money).toEqual([]);
    expect(s.reviews).toEqual([]);
    expect(s.customers[0]).toEqual(seed.customers[0]);
    expect(s.settings).toEqual({ theme: "system", backupDir: "" });
  });
  it("gives new ids to rows without one or with a duplicate", () => {
    const s = normalizeStore({ orders: [{ item: "a" }, { id: "x", item: "b" }, { id: "x", item: "c" }] }, newId);
    expect(new Set(s.orders.map((o) => o.id)).size).toBe(3);
    expect(s.orders[1].id).toBe("x");
  });
  it("refuses files that are not this app's data", () => {
    expect(() => normalizeStore([], newId)).toThrow();
    expect(() => normalizeStore({ hello: 1 }, newId)).toThrow(/none of the sections/);
    expect(() => normalizeStore({ inbox: [{ title: { html: "<b>" } }] }, newId)).toThrow(/not plain text/);
    expect(() => normalizeStore({ inbox: "x" }, newId)).toThrow();
  });
});
