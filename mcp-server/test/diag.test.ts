import { expect, it } from "vitest";
import { diagnose } from "../src/diag.js";

const fake = (status: number, body: string) => async () => ({ ok: status < 400, status, text: async () => body });

it("segnala segreti mancanti, risposte non iCal e nomi sbagliati, senza rivelare gli URL", async () => {
  const env = {
    ICAL_URLS_CAMERA_203: "https://secret.example/token123.ics",
    ICAL_URLS_TRIPLA_CLASIC: "https://secret.example/other.ics", // nome con refuso
  };
  const r = await diagnose(env, fake(403, "<html>denied</html>"));
  const by = Object.fromEntries(r.units.map((u) => [u.id, u]));
  expect(by["camera-203"].configured).toBe(true);
  expect(by["camera-203"].sources[0]).toMatchObject({ http: 403, isIcal: false, looksLikeHtml: true });
  expect(by["camera-201"].configured).toBe(false);
  expect(by["tripla-classic"].configured).toBe(false);
  expect(r.unexpectedSecretNames).toEqual(["ICAL_URLS_TRIPLA_CLASIC"]);
  expect(JSON.stringify(r)).not.toMatch(/secret\.example|token123/);
});

it("calendario valido", async () => {
  const r = await diagnose({ ICAL_URLS_CAMERA_203: "https://x/a.ics" }, fake(200, "BEGIN:VCALENDAR\nEND:VCALENDAR"));
  expect(r.units.find((u) => u.id === "camera-203")!.sources[0]).toMatchObject({ http: 200, isIcal: true });
});
