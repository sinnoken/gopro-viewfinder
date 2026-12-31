package com.sepp89117.goeasypro_android.gopro

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class GoProProtocolTest {
    @Test
    fun `no packet is longer than 20 bytes and nothing gets lost`() {
        for (length in 1..100) {
            val message = ByteArray(length) { it.toByte() }
            val packets = GoProProtocol.packetizeMessage(message)
            assertEquals("length $length", true, packets.all { it.size <= 20 })
            val joined = packets.flatMapIndexed { i, p -> p.drop(if (i == 0 && packets.size > 1) 2 else 1) }
            assertArrayEquals(message, joined.toByteArray())
        }
    }

    @Test
    fun `setting values are unsigned and may have eight bytes`() {
        assertEquals(137, GoProProtocol.settingValue(byteArrayOf(0, 137.toByte()), 1, 1))
        assertEquals(3601, GoProProtocol.settingValue(byteArrayOf(0, 0, 0, 0, 0, 0, 0x0e, 0x11), 0, 8))
        assertArrayEquals(byteArrayOf(3, 2, 1, 9), GoProProtocol.setSettingMessage(2, 9, 1))
        assertArrayEquals(byteArrayOf(10, 32, 8, 0, 0, 0, 0, 0, 0, 0x0e, 0x11), GoProProtocol.setSettingMessage(32, 3601, 8))
    }
}
