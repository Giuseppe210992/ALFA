import it.roomandrelax.voce.core.*;
import java.time.LocalDate;
import java.util.*;

public class CoreTest {
    static int fail = 0, total = 0;
    static void eq(String what, Object got, Object want) { total++; if (!Objects.equals(got, want)) { fail++; System.out.println("FALLITO " + what + ": ottenuto " + got + ", atteso " + want); } }

    public static void main(String[] a) throws Exception {
        LocalDate today = LocalDate.of(2026, 12, 12); // sabato
        // numeri
        eq("due", Num.firstInt("siamo in due"), 2); eq("tre cifre", Num.firstInt("2 persone"), 2); eq("centoventi", Num.words("centoventi"), 120); eq("cento venti", Num.firstInt("cento venti euro"), 120);
        eq("centottanta", Num.words("centottanta"), 180); eq("duecentocinquanta", Num.words("duecentocinquanta"), 250); eq("mille e duecento", Num.firstInt("mille e duecento"), 1200);
        eq("ventitre", Num.words("ventitré"), 23); eq("trentuno", Num.words("trentuno"), 31); eq("tre due non somma", Num.firstInt("tre due"), 3); eq("novantanove", Num.words("novantanove"), 99);
        eq("importo 120,50", Num.amount("120,50 euro"), 120.5); eq("importo 1.200", Num.amount("1.200 euro"), 1200.0); eq("importo parole", Num.amount("centocinquanta euro"), 150.0);
        eq("non numero", Num.words("camera"), null);
        // date
        eq("domani", Dates.parse("domani", today), LocalDate.of(2026, 12, 13)); eq("dopodomani", Dates.parse("dopodomani", today), LocalDate.of(2026, 12, 14));
        eq("5 agosto", Dates.parse("il 5 agosto", today), LocalDate.of(2027, 8, 5)); eq("5 dicembre passato→2027", Dates.parse("5 dicembre", today), LocalDate.of(2027, 12, 5));
        eq("20 dicembre", Dates.parse("20 dicembre", today), LocalDate.of(2026, 12, 20)); eq("con anno", Dates.parse("3 marzo 2028", today), LocalDate.of(2028, 3, 3));
        eq("numerico", Dates.parse("5/8", today), LocalDate.of(2027, 8, 5)); eq("venerdì", Dates.parse("venerdì", today), LocalDate.of(2026, 12, 18)); eq("sabato (stesso giorno → +7)", Dates.parse("sabato", today), LocalDate.of(2026, 12, 19));
        eq("tra 3 giorni", Dates.parse("tra tre giorni", today), LocalDate.of(2026, 12, 15)); eq("primo agosto", Dates.parse("primo agosto", today), LocalDate.of(2027, 8, 1)); eq("ventotto agosto", Dates.parse("il ventotto agosto", today), LocalDate.of(2027, 8, 28));
        eq("30 febbraio non valida", Dates.parse("30 febbraio", today), null); eq("nulla", Dates.parse("boh", today), null); eq("il 20", Dates.parse("il 20", today), LocalDate.of(2026, 12, 20));
        LocalDate[] r = Dates.range("dal 5 all'8 agosto", today); eq("range", r == null ? null : r[0] + ">" + r[1], "2027-08-05>2027-08-08");
        r = Dates.range("dal 28 luglio al 2 agosto", today); eq("range mesi", r == null ? null : r[0] + ">" + r[1], "2027-07-28>2027-08-02");
        r = Dates.range("dal 28 al 3 marzo", today); eq("range a cavallo", r == null ? null : r[0] + ">" + r[1], "2027-02-28>2027-03-03");
        eq("range assente", Dates.range("5 agosto", today), null);
        LocalDate arr = LocalDate.of(2027, 8, 5);
        eq("3 notti", Dates.nights("tre notti", today, arr), 3); eq("una notte", Dates.nights("una notte", today, arr), 1); eq("settimana", Dates.nights("una settimana", today, arr), 7);
        eq("weekend", Dates.nights("un weekend", today, arr), 2); eq("data partenza", Dates.nights("l'8 agosto", today, arr), 3); eq("solo numero", Dates.nights("4", today, arr), 4);

        // dialogo completo con planner finto
        Fake f = new Fake(); Assistant s = new Assistant(f, today, "+39333", "riserva", "durata 2 min");
        step(s.start(false), "Era una prenotazione");
        step(s.answer("sì"), "nome"); step(s.answer("Mario Rossi"), "Che giorno arriva");
        step(s.answer("dal 5 all'8 agosto"), "In quanti"); step(s.answer("siamo in due"), "Sono libere");
        step(s.answer("la 203"), "Il prezzo indicato è 300"); step(s.answer("centoventi euro"), "Riepilogo: Mario Rossi, 203, dal 5 agosto al 8 agosto, 3 notti, 2 persone, 120 euro");
        Assistant.Reply fin = s.answer("sì confermo"); eq("salvata", fin.saved, true); eq("fine", fin.finished, true);
        eq("richiesta: camera", f.last.roomId, "camera-203"); eq("richiesta: date", f.last.from + ">" + f.last.to, "2027-08-05>2027-08-08"); eq("richiesta: stato riserva", f.last.status, "riserva");
        eq("richiesta: totale", f.last.total, 120.0); eq("richiesta: nome/cognome", f.last.nome + "|" + f.last.cognome, "Mario|Rossi"); eq("richiesta: telefono", f.last.phone, "+39333");
        // no all'intro
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(false); eq("no intro termina", s.answer("no").finished, true);
        // annulla a metà
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(true); s.answer("Anna Verdi"); Assistant.Reply c = s.answer("annulla tutto"); eq("annulla", c.finished && !c.saved, true);
        // nessuna camera libera
        f = new Fake(); f.none = true; s = new Assistant(f, today, "", "riserva", ""); s.start(true); s.answer("Luca Neri"); s.answer("domani"); s.answer("2 notti"); Assistant.Reply nr = s.answer("tre");
        eq("nessuna camera", nr.say.contains("nessuna camera libera") && !nr.finished, true); eq("riprova", s.answer("no").finished, true);
        // una sola camera → prezzo diretto, prezzo 'no' poi importo
        f = new Fake(); f.only = true; s = new Assistant(f, today, "", "prenotata", ""); s.start(true); s.answer("Giulia Bianchi"); s.answer("20 dicembre"); s.answer("due notti"); Assistant.Reply one = s.answer("2");
        eq("camera unica annunciata", one.say.startsWith("È libera Tripla Classic"), true); s.answer("no"); Assistant.Reply imp = s.answer("duecento"); eq("importo manuale", imp.say.contains("200 euro"), true);
        Assistant.Reply sv = s.answer("sì"); eq("stato prenotata", f.last.status, "prenotata"); eq("totale 200", f.last.total, 200.0);
        // errore del planner al salvataggio
        f = new Fake(); f.failCreate = true; s = new Assistant(f, today, "", "riserva", ""); s.start(true); s.answer("Paolo Gialli"); s.answer("5 agosto"); s.answer("3"); s.answer("2"); s.answer("203"); s.answer("sì"); Assistant.Reply bad = s.answer("sì");
        eq("errore salvataggio", bad.finished && !bad.saved && bad.say.contains("Non sono riuscito"), true);
        // correzione: 'no' al riepilogo ricomincia una volta
        f = new Fake(); s = new Assistant(f, today, "", "riserva", ""); s.start(true); s.answer("Paolo Gialli"); s.answer("5 agosto"); s.answer("3"); s.answer("2"); s.answer("203"); s.answer("sì");
        eq("ricomincia", s.answer("no").say.contains("ricominciamo"), true);
        // risposte incomprensibili
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(true); s.answer("Anna Verdi"); eq("data incomprensibile", s.answer("boh").say.contains("Non ho capito la data"), true);
        System.out.println((total - fail) + "/" + total + " controlli superati" + (fail > 0 ? " — " + fail + " FALLITI" : ""));
        if (args(a)) System.exit(fail == 0 ? 0 : 1);
        System.exit(fail == 0 ? 0 : 1);
    }
    static boolean args(String[] a) { return true; }
    static void step(Assistant.Reply r, String contains) { total++; if (!r.say.contains(contains)) { fail++; System.out.println("FALLITO dialogo: \"" + r.say + "\" non contiene \"" + contains + "\""); } }

    static class Fake implements Planner {
        boolean none, only, failCreate; Request last;
        public List<Room> availability(String from, String to, int g) { List<Room> l = new ArrayList<>();
            if (none) { l.add(new Room("camera-203", "203", false, 300)); return l; }
            l.add(new Room("tripla-classic", "Tripla Classic", true, 360)); if (!only) { l.add(new Room("camera-203", "203", true, 300)); l.add(new Room("camera-201", "201", false, 300)); } return l; }
        public String create(Request r) throws PlannerException { if (failCreate) throw new PlannerException("Date già occupate."); last = r; return "ok"; }
        public List<Room> rooms() { return availability("", "", 1); }
    }
}
