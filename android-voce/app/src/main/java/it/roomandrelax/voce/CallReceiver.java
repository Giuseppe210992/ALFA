package it.roomandrelax.voce;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.telephony.TelephonyManager;

/** Si accorge quando una telefonata finisce (dopo almeno N secondi) e propone di registrare la prenotazione. */
public class CallReceiver extends BroadcastReceiver {
    static final String CHANNEL = "chiamate";

    @Override public void onReceive(Context c, Intent i) {
        if (i == null || !TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(i.getAction())) return;
        String st = i.getStringExtra(TelephonyManager.EXTRA_STATE);
        if (st == null) return;
        SharedPreferences sp = c.getSharedPreferences("call-state", Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(st)) {
            if (sp.getLong("start", 0) == 0) sp.edit().putLong("start", now).apply();
        } else if (TelephonyManager.EXTRA_STATE_IDLE.equals(st)) {
            long start = sp.getLong("start", 0);
            if (start == 0) return;
            sp.edit().remove("start").apply();
            long secs = (now - start) / 1000;
            if (secs > 3 * 3600 || !Prefs.enabled(c) || secs < Prefs.minSeconds(c) || Prefs.token(c).isEmpty()) return;
            notifyEnded(c, secs);
        }
    }

    static void notifyEnded(Context c, long secs) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Fine chiamata", NotificationManager.IMPORTANCE_HIGH));
        Intent open = new Intent(c, CallActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("secs", secs);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle("Chiamata terminata")
            .setContentText("Era una prenotazione? Tocca per rispondere a voce.")
            .setContentIntent(pi).setFullScreenIntent(pi, true).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_CALL).setTimeoutAfter(15 * 60 * 1000L).build();
        nm.notify(1, n);
    }
}
