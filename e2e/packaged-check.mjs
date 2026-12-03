// Checks the packaged app (release/win-unpacked) can read a pasted invoice PDF, i.e. pdf.js made it into the build.
// Uses a throwaway data folder. Run after `npm run build`: node e2e/packaged-check.mjs
import { _electron } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makePdf } from "../tests/fixtures/make-pdf.mjs";

const exe = path.resolve(import.meta.dirname, "..", "release", "win-unpacked", "Business Desk.exe");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bd-pkg-"));
const app = await _electron.launch({ executablePath: exe, env: { ...process.env, BD_DATA_DIR: dataDir } });
try {
  const page = await app.firstWindow();
  await page.locator("#page-title").waitFor();
  const b64 = Buffer.from(makePdf(["Elkjøp Norge AS", "Kjøpsdato 05.12.2026", "Totalt 2 990,00"])).toString("base64");
  await page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "test.pdf", { type: "application/pdf" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await page.locator("#inv-amount").waitFor({ timeout: 15000 });
  const amount = await page.locator("#inv-amount").inputValue();
  const error = await page.locator(".inv .form-error:not([hidden])").count(); // the empty, hidden error line is always there
  console.log(amount === "2990" && !error ? "OK: packaged app read the PDF (2990 kr)" : `FAILED: amount=${amount} errors=${error}`);
  process.exitCode = amount === "2990" && !error ? 0 : 1;
} finally {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
