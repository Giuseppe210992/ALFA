package it.roomandrelax.voce;

import android.content.Context;
import android.content.SharedPreferences;

/** Impostazioni salvate sul telefono (solo per questa app). */
final class Prefs {
    private Prefs() {}
    static SharedPreferences sp(Context c) { return c.getSharedPreferences("planner-voce", Context.MODE_PRIVATE); }
    static String url(Context c) { return sp(c).getString("url", "https://planner.roomandrelax.it"); }
    static String token(Context c) { return sp(c).getString("token", ""); }
    static boolean enabled(Context c) { return sp(c).getBoolean("enabled", true); }
    static String status(Context c) { return sp(c).getString("status", "riserva"); }
    static String engine(Context c) { return sp(c).getString("engine", ""); }
    static String voice(Context c) { return sp(c).getString("voice", ""); }
    static float rate(Context c) { return sp(c).getFloat("rate", 1.0f); }
    static int minSeconds(Context c) { return sp(c).getInt("minSec", 10); }
}
