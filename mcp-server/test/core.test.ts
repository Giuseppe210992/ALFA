import { describe, expect, it } from "vitest";
import { parseIcs, overlaps, IcalSource } from "../src/ical.js";
import { quote } from "../src/pricing.js";
import { unitStatus } from "../src/availability.js";
import { UNITS } from "../src/config.js";

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "DTSTART;VALUE=DATE:20270710",
  "DTEND;VALUE=DATE:20270713",
  "SUMMARY:CLOSED - Not available",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART:20270801T000000Z",
  "STATUS:CANCELLED",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART;VALUE=DATE:20270820",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const okFetch = (body: string) => async () => ({ ok: true, status: 200, text: async () => body });
const unit = UNITS.find((u) => u.id === "camera-203")!;
const env = { ICAL_URLS_CAMERA_203: "https://example.test/a.ics" };

describe("iCal", () => {
  it("legge intervalli, ignora annullati, gestisce DTEND mancante", () => {
    expect(parseIcs(ICS)).toEqual([
      { start: "2027-07-10", end: "2027-07-13" },
      { start: "2027-08-20", end: "2027-08-21" },
    ]);
  });
  it("il giorno di partenza non è occupato", () => {
    const r = { start: "2027-07-10", end: "2027-07-13" };
    expect(overlaps(r, "2027-07-13", "2027-07-15")).toBe(false);
    expect(overlaps(r, "2027-07-08", "2027-07-10")).toBe(false);
    expect(overlaps(r, "2027-07-12", "2027-07-14")).toBe(true);
  });
});

describe("prezzi", () => {
  it("somma le notti per mese", () => {
    const q = quote("2027-07-30", "2027-08-02"); // 2 notti luglio (80) + 1 agosto (100)
    expect(q.total).toBe(260);
    expect(q.nights).toBe(3);
  });
  it("bassa stagione a 40 €", () => {
    expect(quote("2027-01-10", "2027-01-12").total).toBe(80);
  });
});

describe("disponibilità prudente", () => {
  it("senza fonti configurate è sconosciuta, mai libera", async () => {
    expect(await unitStatus(unit, "2027-07-01", "2027-07-03", new IcalSource(okFetch(ICS)), {})).toBe("unknown");
  });
  it("occupata se si sovrappone", async () => {
    const s = new IcalSource(okFetch(ICS));
    expect(await unitStatus(unit, "2027-07-11", "2027-07-12", s, env)).toBe("busy");
  });
  it("libera se non si sovrappone", async () => {
    const s = new IcalSource(okFetch(ICS));
    expect(await unitStatus(unit, "2027-07-13", "2027-07-15", s, env)).toBe("available");
  });
  it("errore di rete senza cache => sconosciuta", async () => {
    const s = new IcalSource(async () => { throw new Error("down"); });
    expect(await unitStatus(unit, "2027-07-13", "2027-07-15", s, env)).toBe("unknown");
  });
  it("risposta non iCal => sconosciuta", async () => {
    const s = new IcalSource(okFetch("<html>login</html>"));
    expect(await unitStatus(unit, "2027-07-13", "2027-07-15", s, env)).toBe("unknown");
  });
});

describe("compatibilità Workers", () => {
  it("il fetch predefinito non viene invocato con this = istanza (Illegal invocation)", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve({ ok: true, status: 200, text: async () => ICS } as Response);
    } as typeof fetch;
    try {
      const s = new IcalSource();
      expect(await unitStatus(unit, "2027-07-11", "2027-07-12", s, env)).toBe("busy");
    } finally {
      globalThis.fetch = original;
    }
  });
});
