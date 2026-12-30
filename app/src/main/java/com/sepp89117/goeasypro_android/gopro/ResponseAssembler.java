package com.sepp89117.goeasypro_android.gopro;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Puts messages together that the camera sends in several Bluetooth packets.
 * Every characteristic is assembled on its own: a status push may arrive between
 * two packets of an answer on another characteristic and must not disturb it.
 */
class ResponseAssembler {
    private static class Partial {
        final byte[] message;
        int filled = 0;
        int nextPacket = 0; // continuation packets count from 0 to 15 and start over

        Partial(int length) {
            message = new byte[length];
        }

        /** Data beyond the announced length is ignored. */
        void add(byte[] packet, int from) {
            int count = Math.min(message.length - filled, packet.length - from);
            System.arraycopy(packet, from, message, filled, count);
            filled += count;
        }
    }

    private final Map<String, Partial> partials = new ConcurrentHashMap<>();

    /** Returns the message that this packet completes, or null if there is none (yet). */
    byte[] add(String characteristic, byte[] packet) {
        if (packet.length == 0) return null;

        Partial partial;
        int first = packet[0] & 0xff;
        if ((first & 0x80) != 0) {
            partial = partials.get(characteristic);
            if (partial == null) return null; // its beginning was lost
            if ((first & 0x0f) != partial.nextPacket) {
                partials.remove(characteristic); // a packet was lost, so the message is too
                return null;
            }
            partial.nextPacket = (partial.nextPacket + 1) & 0x0f;
            partial.add(packet, 1);
        } else {
            partials.remove(characteristic); // a new message ends an unfinished one
            int headerLength = (first & 0x60) == 0 ? 1 : (first & 0x20) != 0 ? 2 : 3;
            if (packet.length <= headerLength) return null;
            int length = first & 0x1f;
            if (headerLength == 2) length = length << 8 | packet[1] & 0xff;
            else if (headerLength == 3) length = (packet[1] & 0xff) << 8 | packet[2] & 0xff;
            if (length == 0) return null;
            partial = new Partial(length);
            partial.add(packet, headerLength);
            partials.put(characteristic, partial);
        }

        if (partial.filled < partial.message.length) return null;
        partials.remove(characteristic);
        return partial.message;
    }

    /** Forget unfinished messages, for example of a lost connection. */
    void reset() {
        partials.clear();
    }
}
