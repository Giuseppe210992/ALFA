import { UNITS, icalEnvName, icalUrlsFor } from "./config.js";
import type { FetchLike } from "./ical.js";

/**
 * Diagnosi pubblica e innocua: dice se i segreti sono presenti e se i calendari rispondono.
 * Non restituisce mai URL, contenuto dei calendari o numero di prenotazioni.
 */
export async function diagnose(
  env: NodeJS.ProcessEnv,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
) {
  const expected = new Set(UNITS.map((u) => icalEnvName(u.id)));
  const unexpected = Object.keys(env).filter((k) => k.toUpperCase().startsWith("ICAL") && !expected.has(k));

  const units = await Promise.all(
    UNITS.map(async (u) => {
      const name = icalEnvName(u.id);
      const urls = icalUrlsFor(u.id, env);
      const sources = await Promise.all(
        urls.map(async (url, i) => {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 10_000);
            const res = await fetchFn(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
            const body = await res.text();
            return {
              source: i + 1,
              http: res.status,
              isIcal: body.includes("BEGIN:VCALENDAR"),
              looksLikeHtml: /<html|<!doctype/i.test(body.slice(0, 200)),
            };
          } catch (e) {
            return { source: i + 1, error: e instanceof Error ? e.name : "errore" };
          }
        }),
      );
      return { id: u.id, secret: name, configured: urls.length > 0, sources };
    }),
  );
  return { units, unexpectedSecretNames: unexpected };
}
