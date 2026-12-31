package com.sepp89117.goeasypro_android.gopro;

/** Decides what follows a stop command, some seconds after it was sent. */
final class StopCheck {
    static final int TRIES = 3;

    enum Next {DONE, AGAIN, TELL}

    private StopCheck() {
    }

    /**
     * Without Bluetooth nothing more can be sent, so the person has to hear about it.
     *
     * @param encoding the camera's last word; false too for a camera that never tells
     */
    static Next after(int attempt, boolean connected, boolean encoding) {
        if (!encoding) return Next.DONE;
        return connected && attempt < TRIES ? Next.AGAIN : Next.TELL;
    }
}
