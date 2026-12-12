package it.roomandrelax.voce.core;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/** Dialogo a domande e risposte: raccoglie i dati di una prenotazione dopo una telefonata e la salva solo dopo un "sì" finale. */
public final class Assistant {
    public static final class Reply {
        public final String say; public final boolean listen, finished, saved;
        Reply(String say, boolean listen, boolean finished, boolean saved) { this.say = say; this.listen = listen; this.finished = finished; this.saved = saved; }
    }

    private enum Step { INTRO, NAME, ARRIVAL, NIGHTS, GUESTS, ROOM, PRICE, CONFIRM, RETRY, END }
    private enum YN { YES, NO, UNKNOWN }

    private final Planner planner; private final LocalDate today; private final String phone, status, callNote;
    private Step step = Step.INTRO; private int restarts = 0, misses = 0; private boolean askAmount;
    private String nome = "", cognome = ""; private LocalDate from, to; private int pax = 2;
    private List<Planner.Room> free = new ArrayList<>(); private Planner.Room room; private double price;

    public Assistant(Planner planner, LocalDate today, String phone, String status, String callNote) {
        this.planner = planner; this.today = today; this.phone = phone == null ? "" : phone; this.status = "prenotata".equals(status) ? "prenotata" : "riserva"; this.callNote = callNote == null ? "" : callNote;
    }

    public boolean finished() { return step == Step.END; }

    public Reply start(boolean skipIntro) {
        if (skipIntro) { step = Step.NAME; return ask("Dimmi nome e cognome dell'ospite."); }
        return ask("Chiamata terminata. Era una prenotazione?");
    }

    private Reply ask(String s) { return new Reply(s, true, false, false); }
    private Reply end(String s, boolean saved) { step = Step.END; return new Reply(s, false, true, saved); }
    private Reply again(String s) { misses++; return ask(misses >= 3 ? s + " Se preferisci, scrivi la risposta qui sotto." : s); }

    static YN yesNo(String text) {
        String n = " " + Num.norm(text) + " ";
        for (String w : new String[] {" no ", " non ", " annulla ", " niente ", " negativo ", " sbagliato ", " nope "}) if (n.contains(w)) return YN.NO;
        for (String w : new String[] {" si ", " certo ", " ok ", " okay ", " va bene ", " esatto ", " confermo ", " conferma ", " giusto ", " yes ", " perfetto ", " esattamente ", " assolutamente ", " procedi "}) if (n.contains(w)) return YN.YES;
        return YN.UNKNOWN;
    }

    private static boolean wantsCancel(String text) {
        String n = " " + Num.norm(text) + " ";
        for (String w : new String[] {" annulla tutto ", " stop ", " basta ", " lascia stare ", " non importa ", " esci ", " chiudi "}) if (n.contains(w)) return true;
        return false;
    }

    static String[] splitName(String text) {
        String n = text.trim().replaceAll("(?i)\\b(si chiama|il nome è|il nome e|mi chiamo|a nome di|nome e cognome|è|e' |signor[ea]?|sig\\.)\\b", " ").replaceAll("[0-9.,;:!?]", " ").replaceAll("\\s+", " ").trim();
        if (n.isEmpty()) return null;
        String[] parts = n.split(" "); StringBuilder first = new StringBuilder(), last = new StringBuilder();
        for (int i = 0; i < parts.length && i < 4; i++) {
            String p = parts[i].substring(0, 1).toUpperCase() + parts[i].substring(1).toLowerCase();
            if (i == 0) first.append(p); else { if (last.length() > 0) last.append(' '); last.append(p); }
        }
        return new String[] {first.toString(), last.toString()};
    }

    public Reply answer(String text) {
        if (step == Step.END) return end("Ho già finito.", false);
        String t = text == null ? "" : text.trim();
        if (t.isEmpty()) return again("Non ho sentito. Puoi ripetere?");
        if (step != Step.INTRO && wantsCancel(t)) return end("Va bene, annullato. Non ho salvato nulla.", false);
        switch (step) {
            case INTRO: {
                YN y = yesNo(t);
                if (y == YN.NO) return end("Va bene, nessuna prenotazione.", false);
                if (y == YN.YES) { step = Step.NAME; misses = 0; return ask("Dimmi nome e cognome dell'ospite."); }
                return again("Era una prenotazione? Rispondi sì o no.");
            }
            case NAME: {
                String[] nm = splitName(t);
                if (nm == null) return again("Non ho capito il nome. Puoi ripeterlo?");
                nome = nm[0]; cognome = nm[1]; step = Step.ARRIVAL; misses = 0;
                return ask("Ok, " + nome + (cognome.isEmpty() ? "" : " " + cognome) + ". Che giorno arriva? Puoi dire anche dal 5 all'8 agosto.");
            }
            case ARRIVAL: {
                LocalDate[] r = Dates.range(t, today);
                if (r != null) { from = r[0]; to = r[1]; misses = 0; return afterDates(); }
                LocalDate d = Dates.parse(t, today);
                if (d == null) return again("Non ho capito la data. Dimmi per esempio cinque agosto.");
                if (d.isBefore(today)) return again("Quella data è già passata. Dimmi la data di arrivo.");
                from = d; step = Step.NIGHTS; misses = 0;
                return ask("Arrivo il " + Dates.say(from) + ". Quante notti si ferma?");
            }
            case NIGHTS: {
                Integer n = Dates.nights(t, today, from);
                if (n == null || n < 1 || n > 60) return again("Non ho capito. Quante notti? Dimmi un numero, oppure la data di partenza.");
                to = from.plusDays(n); misses = 0; return afterDates();
            }
            case GUESTS: {
                Integer n = Num.firstInt(t);
                if (n == null || n < 1 || n > 20) return again("Non ho capito. In quanti sono?");
                pax = n; misses = 0; return checkRooms();
            }
            case ROOM: {
                Planner.Room pick = pickRoom(t);
                if (pick == null) return again("Non ho capito quale camera. " + roomList());
                room = pick; price = pick.price; step = Step.PRICE; misses = 0; return ask(priceAsk());
            }
            case RETRY: {
                YN y = yesNo(t);
                if (y == YN.YES) { step = Step.ARRIVAL; from = null; to = null; misses = 0; return ask("Dimmi le nuove date. Per esempio dal 12 al 15 settembre."); }
                if (y == YN.NO) return end("Va bene. Non ho salvato nulla.", false);
                return again("Vuoi provare altre date? Rispondi sì o no.");
            }
            case PRICE: {
                YN y = yesNo(t);
                Double a = Num.amount(t);
                if (a != null && a >= 0 && !(y == YN.YES && a == 0)) { price = a; askAmount = false; return toConfirm(); }
                if (y == YN.YES && !askAmount) return toConfirm();
                if (y == YN.NO) { askAmount = true; misses = 0; return ask("Dimmi l'importo totale in euro."); }
                return again(askAmount ? "Non ho capito l'importo. Dimmi quanti euro." : "Va bene " + fmt(price) + " euro? Rispondi sì, oppure dimmi un altro importo.");
            }
            case CONFIRM: {
                YN y = yesNo(t);
                if (y == YN.YES) return save();
                if (y == YN.NO) {
                    if (restarts >= 1) return end("Va bene, non ho salvato nulla.", false);
                    restarts++; step = Step.NAME; misses = 0; from = null; to = null; return ask("Va bene, ricominciamo. Dimmi nome e cognome dell'ospite.");
                }
                return again("Confermo la prenotazione? Rispondi sì o no.");
            }
            default: return end("Fine.", false);
        }
    }

    private Reply afterDates() {
        if (!to.isAfter(from)) { step = Step.ARRIVAL; return ask("La partenza deve essere dopo l'arrivo. Dimmi di nuovo le date."); }
        step = Step.GUESTS; return ask("Dal " + Dates.say(from) + " al " + Dates.say(to) + ", " + ChronoUnit.DAYS.between(from, to) + (ChronoUnit.DAYS.between(from, to) == 1 ? " notte" : " notti") + ". In quanti sono?");
    }

    private Reply checkRooms() {
        try {
            free = new ArrayList<>();
            for (Planner.Room r : planner.availability(from.toString(), to.toString(), pax)) if (r.free) free.add(r);
        } catch (Planner.PlannerException e) { return end("Non riesco a controllare la disponibilità: " + e.getMessage(), false); }
        if (free.isEmpty()) { step = Step.RETRY; return ask("Mi dispiace, in quelle date non c'è nessuna camera libera. Vuoi provare altre date?"); }
        if (free.size() == 1) { room = free.get(0); price = room.price; step = Step.PRICE; return ask("È libera " + room.name + ". " + priceAsk()); }
        step = Step.ROOM; return ask(roomList());
    }

    private String roomList() {
        StringBuilder b = new StringBuilder("Sono libere: ");
        for (int i = 0; i < free.size(); i++) b.append(i > 0 ? (i == free.size() - 1 ? " e " : ", ") : "").append(free.get(i).name).append(" a ").append(fmt(free.get(i).price)).append(" euro");
        return b.append(". Quale preferisci?").toString();
    }

    private Planner.Room pickRoom(String t) {
        String n = Num.norm(t); Planner.Room best = null; int bestScore = 0; boolean tie = false;
        String[] ord = {"prima", "seconda", "terza", "quarta", "quinta"};
        for (int i = 0; i < free.size() && i < ord.length; i++) if (n.contains(ord[i])) return free.get(i);
        for (Planner.Room r : free) {
            int score = 0; for (String w : Num.norm(r.name).split(" ")) if (w.length() >= 2 && n.contains(w)) score += w.length();
            if (score > bestScore) { best = r; bestScore = score; tie = false; } else if (score == bestScore && score > 0) tie = true;
        }
        return tie ? null : best;
    }

    private String priceAsk() { return "Il prezzo indicato è " + fmt(price) + " euro in totale. Va bene, oppure dimmi un altro importo."; }

    private Reply toConfirm() {
        step = Step.CONFIRM; misses = 0; long nn = ChronoUnit.DAYS.between(from, to);
        return ask("Riepilogo: " + nome + (cognome.isEmpty() ? "" : " " + cognome) + ", " + room.name + ", dal " + Dates.say(from) + " al " + Dates.say(to) + ", " + nn + (nn == 1 ? " notte" : " notti")
            + ", " + pax + (pax == 1 ? " persona" : " persone") + ", " + fmt(price) + " euro. Confermo?");
    }

    private Reply save() {
        Planner.Request q = new Planner.Request(); q.roomId = room.id; q.from = from.toString(); q.to = to.toString(); q.nome = nome; q.cognome = cognome; q.phone = phone; q.pax = pax; q.total = price; q.status = status;
        q.notes = "Inserita dall'assistente vocale dopo la telefonata" + (callNote.isEmpty() ? "." : " (" + callNote + ").");
        try { planner.create(q); }
        catch (Planner.PlannerException e) { return end("Non sono riuscito a salvare: " + e.getMessage(), false); }
        return end("Fatto. Prenotazione registrata" + ("riserva".equals(status) ? " come riserva da controllare" : "") + ": " + room.name + ", dal " + Dates.say(from) + " al " + Dates.say(to) + ", " + fmt(price) + " euro.", true);
    }

    static String fmt(double v) { return v == Math.rint(v) ? String.valueOf((long) v) : String.format(java.util.Locale.ITALIAN, "%.2f", v); }
}
