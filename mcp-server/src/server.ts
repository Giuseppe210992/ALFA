import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONTACT, MAX_ADVANCE_DAYS, MAX_NIGHTS, UNITS } from "./config.js";
import { addDays, isIsoDate, nightsBetween, todayIso } from "./dates.js";
import { IcalSource } from "./ical.js";
import { quote } from "./pricing.js";
import { findUnit, unitStatus, type Status } from "./availability.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const TITLES = {
  list_rooms: "Elenco camere",
  check_availability: "Verifica disponibilità",
  get_quote: "Preventivo",
  prepare_booking_request: "Prepara richiesta di prenotazione",
} as const;

const STATUS_LABEL: Record<Status, string> = {
  available: "disponibile (da confermare con la struttura)",
  busy: "non disponibile in queste date",
  unknown: "disponibilità da verificare con la struttura",
};

const dateField = (what: string) =>
  z.string().describe(`${what}, formato YYYY-MM-DD (es. 2027-07-10)`);

function validateStay(checkIn: string, checkOut: string, today: string): string | null {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut)) return "Le date devono essere nel formato YYYY-MM-DD.";
  if (checkIn < today) return "La data di arrivo è nel passato.";
  if (checkOut <= checkIn) return "La data di partenza deve essere successiva a quella di arrivo.";
  if (nightsBetween(checkIn, checkOut) > MAX_NIGHTS)
    return `Per soggiorni oltre ${MAX_NIGHTS} notti contattare direttamente la struttura (${CONTACT.email}).`;
  if (checkIn > addDays(today, MAX_ADVANCE_DAYS)) return "La data di arrivo è troppo lontana nel tempo.";
  return null;
}

const nights = (n: number) => `${n} ${n === 1 ? "notte" : "notti"}`;

const text = (t: string, isError = false) => ({
  content: [{ type: "text" as const, text: t }],
  ...(isError ? { isError: true } : {}),
});

export interface Deps {
  source: IcalSource;
  env?: NodeJS.ProcessEnv;
  today?: () => string;
}

export function createServer(deps: Deps): McpServer {
  const { source, env = process.env } = deps;
  const today = deps.today ?? (() => todayIso());

  const server = new McpServer(
    { name: "roomandrelax", version: "0.1.0" },
    {
      instructions:
        "Strumenti di sola lettura per consultare camere, prezzi e disponibilità indicativa di Room&Relax a Scauri " +
        "(Minturno). La conferma di una prenotazione spetta sempre alla struttura.",
    },
  );

  server.registerTool(
    "list_rooms",
    {
      title: "Elenco camere",
      description:
        "Elenca le camere di Room&Relax a Scauri (Minturno, LT) con capienza, descrizione e prezzo indicativo per stagione.",
      inputSchema: {},
      annotations: { ...READ_ONLY, title: TITLES["list_rooms"] },
    },
    async () => {
      const lines = UNITS.map(
        (u) =>
          `- ${u.name} [id: ${u.id}] — ${u.property}, ${u.address}. Max ${u.maxGuests} ospiti. ${u.description}` +
          (u.verified ? "" : " (dettagli in corso di conferma)"),
      );
      return text(
        [
          "Camere disponibili:",
          ...lines,
          "",
          "Prezzi indicativi a notte, totale camera (non a persona): da 40 € in bassa stagione, fino a 100 € ad agosto.",
          `Contatti: ${CONTACT.email}, ${CONTACT.phone}, ${CONTACT.website}`,
        ].join("\n"),
      );
    },
  );

  server.registerTool(
    "check_availability",
    {
      title: "Verifica disponibilità",
      description:
        "Verifica quali camere risultano libere in un intervallo di date, con prezzo indicativo. La disponibilità è indicativa e va sempre confermata dalla struttura.",
      inputSchema: {
        check_in: dateField("Data di arrivo"),
        check_out: dateField("Data di partenza"),
        guests: z.number().int().min(1).max(10).describe("Numero di ospiti"),
      },
      annotations: { ...READ_ONLY, title: TITLES["check_availability"] },
    },
    async ({ check_in, check_out, guests }) => {
      const err = validateStay(check_in, check_out, today());
      if (err) return text(err, true);

      const q = quote(check_in, check_out);
      const fitting = UNITS.filter((u) => u.maxGuests >= guests);
      if (fitting.length === 0)
        return text(
          `Nessuna camera ospita ${guests} persone (massimo 3). Contattare la struttura: ${CONTACT.email}.`,
          true,
        );

      const rows = await Promise.all(
        fitting.map(async (u) => ({ u, s: await unitStatus(u, check_in, check_out, source, env) })),
      );
      const lines = rows.map(
        ({ u, s }) => `- ${u.name} [id: ${u.id}] (${u.property}, max ${u.maxGuests}): ${STATUS_LABEL[s]}`,
      );
      return text(
        [
          `Soggiorno dal ${check_in} al ${check_out} (${nights(q.nights)}), ${guests} ospiti.`,
          ...lines,
          `Prezzo indicativo: ${q.total} € totali per camera.`,
          "Disponibilità indicativa: la conferma arriva dalla struttura. Per richiedere la prenotazione usare prepare_booking_request.",
        ].join("\n"),
      );
    },
  );

  server.registerTool(
    "get_quote",
    {
      title: "Preventivo",
      description:
        "Calcola il prezzo indicativo di un soggiorno (totale camera, non a persona) con dettaglio per mese. Non include eventuali imposte di soggiorno.",
      inputSchema: {
        check_in: dateField("Data di arrivo"),
        check_out: dateField("Data di partenza"),
      },
      annotations: { ...READ_ONLY, title: TITLES["get_quote"] },
    },
    async ({ check_in, check_out }) => {
      const err = validateStay(check_in, check_out, today());
      if (err) return text(err, true);
      const q = quote(check_in, check_out);
      return text(
        [
          `Dal ${check_in} al ${check_out}: ${nights(q.nights)}, ${q.total} € totali per camera.`,
          ...q.perMonth.map((m) => `- ${m.month}: ${nights(m.nights)} × ${m.rate} €`),
          "Prezzo indicativo, da confermare con la struttura. Eventuale imposta di soggiorno non inclusa.",
        ].join("\n"),
      );
    },
  );

  server.registerTool(
    "prepare_booking_request",
    {
      title: "Prepara richiesta di prenotazione",
      description:
        "Prepara i link (email e WhatsApp) per inviare a Room&Relax una richiesta di prenotazione già compilata. Non prenota e non salva dati: la struttura conferma manualmente.",
      inputSchema: {
        room_id: z.string().describe("ID camera da list_rooms"),
        check_in: dateField("Data di arrivo"),
        check_out: dateField("Data di partenza"),
        guests: z.number().int().min(1).max(10).describe("Numero di ospiti"),
        guest_name: z.string().max(100).optional().describe("Nome dell'ospite (facoltativo)"),
      },
      annotations: { ...READ_ONLY, title: TITLES["prepare_booking_request"] },
    },
    async ({ room_id, check_in, check_out, guests, guest_name }) => {
      const unit = findUnit(room_id);
      if (!unit) return text(`Camera sconosciuta: ${room_id}. Usare list_rooms.`, true);
      const err = validateStay(check_in, check_out, today());
      if (err) return text(err, true);
      if (guests > unit.maxGuests)
        return text(`${unit.name} ospita al massimo ${unit.maxGuests} persone.`, true);

      const q = quote(check_in, check_out);
      const message =
        `Buongiorno, vorrei richiedere la ${unit.name} (${unit.property}) ` +
        `dal ${check_in} al ${check_out} (${nights(q.nights)}) per ${guests} ospiti. ` +
        `Prezzo indicativo ${q.total} €. ` +
        (guest_name ? `Nome: ${guest_name}. ` : "") +
        "Potete confermare la disponibilità? Grazie.";
      const subject = `Richiesta prenotazione ${unit.name} ${check_in} - ${check_out}`;
      const mailto = `mailto:${CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
      const whatsapp = `https://wa.me/${CONTACT.phone.replace("+", "")}?text=${encodeURIComponent(message)}`;

      return text(
        [
          "La prenotazione non è ancora confermata: invia la richiesta con uno di questi link e la struttura risponderà.",
          `Email: ${mailto}`,
          `WhatsApp: ${whatsapp}`,
          "",
          `Testo della richiesta: ${message}`,
        ].join("\n"),
      );
    },
  );

  return server;
}
