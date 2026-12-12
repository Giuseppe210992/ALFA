package it.roomandrelax.voce;

import android.content.Context;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Scelta della voce italiana migliore e impostazioni di lettura. */
final class Speech {
    private Speech() {}

    /** Voci italiane installate, dalla migliore: qualità più alta, poi voci online (di solito più naturali). */
    static List<Voice> voices(TextToSpeech t) {
        List<Voice> out = new ArrayList<>();
        try {
            Set<Voice> all = t.getVoices();
            if (all == null) return out;
            for (Voice v : all) {
                if (!"it".equals(v.getLocale().getLanguage())) continue;
                if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                out.add(v);
            }
        } catch (RuntimeException ignored) { /* motore che non elenca le voci */ }
        Collections.sort(out, (a, b) -> {
            if (a.getQuality() != b.getQuality()) return b.getQuality() - a.getQuality();
            if (a.isNetworkConnectionRequired() != b.isNetworkConnectionRequired()) return a.isNetworkConnectionRequired() ? -1 : 1;
            return a.getName().compareTo(b.getName());
        });
        return out;
    }

    static Voice pick(TextToSpeech t, String name) {
        List<Voice> l = voices(t);
        if (l.isEmpty()) return null;
        if (name != null && !name.isEmpty()) for (Voice v : l) if (name.equals(v.getName())) return v;
        return l.get(0);
    }

    static void apply(TextToSpeech t, Context c) {
        t.setLanguage(Locale.ITALIAN);
        try { Voice v = pick(t, Prefs.voice(c)); if (v != null) t.setVoice(v); } catch (RuntimeException ignored) { /* resta la voce di default */ }
        t.setSpeechRate(Prefs.rate(c));
        t.setPitch(1.0f);
    }

    static String label(Voice v, int pos) {
        String q = v.getQuality() >= 400 ? "alta" : v.getQuality() >= 300 ? "buona" : "base";
        return (pos + 1) + ". " + v.getName() + " · qualità " + q + (v.isNetworkConnectionRequired() ? " · online" : " · offline");
    }
}
