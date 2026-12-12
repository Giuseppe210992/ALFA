package it.roomandrelax.voce.core;

import java.util.List;

/** Ciò che l'assistente chiede al planner (tramite MCP). Separato per poterlo provare senza rete. */
public interface Planner {
    final class Room { public final String id, name; public final boolean free; public final double price;
        public Room(String id, String name, boolean free, double price) { this.id = id; this.name = name; this.free = free; this.price = price; } }

    final class Request { public String roomId, from, to, nome = "", cognome = "", phone = "", status = "riserva", notes = ""; public int pax = 2; public double total; }

    final class PlannerException extends Exception { public PlannerException(String m) { super(m); } }

    List<Room> availability(String from, String to, int guests) throws PlannerException;

    /** Crea la prenotazione e restituisce un riepilogo breve. */
    String create(Request r) throws PlannerException;

    List<Room> rooms() throws PlannerException;
}
