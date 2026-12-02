import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataFile, dailyBackup, KEEP_BACKUPS, writeAtomic } from "../electron/store";

let dir: string;
let n = 0;
const newId = () => "id" + n++;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd-test-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("data file", () => {
  it("writes atomically and leaves no temp file", () => {
    const f = path.join(dir, "data.json");
    writeAtomic(f, "one");
    writeAtomic(f, "two");
    expect(fs.readFileSync(f, "utf8")).toBe("two");
    expect(fs.readdirSync(dir)).toEqual(["data.json"]);
  });

  it("imports seed.json on first launch and reads its own file after that", () => {
    const db = new DataFile(dir, path.resolve("seed.json"), newId);
    const first = db.load("2026-12-02").store;
    expect(first.customers).toHaveLength(11);
    first.customers.pop();
    db.save(first, "2026-12-02");
    expect(new DataFile(dir, path.resolve("seed.json"), newId).load("2026-12-02").store.customers).toHaveLength(10);
  });

  it("makes one backup per day and keeps the newest 14", () => {
    const f = path.join(dir, "data.json"), b = path.join(dir, "backups");
    writeAtomic(f, "day 0");
    for (let d = 1; d <= 20; d++) {
      const day = `2026-11-${String(d).padStart(2, "0")}`;
      dailyBackup(f, b, day);
      writeAtomic(f, "after " + day);
      dailyBackup(f, b, day); // a second save the same day must not replace that day's copy
    }
    const files = fs.readdirSync(b).sort();
    expect(files).toHaveLength(KEEP_BACKUPS);
    expect(files[0]).toBe("data-2026-11-07.json");
    expect(files.at(-1)).toBe("data-2026-11-20.json");
    expect(fs.readFileSync(path.join(b, "data-2026-11-20.json"), "utf8")).toBe("after 2026-11-19");
  });

  it("falls back to the newest backup when the file is broken, and keeps the broken file", () => {
    const db = new DataFile(dir, path.resolve("seed.json"), newId);
    db.load("2026-12-01");
    fs.writeFileSync(db.file, "{ not json");
    const r = db.load("2026-12-02");
    expect(r.warning).toMatch(/backup from 2026-12-01/);
    expect(r.store.inbox).toHaveLength(10);
    expect(fs.readdirSync(dir).some((n) => n.startsWith("data.broken-"))).toBe(true);
  });

  it("refuses to save data in the wrong shape and keeps the old file", () => {
    const db = new DataFile(dir, path.resolve("seed.json"), newId);
    db.load("2026-12-02");
    const before = fs.readFileSync(db.file, "utf8");
    expect(() => db.save({ nope: true }, "2026-12-02")).toThrow();
    expect(fs.readFileSync(db.file, "utf8")).toBe(before);
  });

  it("also writes the daily copy to the extra backup folder", () => {
    const extra = path.join(dir, "onedrive-copy");
    const db = new DataFile(path.join(dir, "app"), path.resolve("seed.json"), newId);
    const s = db.load("2026-12-02").store;
    s.settings.backupDir = extra;
    db.save(s, "2026-12-02");
    db.save(s, "2026-12-03");
    expect(fs.readdirSync(extra).sort()).toEqual(["data-2026-12-02.json", "data-2026-12-03.json"]);
  });
});
