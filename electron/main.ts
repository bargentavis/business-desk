import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isoToday, normalizeStore } from "../src/shared/logic.js";
import type { Settings } from "../src/shared/schema.js";
import { clipboardFiles, forget, keepReceipt, MAX_FILES, MAX_PDF, readInvoices } from "./invoices.js";
import { DataFile, writeAtomic } from "./store.js";

// Tests point this at a temp folder so they never touch real data.
if (process.env.BD_DATA_DIR) app.setPath("userData", process.env.BD_DATA_DIR);
// Date pickers show day/month/year instead of the US order.
app.commandLine.appendSwitch("lang", "en-GB");

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
let win: BrowserWindow | null = null;
let db: DataFile;

const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 400, minHeight: 480, show: false, title: "Business Desk",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#16191b" : "#f6f6f4",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.once("ready-to-show", () => win?.show());
  // The page may never navigate away or open windows; links go to the user's browser through link:open.
  win.webContents.on("will-navigate", (e, url) => { if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (DEV_URL) win.loadURL(DEV_URL); else win.loadFile(path.join(__dirname, "../../dist/index.html"));
}

function handlers() {
  ipcMain.handle("db:load", () => {
    try { return { ok: true, ...db.load(isoToday()), dataDir: db.dir }; } catch (e) { return fail(e); }
  });
  ipcMain.handle("db:check", () => db.checkExternal());
  ipcMain.handle("db:save", (_e, store: unknown) => {
    try { return { ok: true, ...db.save(store, isoToday()) }; } catch (e) { return fail(e); }
  });
  ipcMain.handle("csv:save", async (_e, year: unknown, text: unknown) => {
    try {
      if (!/^\d{4}$/.test(String(year)) || typeof text !== "string") throw new Error("Bad CSV request.");
      const r = await dialog.showSaveDialog(win!, {
        title: "Save money entries as CSV", defaultPath: path.join(app.getPath("documents"), `regnskap-${year}.csv`),
        filters: [{ name: "CSV", extensions: ["csv"] }]
      });
      if (r.canceled || !r.filePath) return { ok: true, canceled: true };
      fs.writeFileSync(r.filePath, "﻿" + text, "utf8"); // BOM so Excel reads æøå correctly
      return { ok: true, path: r.filePath };
    } catch (e) { return fail(e); }
  });
  ipcMain.handle("json:export", async (_e, store: unknown) => {
    try {
      const clean = normalizeStore(store, randomUUID);
      const r = await dialog.showSaveDialog(win!, {
        title: "Export all data", defaultPath: path.join(app.getPath("documents"), `business-desk-${isoToday()}.json`),
        filters: [{ name: "JSON", extensions: ["json"] }]
      });
      if (r.canceled || !r.filePath) return { ok: true, canceled: true };
      writeAtomic(r.filePath, JSON.stringify(clean, null, 1));
      return { ok: true, path: r.filePath };
    } catch (e) { return fail(e); }
  });
  ipcMain.handle("json:import", async () => {
    try {
      const r = await dialog.showOpenDialog(win!, { title: "Import data", properties: ["openFile"], filters: [{ name: "JSON", extensions: ["json"] }] });
      if (r.canceled || !r.filePaths[0]) return { ok: true, canceled: true };
      const file = r.filePaths[0];
      if (fs.statSync(file).size > 50 * 1024 * 1024) throw new Error("The file is larger than 50 MB, which is too big to be Business Desk data.");
      let parsed: unknown;
      try { parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); } catch { throw new Error("The file is not valid JSON."); }
      return { ok: true, store: normalizeStore(parsed, randomUUID), path: file };
    } catch (e) { return fail(e); }
  });
  ipcMain.handle("folder:choose", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Choose a folder for extra backups", properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle("folder:show", () => shell.openPath(db.dir));
  ipcMain.handle("link:open", async (_e, url: unknown) => {
    try {
      const u = new URL(String(url));
      if (u.protocol !== "https:") return false;
      await shell.openExternal(u.href);
      return true;
    } catch { return false; }
  });
  const receipts = () => path.join(db.dir, "receipts");
  const readPaths = (paths: string[]) => readInvoices(paths.filter((p) => /\.pdf$/i.test(p)).slice(0, MAX_FILES).map((p) => ({
    name: path.basename(p), data: fs.statSync(p).size > MAX_PDF ? new Uint8Array(MAX_PDF + 1) : new Uint8Array(fs.readFileSync(p))
  })), receipts());
  ipcMain.handle("invoice:read", (_e, files: unknown) =>
    readInvoices((Array.isArray(files) ? files : []).map((f) => ({ name: String(f?.name ?? ""), data: f?.data })), receipts()));
  ipcMain.handle("invoice:clipboard", async () => readPaths((await clipboardFiles()).filter((p) => fs.existsSync(p))));
  ipcMain.handle("invoice:choose", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Choose invoice PDFs", properties: ["openFile", "multiSelections"], filters: [{ name: "PDF", extensions: ["pdf"] }] });
    return r.canceled ? [] : readPaths(r.filePaths);
  });
  ipcMain.handle("invoice:forget", (_e, token: unknown) => forget(String(token)));
  ipcMain.handle("receipt:keep", (_e, token: unknown, date: unknown, who: unknown) => {
    try {
      let extra = "";
      try { extra = JSON.parse(fs.readFileSync(db.file, "utf8")).settings?.backupDir ?? ""; } catch { /* no extra folder */ }
      return { ok: true, ...keepReceipt(String(token), String(date), String(who ?? ""), receipts(), extra || undefined) };
    } catch (e) { return fail(e); }
  });
  ipcMain.handle("receipt:open", async (_e, p: unknown) => {
    const file = String(p ?? "");
    if (!/\.pdf$/i.test(file) || !path.isAbsolute(file) || !fs.existsSync(file)) return false;
    return (await shell.openPath(file)) === "";
  });
  ipcMain.handle("client-folder:choose", async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Choose the folder for this customer", properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle("client-folder:open", async (_e, dir: unknown) => {
    const d = String(dir ?? "");
    try { if (!path.isAbsolute(d) || !fs.statSync(d).isDirectory()) return false; } catch { return false; }
    return (await shell.openPath(d)) === "";
  });
  ipcMain.handle("app:restart", () => { app.relaunch(); app.exit(0); });
  ipcMain.handle("theme:set", (_e, theme: Settings["theme"]) => {
    nativeTheme.themeSource = theme === "light" || theme === "dark" ? theme : "system";
  });
}

/**
 * Running straight from the project folder (the Start menu shortcut), a rebuild (`npm run build:app`) replaces dist/ and
 * dist-electron/. Once the build has been quiet for 2 seconds and dist/index.html is back, the window offers a restart.
 */
function watchForNewBuild() {
  if (app.isPackaged || DEV_URL || (process.env.BD_DATA_DIR && !process.env.BD_WATCH)) return; // installed copies and tests don't update this way
  const root = app.getAppPath(), page = path.join(root, "dist", "index.html");
  let timer: NodeJS.Timeout | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (fs.existsSync(page)) win?.webContents.send("update:ready"); }, 2000);
  };
  for (const d of ["dist", "dist-electron"]) {
    try { fs.watch(path.join(root, d), { recursive: true }, changed); } catch { /* folder missing: nothing to watch */ }
  }
}

// Two windows writing the same file would lose changes, so only one copy of the app may run.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    db = new DataFile(app.getPath("userData"), path.join(app.getAppPath(), "seed.json"), randomUUID);
    Menu.setApplicationMenu(null);
    // Nothing may reach the network: only the app's own files (and the dev server while developing).
    session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
      const ok = d.url.startsWith("file:") || d.url.startsWith("devtools:") || d.url.startsWith("data:") || (!!DEV_URL && (d.url.startsWith(DEV_URL) || d.url.startsWith(DEV_URL.replace(/^http/, "ws"))));
      cb({ cancel: !ok });
    });
    handlers();
    createWindow();
    watchForNewBuild();
  });
  app.on("window-all-closed", () => app.quit());
}
