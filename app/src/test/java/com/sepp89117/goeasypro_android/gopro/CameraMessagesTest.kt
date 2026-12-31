package com.sepp89117.goeasypro_android.gopro

import open_gopro.PresetStatus.NotifyPresetStatus
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/** What the cameras really sent: shared/camera-messages.json, which the web remote is tested against too. */
@RunWith(RobolectricTestRunner::class)
class CameraMessagesTest {
    private val recorded = JSONObject(File("../shared/camera-messages.json").readText())
    private fun JSONArray.objects() = (0 until length()).map(::getJSONObject)
    private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun CameraStatus.receive(hex: String) = CameraMessage.values(bytes(hex)).forEach { apply(it) }
    private fun mode(id: Int) = CameraMessage.Value(89, byteArrayOf(id.toByte()))

    @Test fun `hardware info`() = recorded.getJSONArray("hardwareInfo").objects().forEach {
        val info = CameraMessage.HardwareInfo(bytes(it.getString("hex")))
        assertEquals(it.getInt("modelId"), info.modelId)
        assertEquals(it.getString("modelName"), info.modelName)
        assertEquals(it.getString("firmware"), info.firmware)
    }

    @Test fun `all statuses`() = recorded.getJSONArray("statuses").objects().forEach {
        val camera = it.getString("camera")
        val status = CameraStatus().apply { receive(it.getString("hex")) }
        assertEquals(camera, !it.getBoolean("batteryPresent"), status.hasNoBattery())
        assertEquals(camera, it.getBoolean("charging"), status.isCharging)
        assertEquals(camera, it.getInt("batteryPercent"), status.remainingBatteryPercent)
        assertEquals(camera, it.getBoolean("hot"), status.isHot)
        assertEquals(camera, it.getBoolean("cold"), status.isCold)
        assertEquals(camera, it.getBoolean("busy"), status.isBusy)
        assertEquals(camera, it.getBoolean("encoding"), status.isRecording)
        assertEquals(camera, it.getInt("remainingVideoS"), status.remainingVideoSeconds)
        assertEquals(camera, it.getBoolean("previewAvailable"), status.previewAvailable)
        val values = CameraMessage.values(bytes(it.getString("hex"))).associate { v -> v.id to v.number() }
        assertEquals(camera, it.getLong("remainingKb"), values[54])
        assertEquals(camera, it.getLong("presetId"), values[97])
    }

    @Test fun `a video is a recording from the first message to the last, a photo never`() = recorded.getJSONArray("recording").objects().forEach {
        val what = "${it.getString("camera")} ${it.getString("what")}"
        val video = it.getString("what") == "video"
        val status = CameraStatus().apply { apply(mode(it.getInt("mode"))) }
        val messages = it.getJSONArray("messages").let { a -> (0 until a.length()).map(a::getString) }
        messages.dropLast(1).forEachIndexed { second, message ->
            status.receive(message)
            assertEquals("$what $message", video, status.isRecording)
            assertEquals("$what $message", if (video) second else 0, status.recordingSeconds)
        }
        status.receive(messages.last())
        assertEquals(what, false, status.isRecording)
        assertEquals(what, 0, status.recordingSeconds)
    }

    @Test fun `every entry of the old mode menu has a preset`() = recorded.getJSONArray("presets").objects().forEach {
        val listed = it.getJSONArray("presets").objects().map { p -> p.getInt("mode") }
        for ((mode, subMode) in listOf(0 to 0, 0 to 1, 1 to 1, 1 to 2, 2 to 0, 2 to 1, 2 to 2))
            assertTrue("${it.getString("camera")} $mode/$subMode", GoProDevice.flatModes(mode, subMode).any(listed::contains))
    }

    @Test fun `list of presets`() = recorded.getJSONArray("presets").objects().forEach {
        val groups = NotifyPresetStatus.parseFrom(bytes(it.getString("hex")).drop(2).toByteArray()).presetGroupArrayList
        val read = groups.flatMap { g -> g.presetArrayList.map { p -> listOf(g.id.number, p.id, p.mode.number, p.titleId.number) } }
        val expected = it.getJSONArray("presets").objects().map { p -> listOf("group", "id", "mode", "title").map(p::getInt) }
        assertEquals(it.getString("camera"), expected, read)
    }

    @Test fun `answers and pushes are told apart`() {
        for (r in recorded.getJSONArray("recording").objects()) {
            val messages = r.getJSONArray("messages")
            for (i in 0 until messages.length()) assertTrue(messages.getString(i), CameraMessage.isPush(bytes(messages.getString(i))))
        }
        for (kind in listOf("hardwareInfo", "statuses", "presets")) recorded.getJSONArray(kind).objects().forEach {
            assertEquals(kind, false, CameraMessage.isPush(bytes(it.getString("hex"))))
        }
    }

    @Test fun `a cut off message gives what is complete`() {
        assertEquals(listOf(10), CameraMessage.values(bytes("93000a01010d04")).map { it.id })
        assertEquals(emptyList<Int>(), CameraMessage.values(bytes("1300")).map { it.id })
    }
}
