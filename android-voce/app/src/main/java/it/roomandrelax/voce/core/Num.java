package it.roomandrelax.voce.core;

import java.text.Normalizer;
import java.util.Locale;

/** Numeri in italiano, a cifre o a parole ("centoventi", "due", "1.200", "120,50"). */
public final class Num {
    private Num() {}

    private static final String[] UNITS = {"zero", "uno", "un", "una", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci", "undici", "dodici", "tredici",
        "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove", "venti", "vent", "trenta", "trent", "quaranta", "quarant", "cinquanta", "cinquant",
        "sessanta", "sessant", "settanta", "settant", "ottanta", "ottant", "novanta", "novant"};
    private static final int[] VALUES = {0, 1, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 20, 30, 30, 40, 40, 50, 50, 60, 60, 70, 70, 80, 80, 90, 90};

    public static String norm(String s) {
        String t = Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ITALIAN);
        return t.replace('’', ' ').replace('\'', ' ').replaceAll("[,;:!?\"()]+", " ").replaceAll("\\s+", " ").trim();
    }

    /** Parole come "centoventi" o "cento venti"; null se non è un numero. */
    public static Integer words(String raw) {
        String s = norm(raw).replaceAll("\\be\\b", " ").replaceAll("\\s+", "");
        if (s.isEmpty()) return null;
        return rec(s, 0, 0, 0, 0);
    }

    private static Integer rec(String s, int i, int cur, int tot, int last) {
        if (i == s.length()) return tot + cur;
        // centinaia
        for (String h : new String[] {"cento", "cent"}) {
            if (s.startsWith(h, i) && (last == 0 || (last >= 1 && last <= 9))) {
                Integer r = rec(s, i + h.length(), (cur == 0 ? 1 : cur) * 100, tot, 100);
                if (r != null) return r;
            }
        }
        for (String m : new String[] {"mille", "mila"}) {
            if (s.startsWith(m, i) && tot == 0) {
                Integer r = rec(s, i + m.length(), 0, (cur == 0 ? 1 : cur) * 1000, 1000);
                if (r != null) return r;
            }
        }
        // unità/decine: le più lunghe per prime
        for (int len = 11; len >= 2; len--) {
            for (int k = 0; k < UNITS.length; k++) {
                String w = UNITS[k];
                if (w.length() != len || !s.startsWith(w, i)) continue;
                int v = VALUES[k];
                boolean ok = last == 0 || last >= 100 || (last >= 20 && last % 10 == 0 && v < 10);
                if (!ok) continue;
                Integer r = rec(s, i + w.length(), cur + v, tot, v);
                if (r != null) return r;
            }
        }
        return null;
    }

    /** Primo numero intero nel testo (cifre o parole), oppure null. */
    public static Integer firstInt(String text) {
        String[] t = norm(text).split(" ");
        for (int i = 0; i < t.length; i++) {
            if (t[i].matches("\\d+")) { try { return Integer.parseInt(t[i]); } catch (NumberFormatException e) { return null; } }
            Integer v = words(t[i]);
            if (v == null) continue;
            String joined = t[i];
            for (int j = i + 1; j < t.length; j++) { // "cento venti", "mille e duecento"
                String next = t[j].equals("e") && j + 1 < t.length ? t[j + 1] : t[j];
                Integer w = words(joined + " " + next);
                if (w == null) break;
                v = w; joined = joined + " " + next; if (t[j].equals("e")) j++;
            }
            return v;
        }
        return null;
    }

    /** Importo in euro: "120", "120,50", "1.200", "centoventi euro". */
    public static Double amount(String text) {
        String n = (text == null ? "" : text).toLowerCase(Locale.ITALIAN).replace("euro", " ").replace("€", " ");
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?").matcher(n);
        if (m.find()) {
            String g = m.group();
            if (g.matches("\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?")) g = g.replace(".", "").replace(',', '.'); else g = g.replace(',', '.');
            try { return Double.parseDouble(g); } catch (NumberFormatException e) { return null; }
        }
        Integer v = firstInt(norm(n));
        return v == null ? null : v.doubleValue();
    }
}
