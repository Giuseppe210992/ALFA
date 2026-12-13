package it.roomandrelax.voce;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.CallLog;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import it.roomandrelax.voce.core.Assistant;
import it.roomandrelax.voce.core.HttpPlanner;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Schermata del dialogo vocale dopo la telefonata: parla, ascolta, e permette sempre di scrivere. */
public class CallActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService ex = Executors.newSingleThreadExecutor();
    private TextView say, heard;
    private EditText input;
    private Button mic, send, close;
    private TextToSpeech tts;
    private boolean ttsReady, finished, listening;
    private String pendingSay; private boolean pendingListen;
    private SpeechRecognizer sr;
    private Assistant assistant;
    private int retries = 0, uid = 0;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        buildUi();
        if (Prefs.token(this).isEmpty()) { say.setText("Manca il token del planner. Apri l'app Planner Voce e inseriscilo."); return; }
        int secs = (int) getIntent().getLongExtra("secs", 0);
        boolean test = getIntent().getBooleanExtra("test", false);
        String note = test ? "prova" : (secs > 0 ? "durata " + (secs / 60) + " min " + (secs % 60) + " s" : "");
        String engine = Prefs.engine(this);
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) { heard.setText("La voce del telefono non è disponibile: puoi scrivere le risposte."); return; }
            Speech.apply(tts, this);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { if (pendingListen) main.post(CallActivity.this::listen); }
                @Override public void onError(String id) { if (pendingListen) main.post(CallActivity.this::listen); }
            });
            ttsReady = true;
            if (pendingSay != null) { String s = pendingSay; pendingSay = null; speakNow(s); }
        }, engine.isEmpty() ? null : engine);
        ex.submit(() -> {
            String phone = "";
            if (!test) { try { Thread.sleep(1500); } catch (InterruptedException ignored) { /* il registro chiamate si aggiorna con un attimo di ritardo */ } phone = lastNumber(); }
            assistant = new Assistant(new HttpPlanner(Prefs.url(this), Prefs.token(this)), LocalDate.now(), phone, Prefs.status(this), note);
            Assistant.Reply r = "cancel".equals(getIntent().getStringExtra("mode")) ? assistant.startCancel() : assistant.start();
            main.post(() -> speak(r.say, r.listen));
        });
    }

    /** Numero dell'ultima chiamata (solo se il permesso è concesso e la chiamata è recente). */
    private String lastNumber() {
        if (checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) return "";
        try (Cursor c = getContentResolver().query(CallLog.Calls.CONTENT_URI, new String[] {CallLog.Calls.NUMBER, CallLog.Calls.DATE}, null, null, "date DESC")) {
            if (c != null && c.moveToFirst() && System.currentTimeMillis() - c.getLong(1) < 5 * 60 * 1000L) { String n = c.getString(0); return n == null ? "" : n; }
        } catch (RuntimeException ignored) { /* permesso revocato o registro non leggibile */ }
        return "";
    }

    private void speak(String text, boolean thenListen) {
        say.setText(text); pendingListen = thenListen;
        if (!ttsReady) { pendingSay = text; if (thenListen && tts == null) main.post(this::listen); return; }
        speakNow(text);
    }

    private void speakNow(String text) {
        int r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "u" + (uid++));
        if (r != TextToSpeech.SUCCESS && pendingListen) main.post(this::listen);
    }

    private void listen() {
        if (finished || listening) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED || !SpeechRecognizer.isRecognitionAvailable(this)) {
            heard.setText("Microfono non disponibile: scrivi la risposta qui sotto."); return;
        }
        if (sr == null) {
            sr = SpeechRecognizer.createSpeechRecognizer(this);
            sr.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle p) { heard.setText("Ti ascolto…"); }
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle p) {}
                @Override public void onEvent(int t, Bundle p) {}
                @Override public void onError(int e) {
                    listening = false;
                    if ((e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) && retries < 1) { retries++; speak("Non ho sentito. Puoi ripetere?", true); }
                    else heard.setText(e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "Non ho sentito: tocca il microfono o scrivi." : "Errore del microfono (" + e + "): puoi scrivere la risposta.");
                }
                @Override public void onResults(Bundle r) {
                    listening = false;
                    ArrayList<String> l = r.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (l == null || l.isEmpty()) { heard.setText("Non ho sentito: tocca il microfono o scrivi."); return; }
                    handle(l.get(0));
                }
            });
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "it-IT").putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        listening = true;
        try { sr.startListening(i); } catch (RuntimeException e) { listening = false; heard.setText("Microfono non disponibile: scrivi la risposta."); }
    }

    private void handle(String text) {
        if (finished || assistant == null) return;
        retries = 0; heard.setText("Hai detto: " + text); mic.setEnabled(false); send.setEnabled(false);
        ex.submit(() -> {
            Assistant.Reply r;
            try { r = assistant.answer(text); }
            catch (RuntimeException e) { main.post(() -> { say.setText("Errore imprevisto: " + e.getMessage()); mic.setEnabled(true); send.setEnabled(true); }); return; }
            main.post(() -> {
                mic.setEnabled(true); send.setEnabled(true);
                if (r.finished) { finished = true; close.setVisibility(View.VISIBLE); mic.setVisibility(View.GONE); send.setVisibility(View.GONE); input.setVisibility(View.GONE); say.setTextColor(r.saved ? Color.rgb(0, 120, 40) : Color.BLACK); }
                speak(r.say, r.listen);
            });
        });
    }

    private void buildUi() {
        float d = getResources().getDisplayMetrics().density; int p = (int) (20 * d);
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(p, p, p, p); root.setBackgroundColor(Color.WHITE);
        TextView title = new TextView(this); title.setText("Planner Voce"); title.setTextSize(14); title.setTextColor(Color.GRAY); root.addView(title);
        say = new TextView(this); say.setTextSize(24); say.setTextColor(Color.BLACK); say.setPadding(0, p, 0, p); say.setText("Un attimo…");
        ScrollView sv = new ScrollView(this); sv.addView(say); root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1f));
        heard = new TextView(this); heard.setTextSize(16); heard.setTextColor(Color.DKGRAY); heard.setPadding(0, 0, 0, p / 2); root.addView(heard);
        input = new EditText(this); input.setHint("Scrivi qui la risposta"); input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES); input.setImeOptions(EditorInfo.IME_ACTION_SEND); input.setSingleLine(true);
        input.setOnEditorActionListener((v, a, e) -> { sendTyped(); return true; }); root.addView(input);
        LinearLayout row = new LinearLayout(this); row.setOrientation(LinearLayout.HORIZONTAL); row.setGravity(Gravity.CENTER);
        mic = new Button(this); mic.setText("Rispondi a voce"); mic.setOnClickListener(v -> { if (tts != null) tts.stop(); pendingListen = false; listening = false; if (sr != null) sr.cancel(); listen(); });
        send = new Button(this); send.setText("Invia"); send.setOnClickListener(v -> sendTyped());
        row.addView(mic, new LinearLayout.LayoutParams(0, -2, 1f)); row.addView(send, new LinearLayout.LayoutParams(0, -2, 1f)); root.addView(row);
        Button cancel = new Button(this); cancel.setText("Annulla"); cancel.setOnClickListener(v -> finish()); root.addView(cancel);
        close = new Button(this); close.setText("Chiudi"); close.setVisibility(View.GONE); close.setOnClickListener(v -> finish()); root.addView(close);
        setContentView(root);
    }

    private void sendTyped() { String t = input.getText().toString().trim(); if (t.isEmpty()) return; input.setText(""); if (tts != null) tts.stop(); pendingListen = false; handle(t); }

    @Override protected void onDestroy() {
        super.onDestroy(); finished = true; ex.shutdownNow();
        if (sr != null) { sr.destroy(); sr = null; }
        if (tts != null) { tts.stop(); tts.shutdown(); }
    }
}
