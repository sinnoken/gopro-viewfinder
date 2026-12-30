package com.sepp89117.goeasypro_android.quick

import org.junit.Assert.assertEquals
import org.junit.Test

class ReadoutTest {
    private val words = Readout.Words("auto", "native", "wide", "narrow", "linear", "level", "lock")
    private fun of(vararg options: Pair<Int, String>) = Readout.of(mapOf(*options), words)

    @Test fun `reads every place`() = assertEquals(
        Readout("1/60", "100–1600", "−0.5", "level", "30", "5.3K 8:7", "5500K"),
        of(145 to "1/60", 102 to "100", 13 to "1600", 118 to "-0.5", 121 to "Linear + Horizon Leveling", 3 to "30", 2 to "5.3K 8:7", 115 to "5500K"),
    )
    @Test fun `leaves out what the camera does not tell`() = assertEquals(Readout(), of())
    @Test fun `the newer ids win`() = assertEquals(Readout(lens = "HyperView", fps = "120"), of(121 to "Wide", 229 to "HyperView", 3 to "60", 234 to "120"))
    @Test fun `iso limits`() {
        assertEquals("400", of(102 to "400", 13 to "400").iso)
        assertEquals("1600", of(13 to "1600").iso)
        assertEquals("auto", of(102 to "100", 13 to "Auto").iso)
    }
    @Test fun `ev with its sign`() = assertEquals(listOf("+2", "+0.5", "0", "−1.5"), listOf("2.0", "0.5", "0.0", "-1.5").map { of(118 to it).ev })
    @Test fun `resolution without what stands elsewhere`() =
        assertEquals(listOf("4K", "5.3K", "4K 9:16"), listOf("4K SuperView", "5.3K 16:9", "4K 9:16").map { of(2 to it).resolution })
}
