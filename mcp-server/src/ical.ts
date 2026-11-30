import { addDays } from "./dates.js";

export interface BusyRange {
  start: string; // inclusiva, YYYY-MM-DD
  end: string; // esclusiva (giorno di partenza)
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function toIsoDate(value: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Estrae gli intervalli occupati da un file .ics (formato usato da Booking e dai gestionali). */
export function parseIcs(text: string): BusyRange[] {
  const ranges: BusyRange[] = [];
  let inEvent = false;
  let start: string | null = null;
  let end: string | null = null;
  let cancelled = false;

  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      start = end = null;
      cancelled = false;
    } else if (line === "END:VEVENT") {
      if (inEvent && start && !cancelled) {
        // Senza DTEND l'evento copre almeno la notte di DTSTART.
        const finish = end && end > start ? end : addDays(start, 1);
        ranges.push({ start, end: finish });
      }
      inEvent = false;
    } else if (inEvent) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const name = line.slice(0, idx).split(";")[0].toUpperCase();
      const value = line.slice(idx + 1);
      if (name === "DTSTART") start = toIsoDate(value);
      else if (name === "DTEND") end = toIsoDate(value);
      else if (name === "STATUS" && value.trim().toUpperCase() === "CANCELLED") cancelled = true;
    }
  }
  return ranges;
}

export function overlaps(range: BusyRange, checkIn: string, checkOut: string): boolean {
  return range.start < checkOut && range.end > checkIn;
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

interface CacheEntry {
  at: number;
  ranges: BusyRange[];
}

export class IcalSource {
  private cache = new Map<string, CacheEntry>();

  constructor(
    // Chiusura esplicita: in Cloudflare Workers `fetch` non può essere richiamato come
    // metodo di un oggetto ("Illegal invocation"), quindi non va salvato e invocato via this.
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
    private readonly ttlMs = 10 * 60_000,
    /** Oltre questo limite, in caso di errore, i dati non sono più considerati affidabili. */
    private readonly staleLimitMs = 6 * 3_600_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Restituisce gli intervalli occupati oppure null se la fonte non è verificabile. */
  async load(url: string): Promise<BusyRange[] | null> {
    const hit = this.cache.get(url);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.ranges;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      const res = await this.fetchFn(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      if (!body.includes("BEGIN:VCALENDAR")) throw new Error("risposta non iCal");
      const ranges = parseIcs(body);
      this.cache.set(url, { at: this.now(), ranges });
      return ranges;
    } catch {
      if (hit && this.now() - hit.at < this.staleLimitMs) return hit.ranges;
      return null;
    }
  }
}
