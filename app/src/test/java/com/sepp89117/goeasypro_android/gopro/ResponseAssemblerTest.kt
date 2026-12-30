package com.sepp89117.goeasypro_android.gopro

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ResponseAssemblerTest {
    private val assembler = ResponseAssembler()
    private val message = ByteArray(300) { it.toByte() }

    /** The packets of a message with a 13-bit length, 20 bytes each. */
    private fun packets(data: ByteArray): List<ByteArray> {
        val start = byteArrayOf((0x20 or (data.size shr 8)).toByte(), data.size.toByte()) + data.copyOf(18)
        return listOf(start) + data.drop(18).chunked(19).mapIndexed { i, part ->
            byteArrayOf((0x80 or (i and 0x0f)).toByte()) + part
        }
    }

    @Test fun `a short message is complete at once`() =
        assertArrayEquals(byteArrayOf(0x5b, 0), assembler.add("settings", byteArrayOf(2, 0x5b, 0)))

    @Test fun `a push between the packets of an answer does not disturb it`() {
        val push = byteArrayOf(0x93.toByte(), 0, 70, 1, 50)
        val parts = packets(message) // more than 16 continuation packets, so their number starts over
        for (part in parts.dropLast(1)) {
            assertNull(assembler.add("query", part))
            assertArrayEquals(push, assembler.add("command", byteArrayOf(5) + push))
        }
        assertArrayEquals(message, assembler.add("query", parts.last()))
    }

    @Test fun `two long messages at the same time`() {
        val other = message.reversedArray()
        val results = packets(message).zip(packets(other)).map { (a, b) -> assembler.add("a", a) to assembler.add("b", b) }
        assertArrayEquals(message, results.last().first)
        assertArrayEquals(other, results.last().second)
    }

    @Test fun `a lost packet drops only that message`() {
        val parts = packets(message)
        for (part in parts.filterIndexed { i, _ -> i != 3 }) assertNull(assembler.add("query", part))
        assertArrayEquals(message, parts.map { assembler.add("query", it) }.last())
    }

    @Test fun `nothing survives a reset, and broken packets are ignored`() {
        val parts = packets(message)
        assembler.add("query", parts[0])
        assembler.reset()
        assertNull(assembler.add("query", parts[1]))
        assertNull(assembler.add("query", byteArrayOf()))
        assertNull(assembler.add("query", byteArrayOf(0x20)))
        assertNull(assembler.add("query", byteArrayOf(0)))
    }
}
