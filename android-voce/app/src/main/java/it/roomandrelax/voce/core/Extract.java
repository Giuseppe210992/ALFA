package it.roomandrelax.voce.core;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Estrae da UNA frase libera (nome, date, notti, persone, prezzo) tutto ciò che riesce a capire. */
public final class Extract {
    private Extract() {}

    public static final class Parsed {
        public String nome, cognome;
        public LocalDate from, to;
        public Integer nights, pax;
        public Double price;
        public boolean any() { return nome != null || from != null || to != null || nights != null || pax != null || price != null; }
    }

    private static final Set<String> STOP = new HashSet<>(Arrays.asList("dal", "da", "al", "all", "a", "per", "il", "la", "in", "e", "con", "arriva", "arrivano", "arrivo", "parte", "partenza", "fino", "tra", "fra",
        "camera", "stanza", "prezzo", "costo", "totale", "siamo", "ospite", "ospiti", "adulti", "adulto", "coppia", "persona", "persone", "euro", "eur", "notte", "notti", "oggi", "domani", "dopodomani", "weekend",
        "settimana", "settimane", "giorno", "giorni", "prenota", "prenotazione", "sono", "vorrebbe", "vorrei", "che", "si", "sì", "ok", "no", "boh", "ehm", "mah", "non", "so", "niente", "nulla", "scusa", "come", "cosa", "eh", "uhm"));
    private static final Set<String> DAYS = new HashSet<>(Arrays.asList("lunedi", "martedi", "mercoledi", "giovedi", "venerdi", "sabato", "domenica"));
    private static final Pattern LEAD = Pattern.compile("^(?:prenota(?:zione|re)?(?:\\s+per)?|nuova\\s+prenotazione|a\\s+nome\\s+di|nome(?:\\s+e\\s+cognome)?|il\\s+nome\\s+(?:è|e)|si\\s+chiama|mi\\s+chiamo|signor[ea]?|sig\\.?|dottor[ea]?|per)\\s+", Pattern.CASE_INSENSITIVE);

    private static boolean isMonth(String t) { for (String m : Dates.MONTHS) if (t.equals(m)) return true; return false; }

    private static Integer numTok(String t) {
        if (t == null) return null;
        if (t.matches("\\d{1,3}")) return Integer.parseInt(t);
        return Num.words(t);
    }

    private static String cap(String s) { return s.isEmpty() ? s : s.substring(0, 1).toUpperCase(Locale.ITALIAN) + s.substring(1).toLowerCase(Locale.ITALIAN); }

    /** @param allowName se false, ignora il nome (già noto): una risposta come "Venezia" non lo sovrascrive. */
    public static Parsed parse(String raw, LocalDate today, boolean allowName) {
        Parsed p = new Parsed();
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) return p;

        // 1) nome: parole iniziali finché non compare una parola "di servizio", una cifra o una data
        String t = text; Matcher lm; while ((lm = LEAD.matcher(t)).find()) t = t.substring(lm.end());
        String[] toks = t.trim().isEmpty() ? new String[0] : t.trim().split("\\s+");
        int k = 0; List<String> name = new ArrayList<>();
        while (k < toks.length && name.size() < 4) {
            String clean = toks[k].replaceAll("[,;:.!?]+$", ""), n = Num.norm(clean);
            if (n.isEmpty() || n.matches(".*\\d.*") || STOP.contains(n) || isMonth(n) || DAYS.contains(n) || Num.words(n) != null || !n.matches("[a-z' ]+") || n.length() < 2 && !n.equals("e")) break;
            name.add(cap(clean)); k++;
            if (toks[k - 1].matches(".*[,;.!?]$")) break; // una virgola chiude il nome
        }
        StringBuilder rest = new StringBuilder(); for (int i = k; i < toks.length; i++) rest.append(toks[i]).append(' ');
        if (!name.isEmpty() && allowName) { p.nome = name.get(0); p.cognome = String.join(" ", name.subList(1, name.size())); }
        String r = rest.toString();
        if (!allowName) r = text; // nome già noto: analizzo tutta la frase

        // 2) prezzo con cifre ("300 euro", "120,50 €", "€ 90")
        Matcher pm = Pattern.compile("(?:€\\s*(\\d+(?:[.,]\\d{1,2})?))|((?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?))\\s*(?:euro|eur|€)(?![a-z])", Pattern.CASE_INSENSITIVE).matcher(r);
        if (pm.find()) { p.price = Num.amount(pm.group()); r = r.substring(0, pm.start()) + " " + r.substring(pm.end()); }

        // 3) da qui in poi lavoro sulle parole normalizzate
        List<String> w = new ArrayList<>(Arrays.asList(Num.norm(r).isEmpty() ? new String[0] : Num.norm(r).split(" ")));
        if (p.price == null) { // prezzo a parole: "centoventi euro"
            int e = w.indexOf("euro"); if (e < 0) e = w.indexOf("eur");
            if (e > 0) for (int len = Math.min(3, e); len >= 1; len--) {
                Integer v = Num.words(String.join(" ", w.subList(e - len, e)));
                if (v != null) { p.price = v.doubleValue(); for (int i = 0; i <= len; i++) w.remove(e - len); break; }
            }
        }
        // persone
        String[] paxWords = {"persona", "persone", "ospite", "ospiti", "adulti", "adulto", "pax", "posti"};
        for (int i = 1; i < w.size() && p.pax == null; i++) {
            if (Arrays.asList(paxWords).contains(w.get(i))) { Integer v = numTok(w.get(i - 1)); if (v != null && v >= 1 && v <= 20) { p.pax = v; w.remove(i); w.remove(i - 1); } }
        }
        for (int i = 0; i < w.size() && p.pax == null; i++) {
            if (w.get(i).equals("coppia")) { p.pax = 2; w.remove(i); break; }
            if (w.get(i).equals("siamo") || w.get(i).equals("sono")) {
                int j = i + 1; if (j < w.size() && w.get(j).equals("in")) j++;
                Integer v = j < w.size() ? numTok(w.get(j)) : null;
                if (v != null && v >= 1 && v <= 20) { p.pax = v; for (int x = j; x >= i; x--) w.remove(x); break; }
            }
        }
        // notti
        for (int i = 0; i < w.size() && p.nights == null; i++) {
            String x = w.get(i);
            if ((x.equals("notte") || x.equals("notti")) && i > 0) { Integer v = numTok(w.get(i - 1)); if (v != null && v >= 1 && v <= 60) { p.nights = v; w.remove(i); w.remove(i - 1); } }
            else if (x.equals("weekend")) { p.nights = 2; w.remove(i); }
            else if ((x.equals("settimana") || x.equals("settimane")) && !(i > 0 && (w.get(i - 1).equals("tra") || w.get(i - 1).equals("fra")))) {
                Integer v = i > 0 ? numTok(w.get(i - 1)) : null; p.nights = Math.min(60, 7 * (v == null ? 1 : v)); w.remove(i); if (v != null) w.remove(i - 1);
            }
        }
        // date
        String dtext = String.join(" ", w);
        LocalDate[] range = Dates.range(dtext, today);
        if (range != null) { p.from = range[0]; p.to = range[1]; p.nights = null; }
        else {
            LocalDate d = Dates.parse(dtext, today);
            if (d != null) { p.from = d; if (p.nights != null) p.to = d.plusDays(p.nights); }
        }
        return p;
    }
}
