package it.roomandrelax.voce;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import it.roomandrelax.voce.core.HttpPlanner;
import it.roomandrelax.voce.core.Planner;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Impostazioni: indirizzo e token del planner, permessi, prove. */
public class MainActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService ex = Executors.newSingleThreadExecutor();
    private EditText url, token, minSec; private Switch enabled; private Spinner status; private TextView perms, result;
    private float d;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        d = getResources().getDisplayMetrics().density; int p = (int) (16 * d);
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(p, p, p, p);
        ScrollView sv = new ScrollView(this); sv.addView(root); setContentView(sv);
        root.addView(text("Planner Voce", 26, Color.BLACK));
        root.addView(text("Dopo ogni telefonata ti chiede a voce se era una prenotazione e la registra nel planner, solo dopo il tuo sì finale.", 14, Color.DKGRAY));

        root.addView(label("Indirizzo del planner (https)"));
        url = new EditText(this); url.setInputType(InputType.TYPE_TEXT_VARIATION_URI); url.setText(Prefs.url(this)); url.setSingleLine(true); root.addView(url);
        root.addView(label("Token \"Agente AI\" (creato nel planner → Collaboratori e agenti)"));
        token = new EditText(this); token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); token.setHint(Prefs.token(this).isEmpty() ? "Incolla il token" : "Già impostato (scrivi per cambiarlo)"); token.setSingleLine(true); root.addView(token);

        enabled = new Switch(this); enabled.setText("Attiva dopo ogni chiamata"); enabled.setChecked(Prefs.enabled(this)); enabled.setPadding(0, p, 0, p / 2); root.addView(enabled);
        root.addView(label("Come segnare la prenotazione"));
        status = new Spinner(this); status.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, new String[] {"Riserva (da controllare)", "Prenotata"}));
        status.setSelection("prenotata".equals(Prefs.status(this)) ? 1 : 0); root.addView(status);
        root.addView(label("Ignora chiamate più brevi di (secondi)"));
        minSec = new EditText(this); minSec.setInputType(InputType.TYPE_CLASS_NUMBER); minSec.setText(String.valueOf(Prefs.minSeconds(this))); root.addView(minSec);

        root.addView(button("Salva", v -> save()));
        root.addView(text("Permessi", 18, Color.BLACK));
        perms = text("", 14, Color.DKGRAY); root.addView(perms);
        root.addView(button("Concedi i permessi", v -> askPermissions()));
        if (Build.VERSION.SDK_INT >= 34) root.addView(button("Apri subito a schermo intero (Android 14)", v -> openFullScreenSettings()));
        root.addView(text("Prove", 18, Color.BLACK));
        root.addView(button("Prova la connessione al planner", v -> testConnection()));
        root.addView(button("Prova l'assistente adesso", v -> startActivity(new Intent(this, CallActivity.class).putExtra("test", true))));
        result = text("", 14, Color.DKGRAY); root.addView(result);
        root.addView(text("Se il telefono blocca le app in background (Huawei/Honor, Xiaomi, Samsung), consenti l'avvio automatico e togli il risparmio energetico per Planner Voce, altrimenti non si accorge che hai riagganciato. Il registro chiamate serve solo a compilare il numero dell'ospite.", 12, Color.GRAY));
    }

    @Override protected void onResume() { super.onResume(); showPerms(); }

    private TextView text(String s, int sp, int color) { TextView t = new TextView(this); t.setText(s); t.setTextSize(sp); t.setTextColor(color); t.setPadding(0, (int) (8 * d), 0, (int) (4 * d)); return t; }
    private TextView label(String s) { return text(s, 13, Color.DKGRAY); }
    private Button button(String s, android.view.View.OnClickListener l) { Button x = new Button(this); x.setText(s); x.setOnClickListener(l); return x; }

    private void save() {
        String u = url.getText().toString().trim();
        if (!u.startsWith("https://")) { Toast.makeText(this, "L'indirizzo deve iniziare con https://", Toast.LENGTH_LONG).show(); return; }
        SharedPreferences.Editor e = Prefs.sp(this).edit().putString("url", u).putBoolean("enabled", enabled.isChecked()).putString("status", status.getSelectedItemPosition() == 1 ? "prenotata" : "riserva");
        String t = token.getText().toString().trim(); if (!t.isEmpty()) e.putString("token", t);
        int s = 10; try { s = Math.max(0, Math.min(600, Integer.parseInt(minSec.getText().toString().trim()))); } catch (NumberFormatException ignored) { /* resta 10 */ }
        e.putInt("minSec", s).apply(); token.setText(""); token.setHint("Già impostato (scrivi per cambiarlo)");
        Toast.makeText(this, "Salvato", Toast.LENGTH_SHORT).show();
    }

    private List<String> wanted() {
        List<String> l = new ArrayList<>(); l.add(Manifest.permission.READ_PHONE_STATE); l.add(Manifest.permission.RECORD_AUDIO); l.add(Manifest.permission.READ_CALL_LOG);
        if (Build.VERSION.SDK_INT >= 33) l.add(Manifest.permission.POST_NOTIFICATIONS); return l;
    }

    private void showPerms() {
        StringBuilder b = new StringBuilder();
        String[] names = {"Stato del telefono (sapere quando riaggancio)", "Microfono (risposte a voce)", "Registro chiamate (numero dell'ospite, facoltativo)", "Notifiche"};
        List<String> w = wanted();
        for (int i = 0; i < w.size(); i++) b.append(checkSelfPermission(w.get(i)) == PackageManager.PERMISSION_GRANTED ? "✔ " : "✘ ").append(names[i]).append('\n');
        perms.setText(b.toString().trim());
    }

    private void askPermissions() {
        List<String> need = new ArrayList<>();
        for (String s : wanted()) if (checkSelfPermission(s) != PackageManager.PERMISSION_GRANTED) need.add(s);
        if (need.isEmpty()) { Toast.makeText(this, "Permessi già concessi", Toast.LENGTH_SHORT).show(); return; }
        requestPermissions(need.toArray(new String[0]), 1);
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) { super.onRequestPermissionsResult(code, p, r); showPerms(); }

    private void openFullScreenSettings() {
        try { startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName()))); }
        catch (RuntimeException e) { Toast.makeText(this, "Impostazione non disponibile su questo telefono", Toast.LENGTH_LONG).show(); }
    }

    private void testConnection() {
        String u = url.getText().toString().trim(), t = token.getText().toString().trim(); if (t.isEmpty()) t = Prefs.token(this);
        final String tok = t; result.setText("Provo…");
        ex.submit(() -> {
            String msg;
            try { List<Planner.Room> r = new HttpPlanner(u, tok).rooms(); msg = "Collegato: " + r.size() + " camere (" + names(r) + ")."; }
            catch (Planner.PlannerException e) { msg = "Errore: " + e.getMessage(); }
            final String m = msg; main.post(() -> result.setText(m));
        });
    }

    private static String names(List<Planner.Room> r) { StringBuilder b = new StringBuilder(); for (Planner.Room x : r) { if (b.length() > 0) b.append(", "); b.append(x.name); } return b.toString(); }
}
