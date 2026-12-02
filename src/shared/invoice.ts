// Reads the useful facts out of an invoice's text: date, total, VAT, who it is from/to, invoice number, a category guess.
// Pure text work, so tests can run it; the PDF itself is opened in electron/invoices.ts.
import { EXPENSE_CATS, INCOME_CATS } from "./schema.js";

export interface InvoiceGuess {
  date: string;            // ISO, or "" when no date was found
  amount: number | "";     // kroner; "" when not found or when the invoice is in another currency
  vat: number | "";
  currency: string;        // "NOK", "EUR", "USD", ...
  foreign: string;         // e.g. "20,49 EUR" when the invoice is not in kroner
  seller: string;
  buyer: string;
  number: string;
  incomeCat: string;
  expenseCat: string;
}

/** One record read from a pasted, dropped or chosen PDF, as the main process hands it to the window. */
export interface InvoiceRead {
  token: string;           // refers to the PDF bytes kept in the main process until the entry is saved
  name: string;
  error?: string;
  noText?: boolean;
  duplicate?: string;      // receipt copy that already has exactly this file
  guess?: InvoiceGuess;
}

const MONTHS: Record<string, number> = {
  jan: 1, januar: 1, january: 1, feb: 2, februar: 2, february: 2, mar: 3, mars: 3, march: 3, apr: 4, april: 4,
  mai: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, des: 12, dec: 12, desember: 12, december: 12
};
const MON = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

function iso(y: number, m: number, d: number): string {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const DATE_RES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, (m) => iso(+m[1], +m[2], +m[3])],
  [/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/, (m) => iso(+m[3], +m[2], +m[1])],
  [new RegExp(`\\b(\\d{1,2})\\.?\\s+(${MON})\\.?,?\\s+(\\d{4})\\b`, "i"), (m) => iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1])],
  [new RegExp(`\\b(${MON})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "i"), (m) => iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2])]
];

export function findDate(line: string): string {
  for (const [re, fn] of DATE_RES) { const m = re.exec(line); if (m) { const d = fn(m); if (d) return d; } }
  return "";
}
const stripDates = (line: string) => DATE_RES.reduce((s, [re]) => s.replace(new RegExp(re.source, re.flags + "g"), " "), line);

/** Money amounts on a line, in order: "1 234,50", "1.234,50", "4 900,-", "20.49", "kr 300". Dates and percentages are ignored. */
export function amountsIn(line: string): number[] {
  const s = stripDates(line).replace(/\d+(?:[.,]\d+)?\s?%/g, " ");
  const out: number[] = [];
  const re = /(?<![\d.,])(\d{1,3}(?:[  .]\d{3})+|\d+)(?:([.,])(\d{2}|-{1,2}))?(?![\d.,]*\d)/g;
  for (let m; (m = re.exec(s));) {
    const whole = m[1].replace(/[  .]/g, "");
    if (whole.length > 9) continue; // account and org numbers, not money
    out.push(Number(whole) + (m[3] && /\d/.test(m[3]) ? Number(m[3]) / 100 : 0));
  }
  return out;
}

const NOT_MONEY = /org\.?\s*n|org(anisasjons)?nummer|konto|account|kid\b|iban|swift|bic|tlf|telefon|phone|mobil|faktura\s*n|invoice\s*(no|number|#)|kunde\s*n|customer\s*(no|id)|ordre\s*n|order\s*(no|#)|postboks|side \d|page \d/i;
const TOTAL_KEYS = [
  /å betale|a betale|amount due|total due|balance due|til betaling|to pay/i,
  /total\w*\s*(inkl|incl)|sum\s*(inkl|incl)|totalbeløp|total amount|beløp inkl/i,
  /^\s*(totalt?|sum|total)\b|\b(totalt?|total)\s*(nok|kr|eur|usd)?\s*[:\d]/i,
  /\bbeløp\b|\bamount\b|\bbetalt\b|\bpaid\b/i
];
const VAT_LINE = /\b(mva|moms|vat|merverdiavgift)\b/i;
const VAT_NOT = /inkl|incl|ekskl|excl|eks\.|grunnlag|basis|uten|without|org|total|å betale|amount due/i;

function currencyOf(text: string): string {
  if (/€|\bEUR\b/.test(text)) return "EUR";
  if (/\$|\bUSD\b/.test(text)) return "USD";
  if (/£|\bGBP\b/.test(text)) return "GBP";
  if (/\bSEK\b/.test(text)) return "SEK";
  if (/\bDKK\b/.test(text)) return "DKK";
  return "NOK";
}

const COMPANY = /\b(AS|ASA|ENK|DA|ANS|SA|NUF|Ltd|Limited|Inc|LLC|GmbH|AB|ApS|Oy|BV|B\.V\.|SAS|S\.A\.|S\.L\.|PBC|Corp|Corporation)\b\.?\s*$/;
const HEADING = /^(faktura|invoice|kvittering|receipt|kreditnota|credit note|ordrebekreftelse|side|page)\b/i;
const BUYER_KEYS = /^(til|kunde|faktureres til|fakturamottaker|mottaker|bill(?:ed)? to|sold to|customer)\s*:?\s*(.*)$/i;
const SELLER_KEYS = /^(fra|selger|leverandør|from|seller|supplier|vendor)\s*:?\s*(.*)$/i;
const cleanName = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:,-]+|[\s:,-]+$/g, "").slice(0, 80);

const EXPENSE_HINTS: [RegExp, string][] = [
  [/domene|domain|domeneshop|cloudflare|hosting|webhotell|one\.com|godaddy|namecheap|netlify|vercel|\.no\b.*\b(12|24) ?(mnd|måneder|months)/i, "Hosting and domains"],
  [/abonnement|subscription|adobe|microsoft|google workspace|figma|lisens|licen[cs]e|software|programvare|anthropic|openai|app store|apple\.com/i, "Software and subscriptions"],
  [/\bdji\b|nikon|canon|sony|røde|\brode\b|objektiv|\blens\b|kamera|camera|drone|mikrofon|microphone|elkjøp|komplett|power\.no|netonnet|foto\.no|japan photo|stativ|tripod|minnekort|memory card|batteri|battery/i, "Equipment"],
  [/\bvy\b|flytoget|\bsas\b|norwegian air|widerøe|hotell|hotel|bensin|diesel|drivstoff|circle k|esso|uno-x|bompenger|parkering|parking|taxi|ruter|skyss|bussbillett/i, "Travel"]
];
const INCOME_HINTS: [RegExp, string][] = [
  [/roblox/i, "Roblox commission"],
  [/nettside|nettsted|hjemmeside|webside|website|landingsside/i, "Website sale"],
  [/foto|photo|bilde|drone|video|film/i, "Photo and video"],
  [/hosting|drift|endring|vedlikehold|maintenance|support/i, "Hosting and changes"]
];
const hint = (text: string, list: [RegExp, string][], allowed: string[]) => list.find(([re, c]) => re.test(text) && allowed.includes(c))?.[1] ?? "";

export function readInvoiceText(text: string): InvoiceGuess {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const currency = currencyOf(text);

  // Date: the invoice/receipt date line first, never the due date; otherwise the first date that is not a due date.
  let date = "";
  for (const l of lines) if (/faktura\s*dato|fakturadato|invoice date|date of issue|issued|kjøpsdato|ordredato|kvitteringsdato|dato|date/i.test(l) && !/forfall|due|betalingsfrist|levering|delivery|periode|period/i.test(l)) { date = findDate(l); if (date) break; }
  if (!date) for (const l of lines) if (!/forfall|due|betalingsfrist/i.test(l)) { date = findDate(l); if (date) break; }

  // Total: the strongest total keyword wins; its amount is the last one on that line, or the first on the next line.
  let amount: number | "" = "";
  for (const key of TOTAL_KEYS) {
    const found: number[] = [];
    lines.forEach((l, i) => {
      if (!key.test(l) || NOT_MONEY.test(l) || (VAT_LINE.test(l) && !/inkl|incl/i.test(l))) return;
      const here = amountsIn(l), next = i + 1 < lines.length && !NOT_MONEY.test(lines[i + 1]) ? amountsIn(lines[i + 1]) : [];
      const v = here.length ? here[here.length - 1] : next[0];
      if (v != null && v > 0) found.push(v);
    });
    if (found.length) { amount = Math.max(...found); break; }
  }
  if (amount === "") { // fall back to the largest amount written with a currency
    const marked = lines.filter((l) => !NOT_MONEY.test(l) && /kr\b|nok|,-|€|eur\b|\$|usd/i.test(l)).flatMap(amountsIn).filter((n) => n > 0);
    if (marked.length) amount = Math.max(...marked);
  }

  let vat: number | "" = "";
  for (const l of lines) if (VAT_LINE.test(l) && !VAT_NOT.test(l) && !NOT_MONEY.test(l)) {
    const a = amountsIn(l).filter((n) => n > 0);
    if (a.length) { vat = a[a.length - 1]; break; }
  }
  if (vat !== "" && amount !== "" && vat >= amount) vat = "";

  // Who: labelled lines first, then the first line that looks like a company name.
  let seller = "", buyer = "";
  lines.forEach((l, i) => {
    const b = BUYER_KEYS.exec(l), s = SELLER_KEYS.exec(l);
    if (b && !buyer) buyer = cleanName(b[2] || lines[i + 1] || "");
    if (s && !seller) seller = cleanName(s[2] || lines[i + 1] || "");
  });
  const companies = lines.filter((l) => COMPANY.test(l) && l.length <= 80 && !NOT_MONEY.test(l)).map(cleanName);
  if (!seller) seller = companies.find((c) => c !== buyer) ?? "";
  if (!seller) seller = cleanName(lines.find((l) => !HEADING.test(l) && /[a-zæøå]{3}/i.test(l) && !findDate(l) && !amountsIn(l).length) ?? "");

  const nums = text.matchAll(/(?:faktura|invoice|kvittering|receipt|ordre|order)[ \t]*(?:nr|no|nummer|number|#)?\.?[ \t]*[:#]?[ \t]*([A-Z0-9][A-Z0-9-]{2,})/gi);
  const number = [...nums].map((m) => m[1]).find((n) => /\d/.test(n)) ?? "";

  const fx = currency !== "NOK" && amount !== "";
  return {
    date, currency, number, seller, buyer,
    amount: fx ? "" : amount,
    vat: fx ? "" : vat,
    foreign: fx ? `${String(amount).replace(".", ",")} ${currency}` : "",
    incomeCat: hint(text, INCOME_HINTS, INCOME_CATS),
    expenseCat: hint(text, EXPENSE_HINTS, EXPENSE_CATS)
  };
}
