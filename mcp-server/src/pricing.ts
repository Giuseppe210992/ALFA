import { NIGHTLY_RATE_BY_MONTH } from "./config.js";
import { eachNight } from "./dates.js";

export interface Quote {
  nights: number;
  total: number;
  perMonth: { month: string; nights: number; rate: number }[];
}

export function quote(checkIn: string, checkOut: string): Quote {
  const buckets = new Map<string, { month: string; nights: number; rate: number }>();
  let total = 0;
  const nights = eachNight(checkIn, checkOut);
  for (const night of nights) {
    const month = Number(night.slice(5, 7));
    const rate = NIGHTLY_RATE_BY_MONTH[month];
    total += rate;
    const key = night.slice(0, 7);
    const b = buckets.get(key) ?? { month: key, nights: 0, rate };
    b.nights += 1;
    buckets.set(key, b);
  }
  return { nights: nights.length, total, perMonth: [...buckets.values()] };
}
