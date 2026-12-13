package it.roomandrelax.voce.core;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.DateTimeException;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Date dette a voce in italiano: "domani", "5 agosto", "dal 5 all'8 agosto", "venerdì", "tra 3 giorni". */
public final class Dates {
    private Dates() {}

    public static final String[] MONTHS = {"gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"};
    private static final String[] DAYS = {"lunedi", "martedi", "mercoledi", "giovedi", "venerdi", "sabato", "domenica"};
    private static final List<String> FILLERS = Arrays.asList("di", "del", "il", "l", "dell", "d", "giorno", "primo");

    private static int month(String t) {
        for (int i = 0; i < 12; i++) if (t.equals(MONTHS[i]) || (t.length() >= 3 && t.length() <= 4 && MONTHS[i].startsWith(t) && !t.equals("mar") && !t.equals("ma"))) return i + 1;
        if (t.equals("mar")) return 3;
        return 0;
    }

    /** Mese (1-12) nominato nel testo, 0 se nessuno. */
    public static int monthIn(String text) { for (String w : Num.norm(text).split(" ")) { int m = month(w); if (m > 0) return m; } return 0; }

    private static Integer dayNumber(String tok) {
        if (tok.matches("\\d{1,2}")) return Integer.parseInt(tok);
        if (tok.equals("primo")) return 1;
        Integer w = Num.words(tok);
        return w != null && w >= 1 && w <= 31 ? w : null;
    }

    private static LocalDate dm(int day, int mon, Integer year, LocalDate today) {
        try {
            if (year != null) return LocalDate.of(year < 100 ? 2000 + year : year, mon, day);
            LocalDate d = LocalDate.of(today.getYear(), mon, day);
            return d.isBefore(today) ? d.plusYears(1) : d;
        } catch (DateTimeException e) { return null; }
    }

    public static LocalDate parse(String text, LocalDate today) {
        String n = Num.norm(text);
        if (n.isEmpty()) return null;
        if (n.contains("dopodomani") || n.contains("dopo domani")) return today.plusDays(2);
        if (n.contains("domani")) return today.plusDays(1);
        if (n.contains("oggi") || n.contains("stasera") || n.contains("stanotte")) return today;
        Matcher tra = Pattern.compile("\\b(?:tra|fra)\\s+(.+?)\\s+(giorn[oi]|settiman[ae])").matcher(n);
        if (tra.find()) {
            Integer k = Num.firstInt(tra.group(1));
            if (k != null) return today.plusDays(tra.group(2).startsWith("settim") ? k * 7L : k);
        }
        Matcher num = Pattern.compile("(?<![\\d])(\\d{1,2})[/\\-.](\\d{1,2})(?:[/\\-.](\\d{2,4}))?(?![\\d])").matcher(n);
        if (num.find()) {
            Integer y = num.group(3) == null ? null : Integer.parseInt(num.group(3));
            LocalDate d = dm(Integer.parseInt(num.group(1)), Integer.parseInt(num.group(2)), y, today);
            if (d != null) return d;
        }
        String[] t = n.split(" ");
        for (int k = 0; k < t.length; k++) {
            int mon = month(t[k]);
            if (mon == 0) continue;
            int j = k - 1;
            while (j >= 0 && FILLERS.contains(t[j]) && !t[j].equals("primo")) j--;
            if (j < 0) continue;
            Integer day = dayNumber(t[j]);
            if (day == null) continue;
            Integer year = null;
            if (k + 1 < t.length && t[k + 1].matches("20\\d\\d")) year = Integer.parseInt(t[k + 1]);
            LocalDate d = dm(day, mon, year, today);
            if (d != null) return d;
        }
        for (String tok : t) {
            for (int i = 0; i < 7; i++) if (tok.equals(DAYS[i])) {
                int ahead = (i + 1 - today.getDayOfWeek().getValue() + 7) % 7;
                return today.plusDays(ahead == 0 ? 7 : ahead);
            }
        }
        Matcher only = Pattern.compile("\\b(?:il|giorno)\\s+(\\d{1,2})\\b").matcher(n);
        if (only.find()) {
            int day = Integer.parseInt(only.group(1));
            for (int add = 0; add < 3; add++) {
                try { LocalDate d = LocalDate.of(today.getYear(), today.getMonthValue(), 1).plusMonths(add).withDayOfMonth(day); if (!d.isBefore(today)) return d; } catch (DateTimeException ignored) { /* mese senza quel giorno */ }
            }
        }
        return null;
    }

    /** "dal 5 al 8 agosto", "dal 28 luglio al 2 agosto". Restituisce {arrivo, partenza} o null. */
    public static LocalDate[] range(String text, LocalDate today) {
        String n = Num.norm(text);
        Matcher m = Pattern.compile("^(?:.*\\b)?(?:dal|da)\\s+(.+?)\\s+(?:fino\\s+)?(?:al|all|a)\\s+(.+)$").matcher(n);
        if (!m.find()) return null;
        String left = m.group(1), right = m.group(2);
        LocalDate to = parse(right, today);
        if (to == null) return null;
        LocalDate from = parse(left, today);
        boolean leftHasMonth = Arrays.stream(left.split(" ")).anyMatch(w -> month(w) > 0) || left.matches(".*\\d[/.-]\\d.*");
        if (!leftHasMonth) {
            Integer day = Num.firstInt(left);
            if (day == null) return null;
            try { from = to.withDayOfMonth(day); if (!from.isBefore(to)) from = from.minusMonths(1); } catch (DateTimeException e) { from = null; }
        }
        if (from == null || !to.isAfter(from)) return null;
        return new LocalDate[] {from, to};
    }

    /** Notti: "3 notti", "una settimana", "weekend", oppure una data di partenza. */
    public static Integer nights(String text, LocalDate today, LocalDate arrival) {
        String n = Num.norm(text);
        if (n.contains("weekend") || n.contains("fine settimana")) return 2;
        Matcher w = Pattern.compile("(.*)\\bsettiman[ae]").matcher(n);
        if (w.find()) { Integer k = w.group(1).trim().isEmpty() ? 1 : Num.firstInt(w.group(1)); return k == null ? 7 : Math.min(k * 7, 60); }
        if (n.contains("nott") || n.matches("[\\w ]*")) {
            LocalDate d = parse(n, today);
            if (d != null && d.isAfter(arrival) && !n.contains("nott")) return (int) java.time.temporal.ChronoUnit.DAYS.between(arrival, d);
            Integer k = Num.firstInt(n);
            if (k != null && k >= 1 && k <= 60) return k;
        }
        LocalDate d = parse(n, today);
        if (d != null && d.isAfter(arrival)) return (int) java.time.temporal.ChronoUnit.DAYS.between(arrival, d);
        return null;
    }

    /** Data leggibile a voce: "5 agosto". */
    public static String say(LocalDate d) { return d.getDayOfMonth() + " " + MONTHS[d.getMonthValue() - 1]; }
}
