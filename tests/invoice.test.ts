import { describe, expect, it } from "vitest";
import { amountsIn, findDate, readInvoiceText } from "../src/shared/invoice";

describe("amountsIn", () => {
  it("reads Norwegian and English number formats", () => {
    expect(amountsIn("Å betale 4 900,00 kr")).toEqual([4900]);
    expect(amountsIn("Totalt 1.234,50")).toEqual([1234.5]);
    expect(amountsIn("Sum kr 4 900,-")).toEqual([4900]);
    expect(amountsIn("Amount paid $20.49")).toEqual([20.49]);
    expect(amountsIn("Total 1234.50")).toEqual([1234.5]);
  });
  it("skips dates, percentages and long numbers", () => {
    expect(amountsIn("Herav mva 25 % 980,00")).toEqual([980]);
    expect(amountsIn("Dato 02.12.2026 sum 300")).toEqual([300]);
    expect(amountsIn("Konto 1234567890123")).toEqual([]);
  });
});

describe("findDate", () => {
  it("knows the common formats", () => {
    expect(findDate("Fakturadato: 02.12.2026")).toBe("2026-12-02");
    expect(findDate("2026-11-30")).toBe("2026-11-30");
    expect(findDate("Dato 2. desember 2026")).toBe("2026-12-02");
    expect(findDate("Date paid December 1, 2026")).toBe("2026-12-01");
    expect(findDate("1 Dec 2026")).toBe("2026-12-01");
    expect(findDate("31.02.2026")).toBe("");
  });
});

describe("readInvoiceText", () => {
  it("reads a Norwegian expense invoice", () => {
    const g = readInvoiceText([
      "Domeneshop AS", "Org.nr 979 821 344 MVA", "Faktura nr 123456", "Fakturadato: 02.12.2026", "Forfallsdato: 16.12.2026",
      "Til: Ola Nordmann", "nordmann.no 12 mnd 189,00", "Herav mva 25 % 47,25", "Å betale 236,25 kr", "Kontonummer 1234.56.78901"
    ].join("\n"));
    expect(g).toMatchObject({ date: "2026-12-02", amount: 236.25, vat: 47.25, currency: "NOK", seller: "Domeneshop AS", buyer: "Ola Nordmann", number: "123456", expenseCat: "Hosting and domains" });
  });

  it("leaves the kroner amount empty for a foreign currency and says what it was", () => {
    const g = readInvoiceText("Domeneshop AS\nInvoice date 2026-12-02\nnordmann.no\nTotal €20,49");
    expect(g.amount).toBe("");
    expect(g.vat).toBe("");
    expect(g.foreign).toBe("20,49 EUR");
    expect(g.date).toBe("2026-12-02");
  });

  it("reads an income invoice and finds the customer", () => {
    const g = readInvoiceText([
      "FAKTURA", "Nordmann Digital", "Kunde:", "Fjellro Gard", "Fakturanr 1001", "Dato 01.12.2026",
      "Nettside, introduksjonspris 4 900,00", "Totalt å betale kr 4 900,00"
    ].join("\n"));
    expect(g).toMatchObject({ date: "2026-12-01", amount: 4900, buyer: "Fjellro Gard", number: "1001", incomeCat: "Website sale" });
  });

  it("does not take the due date or the VAT as the date and total", () => {
    const g = readInvoiceText("Elkjøp Norge AS\nForfall 20.12.2026\nKjøpsdato 05.12.2026\nRøde Wireless Go 2 990,00\nMva 598,00\nTotalt 2 990,00");
    expect(g).toMatchObject({ date: "2026-12-05", amount: 2990, vat: 598, expenseCat: "Equipment" });
  });

  it("returns empty values for text without invoice facts", () => {
    const g = readInvoiceText("Hello");
    expect(g).toMatchObject({ date: "", amount: "", vat: "", number: "" });
  });
});
