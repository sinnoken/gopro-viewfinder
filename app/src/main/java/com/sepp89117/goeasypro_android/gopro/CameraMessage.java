package com.sepp89117.goeasypro_android.gopro;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Takes the camera's answers and pushes apart. Knows nothing of Android; tested with real messages, see shared/. */
class CameraMessage {
    /** One status or setting: its number and what the camera says about it. */
    static class Value {
        final int id;
        final byte[] bytes;

        Value(int id, byte[] bytes) {
            this.id = id;
            this.bytes = bytes;
        }

        /** Numbers are big-endian and unsigned, of any length. */
        long number() {
            long number = 0;
            for (byte b : bytes) number = number << 8 | (b & 0xff);
            return number;
        }

        boolean isTrue() {
            return number() != 0;
        }
    }

    /**
     * The values of an answer: after its number and result, [id, length, value] for each. An id comes several times in
     * the list of options. Values that the camera doesn't have (length 0) are left out, and so is one that was cut off.
     */
    static List<Value> values(byte[] message) {
        List<Value> values = new ArrayList<>();
        for (int i = 2; i + 1 < message.length; ) {
            int length = message[i + 1] & 0xff;
            int from = i + 2;
            if (from + length > message.length) break;
            if (length > 0) {
                values.add(new Value(message[i] & 0xff, Arrays.copyOfRange(message, from, from + length)));
            }
            i = from + length;
        }
        return values;
    }

    /** Sent by the camera of its own accord: says nothing about whether it is done with the last request. */
    static boolean isPush(byte[] message) {
        int id = message[0] & 0xff;
        int action = message.length > 1 ? message[1] & 0xff : 0;
        switch (id) {
            case 0x92: // settings
            case 0x93: // statuses
            case 0xA2: // available options
                return true;
            case 0xF5: // presets, live stream
                return action == 0xF3 || action == 0xF5;
            default:
                return false;
        }
    }

    /** What the camera is: the answer to "hardware info". */
    static class HardwareInfo {
        final int modelId;
        final String modelName, boardType, firmware, serialNumber, ssid, mac;

        HardwareInfo(byte[] message) {
            byte[][] fields = new byte[7][0]; // each has its length in front
            for (int i = 2, n = 0; n < fields.length && i < message.length && i + 1 + (message[i] & 0xff) <= message.length; n++) {
                fields[n] = Arrays.copyOfRange(message, i + 1, i + 1 + (message[i] & 0xff));
                i += 1 + fields[n].length;
            }
            modelId = (int) new Value(0, fields[0]).number();
            modelName = text(fields[1]);
            boardType = text(fields[2]);
            firmware = text(fields[3]);
            serialNumber = text(fields[4]);
            ssid = text(fields[5]);
            mac = text(fields[6]);
        }

        private static String text(byte[] field) {
            return new String(field, StandardCharsets.UTF_8).trim();
        }
    }
}
