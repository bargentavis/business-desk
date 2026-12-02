// The data file: one JSON file, written atomically, with one dated backup per day (14 kept).
import fs from "node:fs";
import path from "node:path";
import { normalizeStore } from "../src/shared/logic.js";
import { COLLS, type Store } from "../src/shared/schema.js";

export const KEEP_BACKUPS = 14;
const BACKUP_NAME = /^data-\d{4}-\d{2}-\d{2}\.json$/;

/** Write to a temp file, flush it to disk, then rename over the real file, so a crash never leaves half a file. */
export function writeAtomic(file: string, text: string): void {
  const tmp = file + ".tmp";
  const fd = fs.openSync(tmp, "w");
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

/** Copy the current data file to <dir>/data-<today>.json if today has no copy yet, then keep only the newest 14. */
export function dailyBackup(file: string, dir: string, today: string): void {
  if (!fs.existsSync(file)) return;
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `data-${today}.json`);
  if (!fs.existsSync(target)) fs.copyFileSync(file, target);
  const old = fs.readdirSync(dir).filter((n) => BACKUP_NAME.test(n)).sort().reverse().slice(KEEP_BACKUPS);
  for (const n of old) fs.unlinkSync(path.join(dir, n));
}

export class DataFile {
  readonly file: string;
  readonly backups: string;
  constructor(readonly dir: string, private seedPath: string, private newId: () => string) {
    this.file = path.join(dir, "data.json");
    this.backups = path.join(dir, "backups");
  }

  private read(file: string): Store {
    return normalizeStore(JSON.parse(fs.readFileSync(file, "utf8")), this.newId);
  }

  /** Backups to the app folder always, and to the folder the user picked (suggestion 3). Returns a warning if the extra copy failed. */
  private backup(store: Store | null, today: string): string | undefined {
    dailyBackup(this.file, this.backups, today);
    const extra = store?.settings.backupDir;
    if (!extra) return;
    try { dailyBackup(this.file, extra, today); }
    catch (e) { return `The extra backup to ${extra} failed: ${(e as Error).message}`; }
  }

  load(today: string): { store: Store; warning?: string } {
    fs.mkdirSync(this.dir, { recursive: true });
    let warning: string | undefined;
    let store: Store;
    if (fs.existsSync(this.file)) {
      try {
        store = this.read(this.file);
      } catch (e) {
        // Never overwrite a broken file: set it aside and fall back to the newest backup.
        const aside = path.join(this.dir, `data.broken-${Date.now()}.json`);
        fs.renameSync(this.file, aside);
        const latest = fs.existsSync(this.backups) ? fs.readdirSync(this.backups).filter((n) => BACKUP_NAME.test(n)).sort().pop() : undefined;
        if (!latest) throw new Error(`The data file could not be read (${(e as Error).message}) and there is no backup. It was kept as ${aside}.`);
        store = this.read(path.join(this.backups, latest));
        writeAtomic(this.file, JSON.stringify(store, null, 1));
        warning = `The data file could not be read, so the backup from ${latest.slice(5, 15)} was loaded. The broken file was kept as ${aside}.`;
      }
    } else {
      store = fs.existsSync(this.seedPath)
        ? this.read(this.seedPath)
        : normalizeStore({ inbox: [] }, this.newId);
      writeAtomic(this.file, JSON.stringify(store, null, 1));
    }
    this.remember(this.diskText() ?? "", store);
    return { store, warning: warning ?? this.backup(store, today) };
  }

  // Outside writers (the Claude connection in mcp/server.ts) can add records while the app is open.
  // `mine` is the file text this app last wrote or read; `seen` is every record the window has been given.
  private mine = "";
  private seen = new Set<string>();
  private remember(text: string, store: Store) {
    this.mine = text;
    this.seen = new Set(COLLS.flatMap((c) => store[c].map((r) => c + ":" + r.id)));
  }
  private diskText(): string | null {
    try { return fs.readFileSync(this.file, "utf8"); } catch { return null; }
  }

  /** If someone else changed the file since we last touched it, return their version for the window. */
  checkExternal(): Store | null {
    const text = this.diskText();
    if (text === null || text === this.mine) return null;
    try {
      const store = this.read(this.file);
      this.mine = text;
      for (const c of COLLS) for (const r of store[c]) this.seen.add(c + ":" + r.id);
      return store;
    } catch { return null; } // half-visible or broken outside write: ignore, the next check or save handles it
  }

  /** Saves the window's data. Records added from outside that the window has not seen yet are kept, not overwritten. */
  save(input: unknown, today: string): { warning?: string; merged?: Store } {
    const store = normalizeStore(input, this.newId);
    let merged = false;
    const text = this.diskText();
    if (text !== null && this.mine && text !== this.mine) {
      try {
        const outside = this.read(this.file);
        for (const c of COLLS) {
          const have = new Set(store[c].map((r) => r.id));
          for (const r of outside[c]) if (!have.has(r.id) && !this.seen.has(c + ":" + r.id)) { store[c].push(r); merged = true; }
        }
      } catch { /* unreadable outside write: our save replaces it, and the daily backup still has the earlier state */ }
    }
    const warning = this.backup(store, today); // copies yesterday's state first if the app was left open over midnight
    const out = JSON.stringify(store, null, 1);
    writeAtomic(this.file, out);
    this.remember(out, store);
    return merged ? { warning, merged: store } : { warning };
  }
}
