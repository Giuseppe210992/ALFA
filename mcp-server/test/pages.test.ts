import { describe, expect, it } from "vitest";
import { docsPage, legalFromEnv, privacyPage, termsPage } from "../src/pages.js";

const legal = { name: "Esempio S.r.l. <b>", vat: "IT01234567890", address: "Via Roma 1, Minturno" };

describe("pagine pubbliche", () => {
  it("senza dati del titolare non si possono generare", () => {
    expect(legalFromEnv({})).toBeNull();
    expect(legalFromEnv({ LEGAL_NAME: "A" })).toBeNull();
    expect(legalFromEnv({ LEGAL_NAME: "A", LEGAL_ADDRESS: "C" })).toEqual({ name: "A", address: "C" });
    expect(legalFromEnv({ LEGAL_NAME: "A", LEGAL_VAT: "B", LEGAL_ADDRESS: "C" })).toEqual({ name: "A", vat: "B", address: "C" });
  });
  it("privacy e termini includono titolare, contatto ed escono con HTML sicuro e senza segnaposto", () => {
    for (const html of [privacyPage(legal), termsPage(legal)]) {
      expect(html).toContain("IT01234567890");
      expect(html).toContain("info@roomandrelax.it");
      expect(html).toContain("Esempio S.r.l. &lt;b&gt;"); // escape
      expect(html).not.toMatch(/\[(DA|TODO|XXX)/i);
    }
  });
  it("senza partita IVA (persona fisica) le pagine non mostrano 'P. IVA'", () => {
    const priv = { name: "Mario Rossi", address: "Via Roma 1, Minturno" };
    for (const html of [privacyPage(priv), termsPage(priv)]) {
      expect(html).toContain("Mario Rossi");
      expect(html).not.toMatch(/P\. IVA/);
    }
  });
  it("la documentazione elenca tutti gli strumenti", () => {
    const html = docsPage();
    for (const t of ["list_rooms", "check_availability", "get_quote", "prepare_booking_request"]) expect(html).toContain(t);
  });
});
