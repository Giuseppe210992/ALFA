import { UNITS, icalUrlsFor, type Unit } from "./config.js";
import { IcalSource, overlaps } from "./ical.js";

export type Status = "available" | "busy" | "unknown";

export async function unitStatus(
  unit: Unit,
  checkIn: string,
  checkOut: string,
  source: IcalSource,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Status> {
  const urls = icalUrlsFor(unit.id, env);
  // Nessuna fonte configurata: non possiamo affermare che la camera sia libera.
  if (urls.length === 0) return "unknown";

  let anyUnknown = false;
  for (const url of urls) {
    const ranges = await source.load(url);
    if (ranges === null) {
      anyUnknown = true;
      continue;
    }
    if (ranges.some((r) => overlaps(r, checkIn, checkOut))) return "busy";
  }
  return anyUnknown ? "unknown" : "available";
}

export function findUnit(id: string): Unit | undefined {
  return UNITS.find((u) => u.id === id);
}
