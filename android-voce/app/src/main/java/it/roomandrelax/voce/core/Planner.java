package it.roomandrelax.voce.core;

import java.util.List;

/** Ciò che l'assistente chiede al planner (tramite MCP). Separato per poterlo provare senza rete. */
public interface Planner {
    final class Room { public final String id, name; public final boolean free; public final double price;
        public Room(String id, String name, boolean free, double price) { this.id = id; this.name = name; this.free = free; this.price = price; } }

    final class Request { public String roomId, from, to, nome = "", cognome = "", phone = "", status = "riserva", notes = ""; public int pax = 2; public double total; }

    /** Una prenotazione esistente (per la cancellazione a voce). */
    final class Booking { public final String id, guest, room, from, to, status;
        public Booking(String id, String guest, String room, String from, String to, String status) { this.id = id; this.guest = guest; this.room = room; this.from = from; this.to = to; this.status = status; } }

    final class PlannerException extends Exception { public PlannerException(String m) { super(m); } }

    List<Room> availability(String from, String to, int guests) throws PlannerException;

    /** Crea la prenotazione e restituisce un riepilogo breve. */
    String create(Request r) throws PlannerException;

    List<Room> rooms() throws PlannerException;

    /** Prenotazioni (anche annullate: filtra chi chiama) il cui testo contiene la parola cercata e che finiscono dopo la data data. */
    List<Booking> find(String word, String notBefore) throws PlannerException;

    /** Annulla la prenotazione (resta in archivio come "annullata"). */
    void cancel(String id) throws PlannerException;
}
