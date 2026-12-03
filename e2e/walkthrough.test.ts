// Drives the real built app: add, edit and delete one item in every section, plus the cross-cutting checks.
// Uses a throwaway data folder (BD_DATA_DIR), never the real one. Run with: npm run e2e
import { _electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// @ts-expect-error plain .mjs test helper without types
import { makePdf } from "../tests/fixtures/make-pdf.mjs";

const ROOT = path.resolve(__dirname, "..");
const SHOTS = path.join(ROOT, "e2e", "shots");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bd-e2e-"));
const outside: string[] = [];
let app: ElectronApplication;
let page: Page;

async function launch() {
  app = await _electron.launch({ args: [ROOT], cwd: ROOT, env: { ...process.env, BD_DATA_DIR: dataDir, BD_WATCH: "1" } });
  page = await app.firstWindow();
  page.on("request", (r) => { if (!/^(file|data|devtools):/.test(r.url())) outside.push(r.url()); });
  await page.setViewportSize({ width: 1320, height: 860 });
  await page.locator("#page-title").waitFor();
}
const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, name + ".png") });
const saved = () => page.locator("#save-status", { hasText: "All changes saved" }).waitFor();
async function go(label: string) {
  await page.locator(".nav-item", { has: page.locator("span", { hasText: new RegExp(`^${label}$`) }) }).click();
  await page.locator("#page-title", { hasText: label }).waitFor();
}
const row = (text: string) => page.locator(`#content .rowbtn`, { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
const disk = () => JSON.parse(fs.readFileSync(path.join(dataDir, "data.json"), "utf8"));
async function noSideScroll(where: string) {
  const r = await page.evaluate(() => {
    const m = document.querySelector(".main") as HTMLElement, p = document.querySelector(".panel") as HTMLElement;
    return { doc: document.documentElement.scrollWidth - window.innerWidth, main: m.scrollWidth - m.clientWidth, panel: p.hidden ? 0 : p.scrollWidth - p.clientWidth };
  });
  expect(r, where).toEqual({ doc: 0, main: 0, panel: 0 });
}

/** One full add → edit → delete → undo → delete round in a section. */
async function crud(label: string, fill: Record<string, string>, main: string, edited: string, selects: Record<string, string> = {}) {
  await go(label);
  const before = (await page.locator("#content tbody tr").count());
  await page.locator("#add-btn").click();
  for (const [k, v] of Object.entries(fill)) await page.locator("#f-" + k).fill(v);
  for (const [k, v] of Object.entries(selects)) await page.locator("#f-" + k).selectOption(v);
  await page.locator("#panel-save").click();
  await row(main).waitFor();
  await saved();
  expect(await page.locator("#content tbody tr").count()).toBe(before + 1);
  await shot(`${label.toLowerCase()}-added`);

  await page.locator("#panel-edit").click();
  const mainKey = Object.keys(fill).find((k) => fill[k] === main)!;
  await page.locator("#f-" + mainKey).fill(edited);
  await page.locator("#panel-save").click();
  await row(edited).waitFor();
  await saved();

  await page.locator("#panel-delete").click();
  await page.locator("#panel-delete", { hasText: "Click again to delete" }).waitFor();
  expect(await row(edited).count(), "first click must not delete").toBe(1);
  await page.locator("#panel-delete").click();
  await row(edited).waitFor({ state: "detached" });
  await page.locator(".toast button", { hasText: "Undo" }).click();
  await row(edited).waitFor();
  await row(edited).click();
  await page.locator("#panel-delete").click();
  await page.locator("#panel-delete").click();
  await row(edited).waitFor({ state: "detached" });
  await saved();
  expect(await page.locator("#content tbody tr").count()).toBe(before);
}

beforeAll(async () => { fs.mkdirSync(SHOTS, { recursive: true }); await launch(); });
afterAll(async () => { await app?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

describe("Business Desk walkthrough", () => {
  it("imports seed.json on first launch", async () => {
    const d = disk();
    expect([d.inbox.length, d.customers.length, d.orders.length, d.money.length, d.equipment.length, d.domains.length, d.sites.length, d.mails.length, d.reviews.length])
      .toEqual([10, 11, 3, 0, 3, 3, 7, 5, 0]);
    await shot("overview");
  });

  it("Inbox: add, edit, delete, tick off", async () => {
    await crud("Inbox", { title: "E2E to-do", about: "Test" }, "E2E to-do", "E2E to-do edited", { urgency: "Urgent" });
    await page.locator("#done-upload-drafts").click();
    await page.locator("#done-upload-drafts").waitFor({ state: "detached" }); // handled items leave the open list
    await saved();
    expect(disk().inbox.filter((m: { done: boolean }) => m.done)).toHaveLength(1);
    await page.locator(".toast button", { hasText: "Undo" }).click();
    await saved();
    expect(disk().inbox.filter((m: { done: boolean }) => m.done)).toHaveLength(0);
  });

  it("Customers: add, edit, delete through the customer's own page", async () => {
    await go("Customers");
    await page.locator("#add-btn").click();
    await page.locator("#f-name").fill("E2E Company AS");
    await page.locator("#f-email").fill("post@e2e.test");
    await page.locator("#panel-save").click();
    await page.locator("#page-title", { hasText: "E2E Company AS" }).waitFor();
    await saved();
    await page.locator("#client-edit").click();
    await page.locator("#f-name").fill("E2E Company Edited AS");
    await page.locator("#panel-save").click();
    await page.locator("#page-title", { hasText: "E2E Company Edited AS" }).waitFor();
    await page.locator("#client-delete").click();
    await page.locator("#client-delete", { hasText: "Click again" }).waitFor();
    await page.locator("#client-delete").click();
    await page.locator("#page-title", { hasText: "Customers" }).waitFor();
    expect(await row("E2E Company Edited AS").count()).toBe(0);
    await page.locator(".toast button", { hasText: "Undo" }).click();
    await row("E2E Company Edited AS").click();
    await page.locator("#client-delete").click(); await page.locator("#client-delete").click();
    await page.locator("#page-title", { hasText: "Customers" }).waitFor();
    await saved();
    expect(disk().customers.some((c: { name: string }) => c.name.startsWith("E2E"))).toBe(false);
  });

  it("Orders: add, edit, delete; marking paid offers a Money entry", async () => {
    await crud("Orders", { item: "E2E order", customer: "E2E Company AS", price: "4 900" }, "E2E order", "E2E order edited");
    await row("Website, introductory price").click();
    await page.locator("#panel-edit").click();
    await page.locator("#f-status").selectOption("Paid");
    await page.locator("#panel-save").click();
    await page.locator("#paid-add").click();
    await page.locator("#page-title", { hasText: "Money" }).waitFor();
    expect(await page.locator("#f-amount").inputValue()).toBe("4900");
    expect(await page.locator("#f-type").inputValue()).toBe("Income");
    await page.locator("#f-category").selectOption("Website sale");
    await page.locator("#panel-save").click();
    await row("Website, introductory price").waitFor();
    await saved();
    expect(await page.locator(".stat dd").first().textContent()).toBe("4 900 kr");
  });

  it("Customer page: not done and done, add from the page, log, linked folder, progress", async () => {
    await go("Customers");
    await row("Fjellro Gard").click();
    await page.locator("#page-title", { hasText: "Fjellro Gard" }).waitFor();
    const notDone = page.locator(".card", { has: page.locator("h2", { hasText: /^Not done/ }) });
    const done = page.locator(".card", { has: page.locator("h2", { hasText: /^Done/ }) });
    await notDone.locator("button", { hasText: "Get the Airbnb listing link" }).waitFor();
    await notDone.locator("button", { hasText: "Photo and drone day" }).waitFor();
    await done.locator("button", { hasText: "Website, introductory price" }).waitFor(); // paid in the Orders step
    await page.locator(".card", { hasText: "Missing information" }).locator(".sub", { hasText: "renewal date" }).waitFor();
    await page.locator(".progress", { hasText: /\d+ of \d+ done/ }).first().waitFor();
    await shot("client-page");

    // ticking a to-do here moves it to Done
    await page.locator("#fdone-fjellro-confirm").check();
    await done.locator("button", { hasText: "Confirm the open facts" }).waitFor();
    await saved();

    // + To-do fills in the customer; the new to-do shows under Not done
    await page.locator("#client-todo").click();
    expect(await page.locator("#f-about").inputValue()).toBe("Fjellro Gard");
    await page.locator("#f-title").fill("Send the photo-day date");
    await page.locator("#panel-save").click();
    await notDone.locator("button", { hasText: "Send the photo-day date" }).waitFor();
    await page.keyboard.press("Escape");

    // log lines get today's date
    await page.locator("#log-input").fill("Reviewed the site with them");
    await page.keyboard.press("Enter");
    await page.locator(".log", { hasText: "Reviewed the site with them" }).waitFor();
    await saved();
    expect(disk().customers.find((c: { id: string }) => c.id === "fjellro").log).toMatch(/^\d{1,2} \w{3} \d{4} – Reviewed the site with them$/);

    // a folder on this PC can be linked and opened
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, dataDir);
    await page.locator("#choose-folder").click();
    await page.locator(".card code", { hasText: dataDir }).waitFor();
    await app.evaluate(({ shell }) => { (globalThis as { opened?: string }).opened = ""; shell.openPath = async (p: string) => { (globalThis as { opened?: string }).opened = p; return ""; }; });
    await page.locator("#open-folder").click();
    await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe(dataDir);
    await shot("client-page-filled");

    await page.locator("#back-btn").click();
    await page.locator("#page-title", { hasText: "Customers" }).waitFor();
    await page.locator("#content tr", { hasText: "Fjellro Gard" }).locator(".progress", { hasText: /of \d+ done/ }).waitFor();
    await shot("customers-progress");
  });

  it("Money: add, edit, delete; totals and CSV export", async () => {
    await crud("Money", { amount: "1 500", description: "E2E expense", customer: "Shop" }, "E2E expense", "E2E expense edited", { type: "Expense", category: "Equipment" });
    const csvPath = path.join(dataDir, "export.csv");
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, csvPath);
    await page.locator("#csv-btn").click();
    await page.locator(".toast", { hasText: "Saved" }).waitFor();
    const csv = fs.readFileSync(csvPath, "utf8");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(';Income;4900;Website sale;"Website, introductory price";Fjellro Gard;');
    await expect(page.locator(".note", { hasText: "This page is a record, not tax advice." }).count()).resolves.toBe(1);
    await shot("money");
  });

  it("Equipment: add, edit, delete", () => crud("Equipment", { name: "E2E tripod", price: "1200" }, "E2E tripod", "E2E tripod edited", { category: "Camera" }));
  it("Domains: add, edit, delete", () => crud("Domains", { domain: "e2e-test.no", renews: "2027-01-15" }, "e2e-test.no", "e2e-edited.no"));
  it("Sites: add, edit, delete; non-https address refused", async () => {
    await go("Sites");
    await page.locator("#add-btn").click();
    await page.locator("#f-name").fill("Bad site");
    await page.locator("#f-url").fill("http://insecure.test");
    await page.locator("#panel-save").click();
    await page.locator(".form-error", { hasText: "https://" }).waitFor();
    await page.locator(".panel .btn", { hasText: "Cancel" }).click();
    await crud("Sites", { name: "E2E site", url: "https://e2e.test" }, "E2E site", "E2E site edited");
  });
  it("Mails: add, edit, delete", () => crud("Mails", { company: "E2E Mail AS", subject: "Hello" }, "E2E Mail AS", "E2E Mail Edited AS"));
  it("Reviews: add, edit, delete (empty section shows its Add button first)", async () => {
    await go("Reviews");
    await page.locator(".empty .btn", { hasText: "Add review" }).waitFor();
    await shot("reviews-empty");
    await crud("Reviews", { customer: "E2E Reviewer", text: "Very good work.\nWould buy again.", rating: "5" }, "E2E Reviewer", "E2E Reviewer Edited");
  });

  it("stores typed text as text, never as HTML", async () => {
    await go("Customers");
    await page.locator("#add-btn").click();
    await page.locator("#f-name").fill('<img src=x onerror="document.title=\'pwned\'">');
    await page.locator("#panel-save").click();
    await page.locator("#page-title", { hasText: '<img src=x onerror="document.title=\'pwned\'">' }).waitFor();
    await page.locator("#log-input").fill("<b>bold?</b>"); await page.keyboard.press("Enter");
    await page.locator(".log", { hasText: "<b>bold?</b>" }).waitFor();
    expect(await page.locator(".main img, .panel img, .main b").count()).toBe(0);
    expect(await page.title()).toBe("Business Desk");
    await page.locator("#client-delete").click(); await page.locator("#client-delete").click();
    await saved();
  });

  it("keyboard: N opens a new item, Esc asks before dropping typed text, Ctrl+K finds records", async () => {
    await go("Orders");
    await page.locator("#page-title").focus();
    await page.keyboard.press("n");
    await page.locator("#panel-title", { hasText: "Add order" }).waitFor();
    expect(await page.locator("#f-item").inputValue(), "N must not be typed into the field").toBe("");
    await page.locator("#f-item").fill("half typed");
    await page.keyboard.press("Escape");
    await page.locator(".panel .callout", { hasText: "not saved" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".panel").waitFor({ state: "hidden" });

    await page.keyboard.press("Control+k");
    await page.keyboard.type("airbnb");
    await page.locator(".qs-results li.active", { hasText: "Get the Airbnb listing link" }).waitFor();
    await shot("quick-search");
    await page.keyboard.press("Enter");
    await page.locator("#page-title", { hasText: "Inbox" }).waitFor();
    await page.locator("#panel-title", { hasText: "Get the Airbnb listing link" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".panel").waitFor({ state: "hidden" });
  });

  it("no sideways scrolling on any screen, wide or narrow, with or without the panel", async () => {
    const screens = ["Overview", "Inbox", "Customers", "Orders", "Mails", "Reviews", "Money", "Equipment", "Sites", "Domains", "Settings"];
    for (const width of [1320, 900, 560, 420]) {
      await page.setViewportSize({ width, height: 860 });
      for (const s of screens) {
        if (width <= 760) { await page.locator(".menu-btn").click(); }
        await go(s);
        await noSideScroll(`${s} at ${width}px`);
        if (!["Overview", "Settings", "Reviews"].includes(s) && await page.locator("#content .rowbtn").count()) {
          await page.locator("#content .rowbtn").first().click();
          await noSideScroll(`${s} with panel at ${width}px`);
          await page.keyboard.press("Escape");
        }
      }
      if (width <= 760) await page.locator(".menu-btn").click();
      await go("Customers");
      await shot(`customers-${width}px`);
    }
    await page.setViewportSize({ width: 1320, height: 860 });
  });

  it("dark theme, export and import from Settings", async () => {
    await go("Settings");
    await page.locator("#theme-dark").check();
    await go("Overview"); await shot("overview-dark");
    await go("Customers"); await row("Fjellro Gard").click(); await shot("customers-dark"); await page.keyboard.press("Escape");
    await go("Settings");
    await page.locator("#theme-system").check();

    const out = path.join(dataDir, "export.json");
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, out);
    await page.locator("#export-btn").click();
    await page.locator("[role=status]", { hasText: "Exported to" }).waitFor();
    const exported = JSON.parse(fs.readFileSync(out, "utf8"));
    expect(exported.money).toHaveLength(1);

    const seed = path.join(ROOT, "seed.json");
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, seed);
    await page.locator("#import-btn").click();
    await page.locator("#import-confirm").click();
    expect(disk().money, "first click must not import").toHaveLength(1);
    await page.locator("#import-confirm").click();
    await saved();
    expect(disk().money).toHaveLength(0);

    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, out);
    await page.locator("#import-btn").click();
    await page.locator("#import-confirm").click(); await page.locator("#import-confirm").click();
    await saved();
    expect(disk().money).toHaveLength(1);
  });

  it("Claude connection: a to-do added through the server appears in the open app and is kept", async () => {
    const { spawn } = await import("node:child_process");
    const srv = spawn(process.execPath, [path.join(ROOT, "dist-electron", "mcp", "server.js")], { env: { ...process.env, BD_DATA_DIR: dataDir } });
    let buf = "";
    const replies: Record<number, { result?: { content?: { text: string }[]; tools?: { name: string }[] } }> = {};
    srv.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies[m.id] = m; } });
    const send = async (id: number, method: string, params: object) => {
      srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      for (let t = 0; t < 100 && !replies[id]; t++) await new Promise((r) => setTimeout(r, 50));
      return replies[id];
    };
    const init = await send(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "business-desk" } });
    srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    expect((await send(2, "tools/list", {})).result!.tools!.map((t) => t.name)).toEqual(["business_overview", "list_section", "search", "add_todo"]);

    await go("Inbox");
    const r = await send(3, "tools/call", { name: "add_todo", arguments: { title: "Added by Claude", urgency: "Urgent" } });
    expect(r.result!.content![0].text).toContain("Added to the inbox");
    await row("Added by Claude").waitFor({ timeout: 5000 });
    await page.locator(".toast", { hasText: "Added from Claude" }).waitFor();
    await shot("claude-added");

    // the user's next change must not overwrite it
    await page.locator("#done-fjellro-airbnb").click();
    await saved();
    const inbox = disk().inbox as { title: string; done: boolean; id: string }[];
    expect(inbox.some((m) => m.title === "Added by Claude")).toBe(true);
    expect(inbox.find((m) => m.id === "fjellro-airbnb")!.done).toBe(true);
    srv.kill();
  });

  it("invoice PDFs: paste, drop and Explorer copy each open the box; one click saves with a kept receipt", async () => {
    const b64 = (lines: string[]) => Buffer.from(makePdf(lines)).toString("base64");
    const domeneshop = b64(["Domeneshop AS", "Org.nr 979 821 344 MVA", "Faktura nr 123456", "Fakturadato: 02.12.2026", "Til: Ola Nordmann", "nordmann.no 12 mnd 189,00", "Herav mva 25 % 47,25", "Å betale 236,25 kr"]);
    const sale = b64(["FAKTURA", "Nordmann Digital", "Kunde:", "Fjellro Gard", "Fakturanr 1001", "Dato 01.12.2026", "Nettside 4 900,00", "Totalt å betale kr 4 900,00"]);
    const send = (kind: "paste" | "drop", files: { name: string; b64: string }[]) => page.evaluate(({ kind, files }) => {
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: "application/pdf" }));
      if (kind === "paste") document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
      else window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true }));
    }, { kind, files });
    const moneyBefore = disk().money.length;

    // 1. Paste on the Overview: fields come from the PDF; Expense saves it and moves to Money.
    await go("Overview");
    await send("paste", [{ name: "domeneshop.pdf", b64: domeneshop }]);
    await page.locator("#inv-title", { hasText: "Add invoice" }).waitFor();
    expect(await page.locator("#inv-date").inputValue()).toBe("2026-12-02");
    expect(await page.locator("#inv-amount").inputValue()).toBe("236,25");
    expect(await page.locator("#inv-vat").inputValue()).toBe("47,25");
    expect(await page.locator("#inv-party").inputValue()).toBe("Domeneshop AS");
    expect(await page.locator("#inv-description").inputValue()).toBe("Invoice 123456");
    await shot("invoice-box");
    await page.locator("#inv-expense").click();
    await page.locator(".toast", { hasText: /Expense saved: 236\skr, Domeneshop AS, Hosting and domains/ }).waitFor();
    await page.locator("#page-title", { hasText: "Money" }).waitFor();
    await saved();
    const exp = disk().money.find((m: { description: string }) => m.description === "Invoice 123456");
    expect(exp).toMatchObject({ type: "Expense", amount: 236.25, vat: 47.25, date: "2026-12-02", category: "Hosting and domains", customer: "Domeneshop AS" });
    expect(exp.receipt).toBe(path.join(dataDir, "receipts", "2026", "2026-12-02-Domeneshop-AS.pdf"));
    expect(fs.existsSync(exp.receipt)).toBe(true);

    // The entry's panel opens the kept PDF.
    await app.evaluate(({ shell }) => { (globalThis as { opened?: string }).opened = ""; shell.openPath = async (p: string) => { (globalThis as { opened?: string }).opened = p; return ""; }; });
    await row("Invoice 123456").click();
    await page.locator("#open-receipt").click();
    await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe(exp.receipt);
    await page.keyboard.press("Escape");

    // 2. Drop two at once: an income invoice takes the customer, the repeated PDF is flagged and skipped.
    await send("drop", [{ name: "salg.pdf", b64: sale }, { name: "again.pdf", b64: domeneshop }]);
    await page.locator("#inv-count", { hasText: "1 of 2" }).waitFor();
    await page.locator("#inv-income").click();
    await page.locator("#inv-count", { hasText: "2 of 2" }).waitFor();
    await page.locator(".inv .callout", { hasText: "added before" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".inv").waitFor({ state: "hidden" });
    await saved();
    const inc = disk().money.find((m: { description: string }) => m.description === "Invoice 1001");
    expect(inc).toMatchObject({ type: "Income", amount: 4900, customer: "Fjellro Gard", category: "Website sale" });
    expect(disk().money.length).toBe(moneyBefore + 2);

    // 3. A file really copied in Explorer (on the Windows clipboard) and pasted with Ctrl+V.
    if (process.platform === "win32") {
      const file = path.join(dataDir, "copied invoice.pdf");
      fs.writeFileSync(file, makePdf(["Elkjøp Norge AS", "Kjøpsdato 05.12.2026", "Røde Wireless Go 2 990,00", "Totalt 2 990,00"]));
      const { execFileSync } = await import("node:child_process");
      execFileSync("powershell.exe", ["-NoProfile", "-Command", `Set-Clipboard -Path '${file.replace(/'/g, "''")}'`]);
      await page.locator("#page-title").focus();
      await page.keyboard.press("Control+v");
      await page.locator("#inv-title", { hasText: "Add invoice" }).waitFor({ timeout: 10000 });
      expect(await page.locator("#inv-amount").inputValue()).toBe("2990");
      await page.locator("#inv-skip").click();
      await page.locator(".inv").waitFor({ state: "hidden" });
      expect(disk().money.length).toBe(moneyBefore + 2);
    }

    // Undo after a save removes the entry again.
    await send("paste", [{ name: "salg2.pdf", b64: sale }]);
    await page.locator("#inv-income").click();
    await page.locator(".toast button", { hasText: "Undo" }).click();
    await saved();
    expect(disk().money.length).toBe(moneyBefore + 2);
  });

  it("offers a restart when a new build lands in the project folder", async () => {
    const index = path.join(ROOT, "dist", "index.html");
    fs.writeFileSync(index, fs.readFileSync(index)); // what `npm run build:app` does, without changing anything
    await page.locator("#restart-btn").waitFor({ timeout: 10000 });
    await shot("update-ready");
  });

  it("keeps data after a restart and writes today's backup", async () => {
    await app.close();
    await launch();
    await go("Money");
    await row("Website, introductory price").waitFor();
    const backups = fs.readdirSync(path.join(dataDir, "backups"));
    expect(backups.length).toBe(1);
    expect(backups[0]).toMatch(/^data-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it("made no network requests", () => {
    expect(outside).toEqual([]);
  });
});
