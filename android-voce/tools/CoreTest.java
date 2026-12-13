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

        // estrazione da una frase libera
        Extract.Parsed x = Extract.parse("Mario Rossi dal 5 all'8 agosto due persone 300 euro", today, true);
        eq("x nome", x.nome + "|" + x.cognome, "Mario|Rossi"); eq("x date", x.from + ">" + x.to, "2027-08-05>2027-08-08"); eq("x pax", x.pax, 2); eq("x prezzo", x.price, 300.0);
        x = Extract.parse("Anna Verdi arriva domani per tre notti siamo in quattro 100 euro", today, true);
        eq("y nome", x.nome + "|" + x.cognome, "Anna|Verdi"); eq("y arrivo", x.from, LocalDate.of(2026, 12, 13)); eq("y notti", x.nights, 3); eq("y pax", x.pax, 4); eq("y prezzo", x.price, 100.0); eq("y partenza", x.to, LocalDate.of(2026, 12, 16));
        x = Extract.parse("prenota a nome di giulia neri venerdì per due notti in due trecentocinquanta euro", today, true);
        eq("z nome", x.nome + "|" + x.cognome, "Giulia|Neri"); eq("z arrivo", x.from, LocalDate.of(2026, 12, 18)); eq("z notti", x.nights, 2); eq("z prezzo parole", x.price, 350.0);
        x = Extract.parse("Luca Bianchi dal 10 al 12 settembre", today, true); eq("w pax assente", x.pax, null); eq("w prezzo assente", x.price, null); eq("w date", x.from + ">" + x.to, "2027-09-10>2027-09-12");
        x = Extract.parse("boh", today, true); eq("niente di utile", x.any() && x.from == null && x.pax == null && x.price == null, false);
        x = Extract.parse("tre persone", today, true); eq("solo persone", x.pax + "|" + x.nome, "3|null"); x = Extract.parse("120,50 euro", today, true); eq("prezzo decimale", x.price, 120.5);
        x = Extract.parse("Paolo Marzo dal 3 al 5 aprile 2 persone", today, true); eq("cognome come mese: nome parziale", x.nome, "Paolo");

        // dialogo completo: una sola frase
        Fake f = new Fake(); Assistant s = new Assistant(f, today, "+39333", "riserva", "durata 2 min");
        step(s.start(), "in una sola frase");
        step(s.answer("Mario Rossi, dal 5 all'8 agosto, due persone, 300 euro"), "Sono libere");
        step(s.answer("la 203"), "Riepilogo: Mario Rossi, 203, dal 5 agosto al 8 agosto, 3 notti, 2 persone, 300 euro");
        Assistant.Reply fin = s.answer("sì confermo"); eq("salvata", fin.saved, true); eq("fine", fin.finished, true);
        eq("richiesta: camera", f.last.roomId, "camera-203"); eq("richiesta: date", f.last.from + ">" + f.last.to, "2027-08-05>2027-08-08"); eq("richiesta: stato riserva", f.last.status, "riserva");
        eq("richiesta: totale", f.last.total, 300.0); eq("richiesta: nome/cognome", f.last.nome + "|" + f.last.cognome, "Mario|Rossi"); eq("richiesta: telefono", f.last.phone, "+39333");
        // manca qualcosa: dice cosa non ha capito e chiede solo quello
        f = new Fake(); f.only = true; s = new Assistant(f, today, "", "riserva", ""); s.start();
        Assistant.Reply m = s.answer("Luca Bianchi dal 10 al 12 settembre"); step(m, "Ho capito: Luca Bianchi, dal 10 settembre al 12 settembre"); step(m, "Non ho capito quante persone siete");
        step(s.answer("tre"), "Riepilogo: Luca Bianchi, Tripla Classic, dal 10 settembre al 12 settembre, 2 notti, 3 persone, 360 euro da listino");
        // manca più di una cosa
        f = new Fake(); f.only = true; s = new Assistant(f, today, "", "riserva", ""); s.start(); m = s.answer("Anna Verdi"); step(m, "Non ho capito la data di arrivo e quante persone siete");
        m = s.answer("domani"); step(m, "Non ho capito la partenza o il numero di notti"); m = s.answer("due notti"); step(m, "Non ho capito quante persone siete"); step(s.answer("2"), "Riepilogo");
        // frase incomprensibile
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(); step(s.answer("boh"), "Non ho capito. Dimmi nome");
        // correzione al riepilogo: cambia solo la parte detta
        f = new Fake(); f.only = true; s = new Assistant(f, today, "", "riserva", ""); s.start(); s.answer("Giulia Neri dal 5 all'8 agosto due persone 300 euro");
        step(s.answer("no"), "Cosa vuoi correggere"); step(s.answer("tre persone"), "3 persone, 300 euro"); step(s.answer("duecentocinquanta euro"), "3 persone, 250 euro");
        Assistant.Reply ok = s.answer("sì"); eq("corretto e salvato", ok.saved && f.last.pax == 3 && f.last.total == 250.0, true);
        // annulla
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(); Assistant.Reply c = s.answer("annulla tutto"); eq("annulla", c.finished && !c.saved, true);
        // nessuna camera libera, poi altre date
        f = new Fake(); f.none = true; s = new Assistant(f, today, "", "riserva", ""); s.start(); Assistant.Reply nr = s.answer("Luca Neri domani due notti tre persone");
        eq("nessuna camera", nr.say.contains("nessuna camera libera") && !nr.finished, true); step(s.answer("sì"), "nuove date"); f.none = false; f.only = true; step(s.answer("dal 12 al 15 settembre"), "Riepilogo: Luca Neri");
        // errore del planner al salvataggio
        f = new Fake(); f.failCreate = true; f.only = true; s = new Assistant(f, today, "", "riserva", ""); s.start(); s.answer("Paolo Gialli dal 5 all'8 agosto due persone"); Assistant.Reply bad = s.answer("sì");
        eq("errore salvataggio", bad.finished && !bad.saved && bad.say.contains("Non sono riuscito"), true);
        // data passata
        s = new Assistant(new Fake(), today, "", "riserva", ""); s.start(); step(s.answer("Anna Verdi il 3 dicembre due persone"), "Non ho capito");
        // il nome già noto non viene sovrascritto da una risposta secca
        f = new Fake(); f.only = true; s = new Assistant(f, today, "", "riserva", ""); s.start(); s.answer("Mario Rossi dal 5 all'8 agosto"); step(s.answer("Venezia"), "Non ho capito");
        // cancellazione a voce
        eq("intento 1", Assistant.cancelIntent("cancella la prenotazione di Rossi"), "rossi");
        eq("intento 2", Assistant.cancelIntent("annulla la prenotazione di Mario Rossi per favore"), "mario rossi per favore");
        eq("intento 3", Assistant.cancelIntent("cancella la prenotazione"), "");
        eq("intento 4", Assistant.cancelIntent("Mario Rossi dal 5 all'8 agosto"), null);
        eq("intento 5", Assistant.cancelIntent("annulla tutto"), null);
        eq("intento 6", Assistant.cancelIntent("elimina Bianchi"), "bianchi");
        f = new Fake(); f.books.add(new Planner.Booking("b1", "Mario Rossi", "Camera 1", "2026-12-20", "2026-12-23", "prenotata"));
        f.books.add(new Planner.Booking("b2", "Luigi Rossi", "Camera 2", "2027-01-10", "2027-01-12", "prenotata"));
        f.books.add(new Planner.Booking("b3", "Anna Verdi", "Camera 1", "2027-02-01", "2027-02-03", "prenotata"));
        f.books.add(new Planner.Booking("b4", "Paolo Rossi", "Camera 1", "2026-11-01", "2026-11-03", "prenotata"));
        f.books.add(new Planner.Booking("b5", "Gigi Rossi", "Camera 2", "2027-03-01", "2027-03-03", "annullata"));
        s = new Assistant(f, today, "", "riserva", ""); s.start();
        step(s.answer("cancella la prenotazione di Rossi"), "Ci sono 2 prenotazioni"); eq("omonimi lista: no passate/annullate", f.cancelled, null);
        m = s.answer("la seconda"); step(m, "Luigi Rossi, Camera 2, dal 10 gennaio al 12 gennaio 2027"); eq("non ancora cancellata", f.cancelled, null);
        m = s.answer("sì"); eq("cancellata b2", f.cancelled + "|" + m.saved + "|" + m.finished, "b2|true|true");
        // scelta per data o per nome
        f.cancelled = null; s = new Assistant(f, today, "", "riserva", ""); s.startCancel(); step(s.answer("rossi"), "Ci sono 2"); step(s.answer("quella del 20 dicembre"), "Mario Rossi, Camera 1"); s.answer("sì"); eq("per data b1", f.cancelled, "b1");
        f.cancelled = null; s = new Assistant(f, today, "", "riserva", ""); s.startCancel(); s.answer("rossi"); step(s.answer("quella di gennaio"), "Luigi Rossi");
        f.cancelled = null; s = new Assistant(f, today, "", "riserva", ""); s.startCancel(); s.answer("rossi"); step(s.answer("Luigi"), "Luigi Rossi"); s.answer("sì"); eq("per nome b2", f.cancelled, "b2");
        // un solo risultato: chiede conferma; no = non cancella
        f.cancelled = null; s = new Assistant(f, today, "", "riserva", ""); s.start(); step(s.answer("cancella la prenotazione di Anna Verdi"), "Ho trovato: Anna Verdi, Camera 1, dal 1 febbraio al 3 febbraio 2027"); m = s.answer("no"); eq("no non cancella", f.cancelled == null && m.finished && !m.saved, true);
        // nessun risultato, poi nome giusto
        s = new Assistant(f, today, "", "riserva", ""); s.startCancel(); step(s.answer("Bianchi"), "Non trovo prenotazioni a nome bianchi"); step(s.answer("Verdi"), "Anna Verdi");
        // omonimo scelto con risposta incomprensibile: richiede, elenca di nuovo
        s = new Assistant(f, today, "", "riserva", ""); s.startCancel(); s.answer("rossi"); step(s.answer("boh"), "Non ho capito quale"); 
        // intento senza nome: lo chiede
        s = new Assistant(f, today, "", "riserva", ""); s.start(); step(s.answer("cancella una prenotazione"), "Quale prenotazione"); step(s.answer("Verdi"), "Anna Verdi");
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
        List<Booking> books = new ArrayList<>(); String cancelled;
        public List<Booking> find(String w, String nb) { List<Booking> l = new ArrayList<>(); for (Booking b : books) if (b.guest.toLowerCase().contains(w.toLowerCase())) l.add(b); return l; }
        public void cancel(String id) { cancelled = id; }
    }
}
