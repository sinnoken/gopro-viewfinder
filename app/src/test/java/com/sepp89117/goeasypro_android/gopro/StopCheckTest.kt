package com.sepp89117.goeasypro_android.gopro

import org.junit.Assert.assertEquals
import org.junit.Test

class StopCheckTest {
    @Test fun `done once the camera has stopped`() = assertEquals(StopCheck.Next.DONE, StopCheck.after(1, true, false))
    @Test fun `tries again while it records`() = assertEquals(StopCheck.Next.AGAIN, StopCheck.after(StopCheck.TRIES - 1, true, true))
    @Test fun `tells after the last try`() = assertEquals(StopCheck.Next.TELL, StopCheck.after(StopCheck.TRIES, true, true))
    @Test fun `tells when Bluetooth is gone`() = assertEquals(StopCheck.Next.TELL, StopCheck.after(1, false, true))
}
