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

    static final String ACTION_NO = "it.roomandrelax.voce.NO_PRENOTAZIONE";

    @Override public void onReceive(Context c, Intent i) {
        if (i != null && ACTION_NO.equals(i.getAction())) {
            NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (m != null) m.cancel(1);
            return;
        }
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
        Intent no = new Intent(c, CallReceiver.class).setAction(ACTION_NO).setPackage(c.getPackageName());
        PendingIntent pno = PendingIntent.getBroadcast(c, 2, no, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent canc = new Intent(c, CallActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("secs", secs).putExtra("mode", "cancel");
        PendingIntent pc = PendingIntent.getActivity(c, 3, canc, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle("Chiamata terminata")
            .setContentText("Era una prenotazione o una cancellazione?")
            .setContentIntent(pi).setAutoCancel(true)
            .addAction(new Notification.Action.Builder(null, "Prenotazione", pi).build())
            .addAction(new Notification.Action.Builder(null, "Cancellazione", pc).build())
            .addAction(new Notification.Action.Builder(null, "No", pno).build())
            .setCategory(Notification.CATEGORY_CALL).setTimeoutAfter(15 * 60 * 1000L).build();
        nm.notify(1, n);
    }
}
