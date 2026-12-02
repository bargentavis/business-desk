// Invoice PDFs: read their text with pdf.js (offline), guess the facts, and keep a copy of each saved one as the receipt.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readInvoiceText, type InvoiceRead } from "../src/shared/invoice.js";

export const MAX_PDF = 20 * 1024 * 1024;
export const MAX_FILES = 20;
const pending = new Map<string, { name: string; data: Uint8Array }>(); // until saved or the app closes

/** The text of the first pages, one line per text line in the PDF. */
export async function pdfText(data: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js takes ownership of the buffer it gets, so give it a copy and keep the original for the receipt.
  const task = pdfjs.getDocument({ data: data.slice(), useSystemFonts: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const lines: string[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, 3); p++) {
      const page = await doc.getPage(p);
      let line = "";
      for (const it of (await page.getTextContent()).items) {
        if (!("str" in it)) continue;
        line += it.str;
        if (it.hasEOL) { lines.push(line); line = ""; }
      }
      if (line) lines.push(line);
    }
    return lines.join("\n");
  } finally { await task.destroy(); }
}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** Receipt copies already kept, by content hash, so pasting the same PDF twice is noticed. */
function knownReceipts(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".pdf")) continue;
    const p = path.join(e.parentPath, e.name);
    try { out.set(sha(fs.readFileSync(p)), p); } catch { /* unreadable copy: skip */ }
  }
  return out;
}

export async function readInvoices(files: { name: string; data: Uint8Array }[], receiptsDir: string): Promise<InvoiceRead[]> {
  const known = knownReceipts(receiptsDir);
  const out: InvoiceRead[] = [];
  for (const f of files.slice(0, MAX_FILES)) {
    const name = path.basename(String(f.name || "invoice.pdf"));
    const data = f.data instanceof Uint8Array ? f.data : new Uint8Array(0);
    const token = randomUUID();
    if (data.byteLength > MAX_PDF) { out.push({ token, name, error: "The file is larger than 20 MB." }); continue; }
    if (Buffer.from(data.subarray(0, 5)).toString("latin1") !== "%PDF-") { out.push({ token, name, error: "This is not a PDF file." }); continue; }
    let text = "";
    try { text = await pdfText(data); }
    catch (e) { out.push({ token, name, error: "The PDF could not be read: " + (e as Error).message }); continue; }
    pending.set(token, { name, data });
    out.push({ token, name, noText: !text.trim(), duplicate: known.get(sha(data)), guess: readInvoiceText(text) });
  }
  return out;
}

const slug = (s: string) => s.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "invoice";

/** Copies a read PDF to <receipts>/<year>/<date>-<who>.pdf (and to the extra backup folder) and returns its path. */
export function keepReceipt(token: string, date: string, who: string, receiptsDir: string, extraDir?: string): { path: string; warning?: string } {
  const p = pending.get(token);
  if (!p) throw new Error("The PDF is no longer in memory. Paste it again.");
  const year = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 4) : "undated";
  const dir = path.join(receiptsDir, year);
  fs.mkdirSync(dir, { recursive: true });
  const base = `${year === "undated" ? "undated" : date}-${slug(who || p.name.replace(/\.pdf$/i, ""))}`;
  let target = path.join(dir, base + ".pdf");
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${base}-${i}.pdf`);
  fs.writeFileSync(target, p.data, { flag: "wx" });
  pending.delete(token);
  let warning: string | undefined;
  if (extraDir) {
    try { const d = path.join(extraDir, "receipts", year); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(target, path.join(d, path.basename(target))); }
    catch (e) { warning = `The receipt was kept, but the copy to the extra backup folder failed: ${(e as Error).message}`; }
  }
  return { path: target, warning };
}

export function forget(token: string) { pending.delete(token); }

/** Files copied in Windows Explorer, read with PowerShell (Electron's clipboard API has no file list). */
export function clipboardFiles(): Promise<string[]> {
  if (process.platform !== "win32") return Promise.resolve([]);
  const cmd = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }";
  return new Promise((resolve) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], { timeout: 8000, windowsHide: true },
    (err, out) => resolve(err ? [] : String(out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))));
}
