package com.sepp89117.goeasypro_android.gopro;

import java.util.ArrayList;
import java.util.List;

public class GoProProtocol {
    private static final int MAX_PACKET = 20;

    /** The value of a setting: big-endian and unsigned. Most have one byte, the time lapse intervals (30, 32) have eight. */
    static int settingValue(byte[] message, int from, int length) {
        long value = 0;
        for (int i = from; i < from + length; i++) value = value << 8 | (message[i] & 0xff);
        return (int) value;
    }

    static byte[] setSettingMessage(int settingId, int value, int length) {
        byte[] msg = new byte[3 + length];
        msg[0] = (byte) (2 + length);
        msg[1] = (byte) settingId;
        msg[2] = (byte) length;
        for (int i = 0; i < length && i < 4; i++) msg[msg.length - 1 - i] = (byte) (value >> (8 * i));
        return msg;
    }

    public static List<byte[]> packetizeMessage(byte[] msg) {
        List<byte[]> packets = new ArrayList<>();
        int len = msg.length;

        if (len < MAX_PACKET) { // header included
            // Package with 8-bit header
            byte[] packet = new byte[1 + len];
            packet[0] = (byte) len;
            System.arraycopy(msg, 0, packet, 1, len);
            packets.add(packet);
            return packets;
        }

        // Message and header don't fit in one packet
        // Split into N packets with packet 1 containing a start packet header and packets 2..N containing a continuation packet header
        // Starter package with 16-bit header (0x2000 | len)
        int header = 0x2000 | len;
        int chunkSize = 19; // 1 byte for the header

        // First packet with 2-byte header
        int firstPayloadLen = chunkSize - 1;
        byte[] firstPacket = new byte[2 + firstPayloadLen];
        firstPacket[0] = (byte) ((header >> 8) & 0xFF); // High byte
        firstPacket[1] = (byte) (header & 0xFF);        // Low byte
        System.arraycopy(msg, 0, firstPacket, 2, firstPayloadLen);
        packets.add(firstPacket);

        // Follow-up packets with continuation packet header
        int offset = firstPayloadLen;
        int counter = 0;
        while (offset < len) {
            int remaining = len - offset;
            int payloadLen = Math.min(chunkSize, remaining);
            byte[] packet = new byte[1 + payloadLen];
            packet[0] = (byte) (0x80 | (counter & 0x0F)); // Continuation packet header
            System.arraycopy(msg, offset, packet, 1, payloadLen);
            packets.add(packet);

            offset += payloadLen;
            counter = (counter + 1) & 0x0F; // The counter starts at 0x0 and is reset after 0xF
        }

        return packets;
    }
}
