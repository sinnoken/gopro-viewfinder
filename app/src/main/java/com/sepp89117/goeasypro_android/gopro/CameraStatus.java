package com.sepp89117.goeasypro_android.gopro;

/**
 * What the camera says about itself, and what that means. The camera's word is the only source: a command that it
 * accepted changes nothing here. Knows nothing of Android; tested with real messages, see shared/.
 */
public class CameraStatus {
    public volatile boolean isBusy = false;
    public volatile boolean isHot = false;
    public volatile boolean isCold = false;
    public volatile boolean isCharging = false;
    public volatile int remainingBatteryPercent = 0;
    /** The camera has told its battery level; 0 then means that it runs on USB without a battery. */
    public volatile boolean batteryKnown = false;
    /** Null until the camera tells whether it has a battery in it. */
    private volatile Boolean batteryPresent = null;
    /** Recording time left on the card with the current settings, -1 while unknown. */
    public volatile int remainingVideoSeconds = -1;
    /** False while the camera says that it gives no preview, e.g. a HERO10 during a recording. A HERO12 does give one. */
    public volatile boolean previewAvailable = true;

    public volatile boolean isRecording = false;
    /** Length of the running recording, 0 while there is none. */
    public volatile int recordingSeconds = 0;
    /** Null until the camera tells. Also true for the moment of a photo. */
    private volatile Boolean encoding = null;
    private volatile int mode = -1;
    private volatile int progress = 0;

    /** Takes over what matters here; other values are for others. */
    void apply(CameraMessage.Value value) {
        switch (value.id) {
            case 1:
                batteryPresent = value.isTrue();
                break;
            case 2: // bars, or 4 while charging
                isCharging = value.number() == 4;
                break;
            case 6:
                isHot = value.isTrue();
                break;
            case 8:
                isBusy = value.isTrue();
                break;
            case 10:
                if (encoding == null || encoding != value.isTrue()) progress = 0;
                encoding = value.isTrue();
                updateRecording();
                break;
            case 13: // seconds; a HERO10 sends nonsense here while it takes a photo
                progress = (int) value.number();
                updateRecording();
                break;
            case 35:
                remainingVideoSeconds = (int) value.number();
                break;
            case 55:
                previewAvailable = value.isTrue();
                break;
            case 70:
                remainingBatteryPercent = (int) value.number();
                batteryKnown = true;
                break;
            case 85:
                isCold = value.isTrue();
                break;
            case 89:
                mode = (int) value.number();
                updateRecording();
                break;
        }
    }

    /** Encoding decides. The seconds only do for a camera that doesn't tell whether it is encoding. */
    private void updateRecording() {
        isRecording = !takesSinglePhotos() && (encoding == null ? progress != 0 : encoding);
        recordingSeconds = isRecording ? progress : 0;
    }

    /** Photo, night photo, burst and live burst. Time lapse photos go on until they are stopped, like a video. */
    private boolean takesSinglePhotos() {
        return mode >= 16 && mode <= 19 || mode == 25;
    }

    boolean tellsEncoding() {
        return encoding != null;
    }

    void recordingEnded() {
        progress = 0;
        isRecording = false;
        recordingSeconds = 0;
    }

    /** Runs on USB alone. A camera that doesn't tell and still answers at 0% has no battery either. */
    public boolean hasNoBattery() {
        return batteryPresent != null ? !batteryPresent : batteryKnown && remainingBatteryPercent == 0;
    }

    /** Bluetooth is gone. While the preview runs on over WiFi, the last word about recording stands. */
    void disconnected(boolean keepRecording) {
        isHot = false;
        isCold = false;
        previewAvailable = true;
        encoding = null;
        batteryPresent = null; // a battery can be put in or taken out while we are away
        if (!keepRecording) recordingEnded();
    }
}
