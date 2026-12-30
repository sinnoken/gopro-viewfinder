package com.sepp89117.goeasypro_android;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

/**
 * Keeps the app and the processor running while files are downloaded with the app hidden or the display off.
 * The download itself runs in {@link StorageBrowserActivity}.
 */
public class TransferService extends Service {
    private static final String TAG = "TransferService";
    private static final long MAX_AWAKE_MS = 3 * 60 * 60 * 1000;

    private PowerManager.WakeLock wakeLock;

    static void set(Context context, boolean running) {
        Intent intent = new Intent(context, TransferService.class);
        try {
            // Downloads are started by hand, so the app is visible and a plain start is allowed
            if (running) context.startService(intent);
            else context.stopService(intent);
        } catch (RuntimeException e) {
            Log.e(TAG, "The download goes on, but only while Android lets the app run", e);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                startForeground(NotificationHelper.NOTIF_ID_TRANSFER, NotificationHelper.transferNotification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else
                startForeground(NotificationHelper.NOTIF_ID_TRANSFER, NotificationHelper.transferNotification(this));

            if (wakeLock == null) {
                wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "viewfinder:transfer");
                wakeLock.setReferenceCounted(false);
            }
            wakeLock.acquire(MAX_AWAKE_MS);
        } catch (RuntimeException e) {
            Log.e(TAG, "Can't run in the foreground", e);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
