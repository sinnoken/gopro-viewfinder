package com.sepp89117.goeasypro_android.gopro

import com.sepp89117.goeasypro_android.quick.GuideLines
import com.sepp89117.goeasypro_android.quick.PreviewInfo
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/** The examples in shared/rules.json, which the web remote is tested against too. */
@RunWith(RobolectricTestRunner::class)
class SharedRulesTest {
    private val rules = JSONObject(File("../shared/rules.json").readText())
    private fun cases(rule: String) = rules.getJSONObject(rule).getJSONArray("cases").let { a -> (0 until a.length()).map(a::getJSONObject) }
    private val info = PreviewInfo(live = true, recording = false, bluetooth = true, battery = 82, minutesLeft = 134, aspect = 1f, lines = GuideLines.NONE, severalCameras = false)

    @Test fun `a recording that began after the stop was pressed`() = cases("recordingIsNewer").forEach {
        assertEquals("$it", it.getBoolean("newer"), StopCheck.recordingIsNewer(1_000_000L - it.getLong("stopPressedSecondsAgo") * 1000, 1_000_000L, it.getInt("seconds")))
    }

    @Test fun `low battery`() = cases("lowBattery").forEach {
        assertEquals("$it", it.getBoolean("low"), info.copy(battery = it.getInt("percent"), charging = it.getBoolean("charging"), noBattery = !it.getBoolean("present")).lowBattery)
    }

    @Test fun `short of time`() = cases("shortOfTime").forEach {
        assertEquals("$it", it.getBoolean("short"), info.copy(minutesLeft = it.getInt("secondsLeft") / 60).cardAlmostFull)
    }
}
