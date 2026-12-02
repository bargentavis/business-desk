import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { keepReceipt, readInvoices } from "../electron/invoices";
// @ts-expect-error plain .mjs test helper without types
import { makePdf } from "./fixtures/make-pdf.mjs";

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "bd-inv-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const pdf = (lines: string[]) => new Uint8Array(makePdf(lines));
const DOMENESHOP = ["Domeneshop AS", "Org.nr 979 821 344 MVA", "Faktura nr 123456", "Fakturadato: 02.12.2026", "nordmann.no 12 mnd 189,00", "Herav mva 25 % 47,25", "Å betale 236,25 kr"];

describe("invoice PDFs", () => {
  it("reads a real PDF, keeps a copy as the receipt, and spots the same PDF the next time", async () => {
    const root = tmp(), receipts = path.join(root, "receipts"), extra = path.join(root, "onedrive");
    const data = pdf(DOMENESHOP);
    const [r] = await readInvoices([{ name: "faktura.pdf", data }], receipts);
    expect(r.error).toBeUndefined();
    expect(r.duplicate).toBeUndefined();
    expect(r.guess).toMatchObject({ date: "2026-12-02", amount: 236.25, vat: 47.25, seller: "Domeneshop AS", number: "123456", expenseCat: "Hosting and domains" });

    const kept = keepReceipt(r.token, "2026-12-02", "Domeneshop AS", receipts, extra);
    expect(kept.path).toBe(path.join(receipts, "2026", "2026-12-02-Domeneshop-AS.pdf"));
    expect(Buffer.compare(fs.readFileSync(kept.path), Buffer.from(data))).toBe(0);
    expect(fs.existsSync(path.join(extra, "receipts", "2026", "2026-12-02-Domeneshop-AS.pdf"))).toBe(true);
    expect(() => keepReceipt(r.token, "2026-12-02", "x", receipts)).toThrow(/no longer in memory/);

    const [again] = await readInvoices([{ name: "copy.pdf", data }], receipts);
    expect(again.duplicate).toBe(kept.path);
    const second = keepReceipt(again.token, "2026-12-02", "Domeneshop AS", receipts);
    expect(second.path).toMatch(/Domeneshop-AS-2\.pdf$/); // never overwrites an earlier receipt
  });

  it("refuses files that are not PDFs and flags PDFs without text", async () => {
    const receipts = path.join(tmp(), "receipts");
    const [notPdf, empty] = await readInvoices([
      { name: "photo.pdf", data: new Uint8Array(Buffer.from("GIF89a....")) },
      { name: "scan.pdf", data: pdf([]) }
    ], receipts);
    expect(notPdf.error).toMatch(/not a PDF/);
    expect(empty.noText).toBe(true);
    expect(empty.guess).toMatchObject({ amount: "", date: "" });
  });
});
