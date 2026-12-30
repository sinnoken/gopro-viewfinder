package com.sepp89117.goeasypro_android;

import android.app.Activity;
import android.app.Application;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

import androidx.annotation.NonNull;
import androidx.preference.PreferenceManager;

import com.sepp89117.goeasypro_android.gopro.GoMediaFile;
import com.sepp89117.goeasypro_android.gopro.GoProDevice;
import com.sepp89117.goeasypro_android.quick.QuickPreviewActivity;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.StringWriter;
import java.io.Writer;
import java.lang.ref.WeakReference;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.text.DecimalFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;

public class MyApplication extends Application {
    private boolean ignoreAutoOff = false;
    private boolean autoConnect = false;
    private boolean checkFirmware = true;
    private boolean checkAppUpdate = true;
    private boolean keepAliveWhenPaused = false;
    private volatile boolean appIsPaused = false;
    private volatile WeakReference<Activity> visibleActivity = new WeakReference<>(null);

    private BluetoothAdapter _bluetoothAdapter;
    private ArrayList<GoProDevice> _goProDevices = new ArrayList<>();
    private GoProDevice _focusedDevice = null;
    private JSONObject settingsValues = null;
    private ArrayList<GoMediaFile> _goMediaFiles = new ArrayList<>();

    @Override
    public void onCreate() {
        super.onCreate();

        // Create notification channels (both are BLOCKED by default so users can enable them individually).
        NotificationHelper.ensureChannels(this);

        NotificationHelper.cancelConnected(this); // may be left over if Android ended the app

        SharedPreferences sharedPref = PreferenceManager.getDefaultSharedPreferences(this);
        readPreferences(sharedPref);
        sharedPref.registerOnSharedPreferenceChangeListener(preferenceListener);

        loadSettingsValuesFromRes();
        watchVisibility();
    }

    // Android keeps only a weak reference to it, so it needs this field
    private final SharedPreferences.OnSharedPreferenceChangeListener preferenceListener = (prefs, key) -> readPreferences(prefs);

    private void readPreferences(SharedPreferences sharedPref) {
        ignoreAutoOff = sharedPref.getBoolean("ignore_auto_off", false);
        autoConnect = sharedPref.getBoolean("auto_connect", false);
        checkFirmware = sharedPref.getBoolean("check_firmware", true);
        checkAppUpdate = sharedPref.getBoolean("check_app_update", true);
        keepAliveWhenPaused = sharedPref.getBoolean("keep_alive_when_paused", false);
    }

    /** Hidden means: no screen of the app is started. Also true when the phone's display is off. */
    private void watchVisibility() {
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            private int started = 0;

            @Override
            public void onActivityStarted(@NonNull Activity activity) {
                started++;
                appIsPaused = false;
            }

            @Override
            public void onActivityStopped(@NonNull Activity activity) {
                started--;
                appIsPaused = started <= 0;
            }

            @Override
            public void onActivityCreated(@NonNull Activity activity, Bundle savedInstanceState) {
            }

            @Override
            public void onActivityResumed(@NonNull Activity activity) {
                visibleActivity = new WeakReference<>(activity);
            }

            @Override
            public void onActivityPaused(@NonNull Activity activity) {
                if (visibleActivity.get() == activity) visibleActivity = new WeakReference<>(null);
            }

            @Override
            public void onActivitySaveInstanceState(@NonNull Activity activity, @NonNull Bundle outState) {
            }

            @Override
            public void onActivityDestroyed(@NonNull Activity activity) {
            }
        });
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
    }

    public boolean isAppPaused() {
        return appIsPaused;
    }

    private volatile boolean transferRunning = false;

    /** While files are downloaded, the camera must stay connected even if the app is hidden. */
    public boolean isTransferRunning() {
        return transferRunning;
    }

    public void setTransferRunning(boolean running) {
        transferRunning = running;
        TransferService.set(this, running);
    }

    /**
     * Android may end the app in the background and later restore only its last screen, without a camera.
     * Such a screen starts over from the beginning; it returns true and must not go on.
     */
    public boolean restartWithoutCamera(Activity screen) {
        if (_focusedDevice != null) return false;
        Intent intent = new Intent(screen, QuickPreviewActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        screen.startActivity(intent);
        screen.finish();
        return true;
    }

    public boolean isAutoOffToIgnore() {
        return ignoreAutoOff;
    }

    public boolean shouldAutoConnect() {
        return autoConnect;
    }

    public boolean shouldCheckFirmware() {
        return checkFirmware;
    }

    public boolean shouldCheckAppUpdate() {
        return checkAppUpdate;
    }

    public boolean shouldKeptAliveWhenPaused() {
        return keepAliveWhenPaused;
    }

    public BluetoothAdapter getBluetoothAdapter() {
        return _bluetoothAdapter;
    }

    public void setBluetoothAdapter(BluetoothAdapter bluetoothAdapter) {
        _bluetoothAdapter = bluetoothAdapter;
    }

    private final Map<String, GoProDevice> cameras = new HashMap<>();

    /**
     * The one object for this camera. It is not in {@link #getGoProDevices()} yet,
     * because cameras found while pairing don't belong there until they are paired.
     */
    public synchronized GoProDevice getOrCreateCamera(BluetoothDevice device) {
        return cameras.computeIfAbsent(device.getAddress(), address -> new GoProDevice(this, device));
    }

    /** The screen in front, or null. For the rare dialog that a camera has to show. */
    public Activity getVisibleActivity() {
        return visibleActivity.get();
    }

    public ArrayList<GoProDevice> getGoProDevices() {
        return _goProDevices;
    }

    public void setGoProDevices(ArrayList<GoProDevice> goProDevices) {
        _goProDevices = goProDevices;
    }

    public static boolean checkBtDevConnected(BluetoothDevice device) {
        try {
            Method m = device.getClass().getMethod("isConnected", (Class<?>[]) null);
            Object result = m.invoke(device, (Object[]) null);
            return result != null && (boolean) result;
        } catch (NoSuchMethodException | IllegalAccessException | InvocationTargetException e) {
            e.printStackTrace();
            return false;
        }

    }

    public static String getReadableFileSize(long size) {
        if (size <= 0) return "0";
        final String[] units = new String[]{"B", "kB", "MB", "GB", "TB"};
        int digitGroups = (int) (Math.log10(size) / Math.log10(1024));
        return new DecimalFormat("#,##0.#").format(size / Math.pow(1024, digitGroups)) + " " + units[digitGroups];
    }

    public GoProDevice getFocusedDevice() {
        return _focusedDevice;
    }

    public void setFocusedDevice(GoProDevice goProDevice) {
        _focusedDevice = goProDevice;
    }

    public ArrayList<GoMediaFile> getGoMediaFiles() {
        return _goMediaFiles;
    }

    public void setGoMediaFiles(ArrayList<GoMediaFile> goMediaFiles) {
        _goMediaFiles = goMediaFiles;
    }

    public JSONObject getSettingsValues() {
        return settingsValues;
    }

    private void loadSettingsValuesFromRes() {
        InputStream is = getResources().openRawResource(R.raw.go_settings);
        Writer writer = new StringWriter();
        char[] buffer = new char[1024];
        try {
            Reader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            int n;
            while ((n = reader.read(buffer)) != -1) {
                writer.write(buffer, 0, n);
            }
        } catch (Exception ignored) {

        } finally {
            try {
                is.close();
            } catch (IOException e) {
                e.printStackTrace();
            }
        }

        String jsonString = writer.toString();
        try {
            settingsValues = new JSONObject(jsonString);
        } catch (JSONException e) {
            e.printStackTrace();
        }
    }
}
