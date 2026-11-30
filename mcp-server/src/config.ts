export interface Unit {
  id: string;
  name: string;
  property: "Room&Relax" | "Room&Relax Scauri";
  address: string;
  maxGuests: number;
  description: string;
  amenities: string[];
  /** false = dato dedotto o da confermare con il gestore. */
  verified: boolean;
}

export const CONTACT = {
  email: "info@roomandrelax.it",
  phone: "+393921248968",
  website: "https://www.roomandrelax.it",
} as const;

export const UNITS: Unit[] = [
  {
    id: "tripla-classic",
    name: "Camera Tripla Classic",
    property: "Room&Relax",
    address: "Via Enrico Berlinguer, 04026 Minturno (LT)",
    maxGuests: 3,
    description:
      "Camera privata al piano rialzato, a circa 100 m dal mare, con letto matrimoniale e bagno privato. 2 persone più 1.",
    amenities: ["bagno privato", "TV 42\""],
    verified: true,
  },
  {
    id: "camera-203",
    name: "Camera 203",
    property: "Room&Relax Scauri",
    address: "Via Appia 808 (angolo Via Elena di Savoia 2), 04026 Minturno (LT)",
    maxGuests: 2,
    description:
      "Camera privata al secondo piano, nei pressi della stazione, con letto una piazza e mezza, bagno privato e balcone.",
    amenities: ["bagno privato", "balcone", "TV 42\"", "posto auto"],
    verified: true,
  },
  {
    id: "camera-201",
    name: "Camera 201",
    property: "Room&Relax Scauri",
    address: "Via Appia 808 (angolo Via Elena di Savoia 2), 04026 Minturno (LT)",
    maxGuests: 2,
    description:
      "Camera privata al secondo piano, nei pressi della stazione, con letto matrimoniale, bagno privato e balcone.",
    amenities: ["bagno privato", "balcone", "TV 42\"", "posto auto"],
    // Struttura di appartenenza e capienza da confermare con il gestore.
    verified: false,
  },
];

/** Prezzo a notte, totale camera (non a persona), valido per tutte le camere. Chiave = mese 1-12. */
export const NIGHTLY_RATE_BY_MONTH: Record<number, number> = {
  1: 40, 2: 40, 3: 40, // bassa stagione
  4: 50,
  5: 55,
  6: 65,
  7: 80,
  8: 100,
  9: 65,
  10: 50,
  11: 40, 12: 40, // bassa stagione
};

export const MAX_NIGHTS = 30;
export const MAX_ADVANCE_DAYS = 548; // ~18 mesi

/** Variabile d'ambiente con gli URL iCal (separati da virgola) di una camera, es. ICAL_URLS_CAMERA_203. */
export function icalEnvName(unitId: string): string {
  return `ICAL_URLS_${unitId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function icalUrlsFor(unitId: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[icalEnvName(unitId)];
  return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
}
