package it.roomandrelax.voce.core;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * Dialogo dopo la telefonata: UNA sola domanda aperta (nome, date, persone, prezzo in una frase);
 * se qualcosa non è chiaro dice cosa non ha capito e chiede solo quello. Salva solo dopo un "sì" al riepilogo.
 */
public final class Assistant {
    public static final class Reply {
        public final String say; public final boolean listen, finished, saved;
        Reply(String say, boolean listen, boolean finished, boolean saved) { this.say = say; this.listen = listen; this.finished = finished; this.saved = saved; }
    }

    private enum Step { FILL, ROOM, CONFIRM, CORRECT, RETRY, END, C_NAME, C_PICK, C_CONFIRM }
    private enum YN { YES, NO, UNKNOWN }

    private final Planner planner; private final LocalDate today; private final String phone, status, callNote;
    private Step step = Step.FILL; private int misses = 0; private boolean firstFill = true;
    private String nome = "", cognome = ""; private LocalDate from, to; private int pax = 0; private Double priceGiven;
    private List<Planner.Booking> cands = new ArrayList<>(); private Planner.Booking target; private String cName = "";
    private List<Planner.Room> free = new ArrayList<>(); private Planner.Room room; private double price;

    public Assistant(Planner planner, LocalDate today, String phone, String status, String callNote) {
        this.planner = planner; this.today = today; this.phone = phone == null ? "" : phone; this.status = "prenotata".equals(status) ? "prenotata" : "riserva"; this.callNote = callNote == null ? "" : callNote;
    }

    public boolean finished() { return step == Step.END; }

    public Reply start() {
        return ask("Dimmi in una sola frase: nome e cognome, date di arrivo e partenza, quante persone e il prezzo. Per esempio: Mario Rossi, dal 5 all'8 agosto, due persone, 300 euro.");
    }

    /** Parte direttamente dalla cancellazione (pulsante "Cancellazione" della notifica). */
    public Reply startCancel() { step = Step.C_NAME; return ask("Quale prenotazione vuoi cancellare? Dimmi nome e cognome, per esempio: Rossi."); }

    private static final java.util.regex.Pattern CANC = java.util.regex.Pattern.compile("^(?:.* )?(?:cancella\\w*|annulla\\w*|elimina\\w*|disdic\\w*|disdetta)(?: (?:la|le|una|questa))?(?: (?:prenotazione|prenotazioni|disdetta))?(?: (?:di|del|della|dei|a nome di|a nome|per|intestata a))?(?: (.*))?$");
    private static final java.util.Set<String> NOISE = new java.util.HashSet<>(java.util.Arrays.asList("signor", "signora", "sig", "dottor", "dott", "per", "favore", "grazie", "di", "del", "della", "la", "il", "prenotazione", "prenotazioni", "a", "nome", "che", "ha", "chiamato", "adesso", "ora"));

    /** Se la frase è una richiesta di cancellazione ("cancella la prenotazione di Rossi") restituisce il nome (anche vuoto), altrimenti null. */
    public static String cancelIntent(String text) {
        String n = Num.norm(text).trim();
        if (!(n.startsWith("cancella") || n.startsWith("annulla") || n.startsWith("elimina") || n.startsWith("disdic") || n.contains("disdetta") || ((n.contains("cancella") || n.contains("annulla")) && n.contains("prenotazione")))) return null;
        if (n.equals("annulla") || n.startsWith("annulla tutto")) return null;
        java.util.regex.Matcher m = CANC.matcher(n); if (!m.matches()) return "";
        return m.group(1) == null ? "" : m.group(1).trim();
    }

    private static List<String> nameTokens(String s) {
        List<String> t = new ArrayList<>(); for (String w : Num.norm(s).split(" ")) if (w.length() >= 2 && !NOISE.contains(w)) t.add(w); return t;
    }

    private Reply cancelSearch(String raw) {
        List<String> tok = nameTokens(raw);
        if (tok.isEmpty()) return again("Non ho capito il nome. Di chi è la prenotazione da cancellare?");
        String key = tok.get(0); for (String w : tok) if (w.length() > key.length()) key = w;
        List<Planner.Booking> all;
        try { all = planner.find(key, today.toString()); } catch (Planner.PlannerException e) { return end("Non riesco a cercare nel planner: " + e.getMessage(), false); }
        List<Planner.Booking> l = new ArrayList<>();
        for (Planner.Booking b : all) {
            if ("annullata".equals(b.status) || b.to.compareTo(today.toString()) < 0) continue;
            String g = Num.norm(b.guest); boolean ok = true; for (String w : tok) if (!g.contains(w)) ok = false;
            if (ok) l.add(b);
        }
        l.sort((a, b) -> a.from.compareTo(b.from));
        cName = raw; cands = l; misses = 0;
        if (l.isEmpty()) { step = Step.C_NAME; return ask("Non trovo prenotazioni a nome " + String.join(" ", tok) + " da oggi in poi. Dimmi di nuovo il nome, oppure di' basta."); }
        if (l.size() == 1) return cancelConfirm(l.get(0));
        step = Step.C_PICK; return ask("Ci sono " + l.size() + " prenotazioni con questo nome. " + candList() + " Quale vuoi cancellare?");
    }

    private String describe(Planner.Booking b) {
        LocalDate f = LocalDate.parse(b.from), t = LocalDate.parse(b.to);
        return b.guest + ", " + b.room + ", dal " + Dates.say(f) + " al " + Dates.say(t) + (f.getYear() != today.getYear() ? " " + f.getYear() : "");
    }

    private String candList() {
        String[] ord = {"la prima", "la seconda", "la terza", "la quarta", "la quinta", "la sesta", "la settima", "l'ottava"};
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < cands.size() && i < ord.length; i++) b.append(ord[i].substring(0, 1).toUpperCase()).append(ord[i].substring(1)).append(": ").append(describe(cands.get(i))).append(". ");
        return b.toString().trim();
    }

    private Planner.Booking pickBooking(String t) {
        String n = Num.norm(t); String[] ord = {"prima", "seconda", "terza", "quarta", "quinta", "sesta", "settima", "ottava"};
        for (int i = 0; i < cands.size() && i < ord.length; i++) if (n.contains(ord[i])) return cands.get(i);
        LocalDate d = Dates.parse(t, today);
        if (d != null) { Planner.Booking hit = null; int c = 0; for (Planner.Booking b : cands) if (b.from.equals(d.toString())) { hit = b; c++; } if (c == 1) return hit;
            if (c == 0) { c = 0; for (Planner.Booking b : cands) if (b.from.compareTo(d.toString()) <= 0 && b.to.compareTo(d.toString()) > 0) { hit = b; c++; } if (c == 1) return hit; } }
        int mo = Dates.monthIn(t);
        if (mo > 0) { Planner.Booking h = null; int k = 0; for (Planner.Booking b : cands) if (LocalDate.parse(b.from).getMonthValue() == mo) { h = b; k++; } if (k == 1) return h; }
        Planner.Booking hit = null; int c = 0;
        for (Planner.Booking b : cands) { String g = Num.norm(b.guest + " " + b.room); boolean ok = false; for (String w : nameTokens(t)) if (g.contains(w)) ok = true; if (ok) { hit = b; c++; } }
        return c == 1 ? hit : null;
    }

    private Reply cancelConfirm(Planner.Booking b) {
        target = b; step = Step.C_CONFIRM; misses = 0;
        return ask("Ho trovato: " + describe(b) + ". Vuoi davvero cancellarla? Dì sì per confermare.");
    }

    private Reply cancelDo() {
        try { planner.cancel(target.id); } catch (Planner.PlannerException e) { return end("Non sono riuscito a cancellare: " + e.getMessage(), false); }
        return end("Fatto. Ho cancellato la prenotazione di " + target.guest + ", " + target.room + ", dal " + Dates.say(LocalDate.parse(target.from)) + " al " + Dates.say(LocalDate.parse(target.to)) + ". Resta in archivio come annullata.", true);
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
        String n = text.trim().replaceAll("[0-9.,;:!?]", " ").replaceAll("\\s+", " ").trim();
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
        if (wantsCancel(t)) return end("Va bene, annullato. Non ho salvato nulla.", false);
        if (step == Step.FILL && firstFill) { String ci = cancelIntent(t); if (ci != null) { step = Step.C_NAME; firstFill = false; return ci.isEmpty() ? ask("Quale prenotazione vuoi cancellare? Dimmi nome e cognome.") : cancelSearch(ci); } }
        switch (step) {
            case C_NAME: { String ci = cancelIntent(t); return cancelSearch(ci != null && !ci.isEmpty() ? ci : t); }
            case C_PICK: {
                Planner.Booking b = pickBooking(t);
                if (b == null) return again("Non ho capito quale. " + candList() + " Dimmi la prima, la seconda, oppure la data di arrivo.");
                return cancelConfirm(b);
            }
            case C_CONFIRM: {
                YN y = yesNo(t);
                if (y == YN.YES) return cancelDo();
                if (y == YN.NO) return end("Va bene, non cancello nulla.", false);
                return again("Vuoi cancellarla? Rispondi sì o no.");
            }
            case FILL: return fill(t, null);
            case CORRECT: return correct(t);
            case ROOM: {
                Planner.Room pick = pickRoom(t);
                if (pick == null) return again("Non ho capito quale camera. " + roomList());
                room = pick; misses = 0; return toConfirm();
            }
            case RETRY: {
                YN y = yesNo(t);
                if (y == YN.YES) { from = null; to = null; step = Step.FILL; misses = 0; return ask("Dimmi le nuove date, per esempio dal 12 al 15 settembre."); }
                if (y == YN.NO) return end("Va bene. Non ho salvato nulla.", false);
                return again("Vuoi provare altre date? Rispondi sì o no.");
            }
            case CONFIRM: {
                YN y = yesNo(t);
                if (y == YN.YES) return save();
                if (y == YN.NO) { step = Step.CORRECT; misses = 0; return ask("Cosa vuoi correggere? Dimmi solo la parte da cambiare, per esempio: tre persone, oppure duecentocinquanta euro, oppure le nuove date."); }
                return correct(t);
            }
            default: return end("Fine.", false);
        }
    }

    /** Applica ciò che la frase contiene; null se non c'era nulla di utile. */
    private String apply(String t, boolean allowName) {
        Extract.Parsed p = Extract.parse(t, today, allowName);
        List<String> notes = new ArrayList<>();
        boolean got = p.any();
        if (!got) got = fillOne(t);
        else {
            if (p.nome != null) { nome = p.nome; cognome = p.cognome == null ? "" : p.cognome; }
            if (p.from != null) { if (p.from.isBefore(today)) notes.add("la data di arrivo è già passata"); else { from = p.from; if (p.to != null) to = p.to; else if (p.nights != null) to = from.plusDays(p.nights); } }
            else if (p.nights != null && from != null) to = from.plusDays(p.nights);
            if (p.to != null && p.from == null && from != null && p.to.isAfter(from)) to = p.to;
            if (p.pax != null) pax = p.pax;
            if (p.price != null) priceGiven = p.price;
            if (p.nome == null && p.from == null && p.pax == null && p.price == null && p.nights == null && p.to == null) got = false;
            // risposta secca a una singola domanda ("tre", "domani", "Mario Rossi")
            if (missing().size() == 1 && p.nome == null && p.from == null && p.pax == null && p.nights == null) fillOne(t);
        }
        if (!got && notes.isEmpty()) return null;
        return notes.isEmpty() ? "" : notes.get(0);
    }

    /** Risposta secca per l'unica informazione che manca. */
    private boolean fillOne(String t) {
        List<String> m = missing(); if (m.size() != 1) return false;
        switch (m.get(0)) {
            case "name": { String[] nm = splitName(t); if (nm == null || Num.firstInt(t) != null) return false; nome = nm[0]; cognome = nm[1]; return true; }
            case "arrival": { LocalDate d = Dates.parse(t, today); if (d == null || d.isBefore(today)) return false; from = d; return true; }
            case "to": { Integer n = Dates.nights(t, today, from); if (n == null || n < 1 || n > 60) return false; to = from.plusDays(n); return true; }
            default: { Integer n = Num.firstInt(t); if (n == null || n < 1 || n > 20) return false; pax = n; return true; }
        }
    }

    private List<String> missing() {
        List<String> m = new ArrayList<>();
        if (nome.isEmpty()) m.add("name"); if (from == null) m.add("arrival"); else if (to == null) m.add("to"); if (pax == 0) m.add("pax");
        return m;
    }

    private static String label(String key) {
        switch (key) { case "name": return "il nome"; case "arrival": return "la data di arrivo"; case "to": return "la partenza o il numero di notti"; default: return "quante persone siete"; }
    }

    private Reply fill(String t, String prefix) {
        boolean first = firstFill; firstFill = false;
        String note = apply(t, nome.isEmpty());
        if (note == null) return again(first ? "Non ho capito. Dimmi nome e cognome, date, persone e prezzo in una frase, per esempio: Mario Rossi, dal 5 all'8 agosto, due persone, 300 euro."
            : "Non ho capito. Ripeti solo " + joinLabels(missing()) + ".");
        misses = 0;
        return proceed(note.isEmpty() ? "" : "Attenzione: " + note + ". ");
    }

    private String joinLabels(List<String> keys) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < keys.size(); i++) b.append(i > 0 ? (i == keys.size() - 1 ? " e " : ", ") : "").append(label(keys.get(i)));
        return b.toString();
    }

    private String understood() {
        List<String> p = new ArrayList<>();
        if (!nome.isEmpty()) p.add(nome + (cognome.isEmpty() ? "" : " " + cognome));
        if (from != null && to != null) p.add("dal " + Dates.say(from) + " al " + Dates.say(to)); else if (from != null) p.add("arrivo il " + Dates.say(from));
        if (pax > 0) p.add(pax + (pax == 1 ? " persona" : " persone"));
        if (priceGiven != null) p.add(fmt(priceGiven) + " euro");
        return String.join(", ", p);
    }

    private Reply proceed(String prefix) {
        List<String> m = missing();
        if (!m.isEmpty()) {
            step = Step.FILL; String u = understood();
            return ask(prefix + (u.isEmpty() ? "" : "Ho capito: " + u + ". ") + "Non ho capito " + joinLabels(m) + ". Dimmi solo " + (m.size() == 1 ? "questo." : "queste informazioni."));
        }
        if (!to.isAfter(from)) { to = null; return proceed(prefix + "La partenza deve essere dopo l'arrivo. "); }
        return checkRooms(prefix);
    }

    private Reply correct(String t) {
        String note = apply(t, true);
        if (note == null) return again("Non ho capito cosa correggere. Dimmi per esempio: tre persone, oppure duecentocinquanta euro.");
        misses = 0; return proceed(note.isEmpty() ? "" : "Attenzione: " + note + ". ");
    }

    private Reply checkRooms(String prefix) {
        List<Planner.Room> list = new ArrayList<>();
        try { for (Planner.Room r : planner.availability(from.toString(), to.toString(), pax)) if (r.free) list.add(r); }
        catch (Planner.PlannerException e) { return end("Non riesco a controllare la disponibilità: " + e.getMessage(), false); }
        free = list;
        if (free.isEmpty()) { step = Step.RETRY; return ask("Mi dispiace, in quelle date non c'è nessuna camera libera. Vuoi provare altre date?"); }
        Planner.Room keep = null; if (room != null) for (Planner.Room r : free) if (r.id.equals(room.id)) keep = r;
        if (keep != null) { room = keep; return toConfirm(); }
        if (free.size() == 1) { room = free.get(0); return toConfirm(); }
        room = null; step = Step.ROOM; return ask(prefix + roomList());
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

    private Reply toConfirm() {
        step = Step.CONFIRM; misses = 0; long nn = ChronoUnit.DAYS.between(from, to);
        price = priceGiven != null ? priceGiven : room.price;
        return ask("Riepilogo: " + nome + (cognome.isEmpty() ? "" : " " + cognome) + ", " + room.name + ", dal " + Dates.say(from) + " al " + Dates.say(to) + ", " + nn + (nn == 1 ? " notte" : " notti")
            + ", " + pax + (pax == 1 ? " persona" : " persone") + ", " + fmt(price) + " euro" + (priceGiven == null ? " da listino" : "") + ". Confermo?");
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
