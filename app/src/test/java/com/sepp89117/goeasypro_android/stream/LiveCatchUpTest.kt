package com.sepp89117.goeasypro_android.stream

import org.junit.Assert.assertEquals
import org.junit.Test

class LiveCatchUpTest {
    @Test fun `speeds up when frames pile up`() = assertEquals(LiveCatchUp.FAST, LiveCatchUp.speedFor(1500, 1f), 0f)
    @Test fun `normal speed when caught up`() = assertEquals(1f, LiveCatchUp.speedFor(150, LiveCatchUp.FAST), 0f)
    @Test fun `keeps the current speed in between`() {
        assertEquals(LiveCatchUp.FAST, LiveCatchUp.speedFor(350, LiveCatchUp.FAST), 0f)
        assertEquals(1f, LiveCatchUp.speedFor(350, 1f), 0f)
    }
}
