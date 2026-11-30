import { afterAll, beforeAll, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { IcalSource } from "../src/ical.js";

const ICS = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270710\nDTEND;VALUE=DATE:20270713\nEND:VEVENT\nEND:VCALENDAR";
const env = { ICAL_URLS_CAMERA_203: "https://x/a.ics", ICAL_URLS_TRIPLA_CLASSIC: "https://x/b.ics" };
let client: Client;

beforeAll(async () => {
  const server = createServer({
    source: new IcalSource(async (url) => ({
      ok: true,
      status: 200,
      // Solo il calendario della 203 ha date occupate; la tripla è vuota.
      text: async () => (url.endsWith("a.ics") ? ICS : "BEGIN:VCALENDAR\nEND:VCALENDAR"),
    })),
    env,
    today: () => "2027-01-01",
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "t", version: "0" });
  await client.connect(b);
});
afterAll(async () => client.close());

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return { err: !!r.isError, text: (r.content as { text: string }[])[0].text };
};

it("espone le 4 tool, tutte in sola lettura", async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(
    ["check_availability", "get_quote", "list_rooms", "prepare_booking_request"],
  );
  expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  // La directory richiede annotations.title (oltre al title di primo livello).
  expect(tools.every((t) => typeof t.annotations?.title === "string" && t.annotations.title.length > 0)).toBe(true);
});

it("check_availability: 203 occupata, tripla libera, 201 sconosciuta", async () => {
  const r = await call("check_availability", { check_in: "2027-07-11", check_out: "2027-07-12", guests: 2 });
  expect(r.err).toBe(false);
  expect(r.text).toMatch(/Camera 203.*non disponibile/);
  expect(r.text).toMatch(/Tripla Classic.*disponibile \(da confermare/);
  expect(r.text).toMatch(/Camera 201.*da verificare con la struttura/);
});

it("la risposta non contiene linguaggio tecnico (calendario, collegamento, sincronizzazione)", async () => {
  const r = await call("check_availability", { check_in: "2027-07-11", check_out: "2027-07-12", guests: 2 });
  expect(r.text).not.toMatch(/calendari|collegament|sincroniz|iCal|verificabile/i);
});

it("3 ospiti: solo la tripla", async () => {
  const r = await call("check_availability", { check_in: "2027-07-20", check_out: "2027-07-22", guests: 3 });
  expect(r.text).toMatch(/Tripla/);
  expect(r.text).not.toMatch(/Camera 203/);
});

it("rifiuta date nel passato e invertite", async () => {
  expect((await call("get_quote", { check_in: "2026-12-01", check_out: "2026-12-03" })).err).toBe(true);
  expect((await call("get_quote", { check_in: "2027-07-10", check_out: "2027-07-10" })).err).toBe(true);
});

it("prepare_booking_request: link e limite ospiti", async () => {
  const ok = await call("prepare_booking_request", {
    room_id: "camera-203", check_in: "2027-07-20", check_out: "2027-07-22", guests: 2,
  });
  expect(ok.text).toMatch(/mailto:info@roomandrelax\.it/);
  expect(ok.text).toMatch(/wa\.me\/393921248968/);
  const bad = await call("prepare_booking_request", {
    room_id: "camera-203", check_in: "2027-07-20", check_out: "2027-07-22", guests: 3,
  });
  expect(bad.err).toBe(true);
});
