package com.sepp89117.goeasypro_android.quick

import com.sepp89117.goeasypro_android.quick.CameraChoice.Decision
import com.sepp89117.goeasypro_android.quick.CameraChoice.Seen
import org.junit.Assert.assertEquals
import org.junit.Test

class CameraChoiceTest {
    private fun on(name: String) = Seen(name, name, true)
    private fun asleep(name: String) = Seen(name, name, false)
    private fun unknown(name: String) = Seen(name, name, null)

    @Test fun `nobody answers`() = assertEquals(Decision.Nobody, CameraChoice.decide(emptyList<Seen<String>>(), "9"))
    @Test fun `the only one that is on wins over sleeping ones`() =
        assertEquals(Decision.Open("12"), CameraChoice.decide(listOf(asleep("9"), on("12"), asleep("10")), "9"))
    @Test fun `several on means asking, last used first`() =
        assertEquals(Decision.Ask(listOf("12", "9")), CameraChoice.decide(listOf(on("9"), on("12"), asleep("10")), "12"))
    @Test fun `all asleep wakes the last used`() =
        assertEquals(Decision.Open("10"), CameraChoice.decide(listOf(asleep("9"), asleep("10")), "10"))
    @Test fun `all asleep and none used before means asking`() =
        assertEquals(Decision.Ask(listOf("9", "10")), CameraChoice.decide(listOf(asleep("9"), asleep("10")), null))
    @Test fun `an unknown status counts as on`() =
        assertEquals(Decision.Open("10"), CameraChoice.decide(listOf(asleep("9"), unknown("10")), "9"))

    @Test fun `reads the awake bit`() {
        assertEquals(true, CameraChoice.awakeFrom(byteArrayOf(2, 0b11)))
        assertEquals(false, CameraChoice.awakeFrom(byteArrayOf(2, 0b10)))
    }
    @Test fun `other layouts are unknown`() {
        assertEquals(null, CameraChoice.awakeFrom(byteArrayOf(3, 1)))
        assertEquals(null, CameraChoice.awakeFrom(byteArrayOf(2)))
        assertEquals(null, CameraChoice.awakeFrom(null))
    }
}
