package com.sepp89117.goeasypro_android.gopro;

/** Decides what follows a stop command. The web remote has the same rules; shared/rules.json holds the examples. */
final class StopCheck {
    static final int TRIES = 3;
    /** Covers whole-second lengths and the time that the radio takes. */
    static final int NEW_RECORDING_MS = 3000;

    enum Next {DONE, AGAIN, TELL}

    private StopCheck() {
    }

    /**
     * For a stop that could not be sent: whether the recording found after reconnecting began after the stop was
     * pressed, so that somebody started it on the camera. One that reports no length gets the benefit of the stop.
     */
    static boolean recordingIsNewer(long stopPressedAt, long now, int seconds) {
        return seconds > 0 && now - seconds * 1000L > stopPressedAt + NEW_RECORDING_MS;
    }

    /**
     * Some seconds after it was sent. Without Bluetooth nothing more can be sent, so the person has to hear about it.
     *
     * @param encoding the camera's last word; false too for a camera that never tells
     */
    static Next after(int attempt, boolean connected, boolean encoding) {
        if (!encoding) return Next.DONE;
        return connected && attempt < TRIES ? Next.AGAIN : Next.TELL;
    }
}
