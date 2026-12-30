package com.sepp89117.goeasypro_android.stream;

/** Decides how fast the live preview plays, so that delay doesn't build up. */
public final class LiveCatchUp {
    static final long START_MS = 900;
    static final long STOP_MS = 450;
    static final float FAST = 1.15f;

    private LiveCatchUp() {
    }

    /** Speeds up above START_MS and keeps going until STOP_MS, so the speed doesn't flip back and forth. */
    public static float speedFor(long bufferedMs, float currentSpeed) {
        if (bufferedMs > START_MS) return FAST;
        if (bufferedMs < STOP_MS) return 1f;
        return currentSpeed;
    }
}
