package com.sepp89117.goeasypro_android.screenshot

import android.bluetooth.BluetoothManager
import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import com.github.takahirom.roborazzi.captureRoboImage
import com.sepp89117.goeasypro_android.R
import com.sepp89117.goeasypro_android.gopro.GoProDevice
import com.sepp89117.goeasypro_android.quick.GuideLines
import com.sepp89117.goeasypro_android.quick.PreviewActions
import com.sepp89117.goeasypro_android.quick.PreviewInfo
import com.sepp89117.goeasypro_android.quick.PreviewLayout
import com.sepp89117.goeasypro_android.quick.QuickPreviewScreen
import com.sepp89117.goeasypro_android.quick.QuickState
import com.sepp89117.goeasypro_android.quick.Readout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val PORTRAIT = "w412dp-h892dp-port-xhdpi"
private const val LANDSCAPE = "w892dp-h412dp-land-xhdpi"

/**
 * Renders the real screens without a phone and saves them as PNG (recorded with -Proborazzi.test.record=true).
 * There is no camera here, so the picture inside the preview is a drawing.
 */
abstract class ScreenshotTest(private val lang: String) {
    @get:Rule val compose = createComposeRule()

    private val info = PreviewInfo(
        live = true, recording = false, bluetooth = true, battery = 82, secondsLeft = 8077, aspect = 16f / 9f,
        lines = GuideLines.GRID_AND_CENTER, severalCameras = true,
        readout = if (lang == "zh") Readout("1/60", "100–1600", "−0.5", "線性+水平", "60", "5.3K 8:7", "5500K")
        else Readout("1/60", "100–1600", "−0.5", "Linear+HL", "60", "5.3K 8:7", "5500K"),
    )
    private val actions = PreviewActions({}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {})

    private fun camera(name: String, address: String): GoProDevice {
        val app = RuntimeEnvironment.getApplication()
        val bluetooth = app.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val device = bluetooth.adapter.getRemoteDevice(address)
        shadowOf(device).setName(name)
        return GoProDevice(app, device)
    }

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { Box(Modifier.fillMaxSize().background(Color.Black)) { content() } }
        compose.waitForIdle()
    }

    private fun save(name: String) = compose.onRoot().captureRoboImage("build/outputs/roborazzi/${lang}_$name.png")

    @Test @Config(qualifiers = "+$LANDSCAPE")
    fun preview() {
        show { PreviewLayout("HERO12 Black", info, actions) { Scene() } }
        save("preview")
    }

    @Test @Config(qualifiers = "+$LANDSCAPE")
    fun inTheMiddle() {
        show { PreviewLayout("HERO12 Black", info, actions) { Scene() } }
        val screen = compose.onRoot().getBoundsInRoot()
        val shutter = compose.onNodeWithContentDescription(RuntimeEnvironment.getApplication().getString(R.string.quick_shutter)).getBoundsInRoot()
        val time = compose.onNodeWithText("02:14:37:00").getBoundsInRoot()
        assertEquals("shutter", (screen.top + screen.bottom).value / 2, (shutter.top + shutter.bottom).value / 2, 1f)
        assertEquals("time", (screen.left + screen.right).value / 2, (time.left + time.right).value / 2, 1f)
    }

    @Test @Config(qualifiers = "+$LANDSCAPE")
    fun cleared() {
        show { PreviewLayout("HERO12 Black", info, actions) { Scene() } }
        compose.onRoot().performTouchInput { click(center) }
        compose.waitForIdle()
        save("cleared")
    }

    @Test @Config(qualifiers = "+$LANDSCAPE")
    fun levelLine() {
        val level = mutableFloatStateOf(0.5f)
        show { PreviewLayout("HERO12 Black", info, actions, level) { Scene() } }
        fun drag(from: Float, by: Float) = compose.onRoot().performTouchInput {
            down(Offset(width * .3f, height * from))
            repeat(10) { moveBy(Offset(0f, height * by / 10)) }
            up()
        }
        drag(from = .8f, by = -.2f)
        assertEquals("away from the line", 0.5f, level.floatValue, 0f)
        drag(from = .5f, by = -.2f)
        assertTrue("moved to ${level.floatValue}", level.floatValue in .28f.. .36f)
        drag(from = level.floatValue, by = 0.5f - level.floatValue + .04f)
        assertEquals("catches in the center", 0.5f, level.floatValue, .03f)
    }

    @Test @Config(qualifiers = "+$PORTRAIT")
    fun previewPortrait() {
        show { PreviewLayout("HERO12 Black", info.copy(recording = true, recordingSeconds = 252), actions) { Scene() } }
        save("recording_portrait")
    }

    @Test @Config(qualifiers = "+$LANDSCAPE")
    fun hot() {
        show { PreviewLayout("HERO12 Black", info.copy(recording = true, recordingSeconds = 252, secondsLeft = 437, battery = 14, hot = true), actions) { Scene() } }
        save("hot")
    }

    @Test @Config(qualifiers = "+$PORTRAIT")
    fun nothingMovesWithoutPicture() {
        val app = RuntimeEnvironment.getApplication()
        fun node(label: Int) = compose.onNodeWithContentDescription(app.getString(label))
        val now = mutableStateOf(info.copy(live = false, recording = true))
        show { QuickPreviewScreen(QuickState.NoPicture("HERO10 Black"), now.value, actions) }
        val stop = node(R.string.quick_stop).assertIsEnabled().getBoundsInRoot()
        now.value = info.copy(live = false)
        compose.waitForIdle()
        assertEquals("same place", stop, node(R.string.quick_shutter).assertIsNotEnabled().getBoundsInRoot())
        compose.onNodeWithText(app.getString(R.string.quick_switch_camera)).assertIsEnabled()
    }

    @Test @Config(qualifiers = "+$PORTRAIT")
    fun choose() {
        val cameras = listOf(
            camera("GoPro 5303", "00:11:22:33:44:01").apply { modelName = "HERO12 Black" },
            camera("GoPro 4582", "00:11:22:33:44:02").apply { modelName = "HERO10 Black" },
            camera("GoPro 0001", "00:11:22:33:44:03"), // never connected yet
        )
        show { QuickPreviewScreen(QuickState.Choose(cameras), info, actions) }
        save("choose")
    }

    @Test @Config(qualifiers = "+$PORTRAIT")
    fun failed() {
        show { QuickPreviewScreen(QuickState.Failed(R.string.quick_error_bluetooth), info, actions) }
        save("failed")
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "en-rUS-$PORTRAIT")
class EnglishScreenshotTest : ScreenshotTest("en")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "zh-rTW-$PORTRAIT")
class ChineseScreenshotTest : ScreenshotTest("zh")

/** Stand-in for the camera picture: evening by the sea, horizon exactly on the center line. */
@Composable
private fun Scene() {
    Canvas(Modifier.fillMaxSize()) {
        val horizon = size.height / 2
        drawRect(Brush.verticalGradient(listOf(Color(0xFF24476B), Color(0xFF7E8FA8), Color(0xFFF3B27A)), endY = horizon), size = Size(size.width, horizon))
        drawCircle(Color(0xFFFFE3B0), radius = size.height * .055f, center = Offset(size.width * .667f, horizon - size.height * .12f))
        hills(horizon, Color(0xFF5E6E86), listOf(.02f, .13f, .07f, .19f, .10f, .05f, .02f, .0f, .0f))
        hills(horizon, Color(0xFF38475C), listOf(.10f, .06f, .09f, .03f, .0f, .0f, .0f, .0f, .0f))
        drawRect(Brush.verticalGradient(listOf(Color(0xFFD59A72), Color(0xFF3F5F7C), Color(0xFF16304A)), startY = horizon, endY = size.height), Offset(0f, horizon), Size(size.width, horizon))
        for (i in 1..9) {
            val y = horizon + size.height * .045f * i
            val half = size.width * (.018f + .008f * i)
            drawLine(Color(0x66FFE3B0), Offset(size.width * .667f - half, y), Offset(size.width * .667f + half, y), strokeWidth = size.height * .008f)
        }
        val pier = Path().apply {
            moveTo(0f, size.height); lineTo(size.width * .40f, size.height)
            lineTo(size.width * .315f, horizon + size.height * .10f); lineTo(size.width * .285f, horizon + size.height * .10f)
            close()
        }
        drawPath(pier, Color(0xFF2B2420))
    }
}

private fun DrawScope.hills(base: Float, color: Color, heights: List<Float>) {
    val step = size.width / (heights.size - 1)
    val path = Path().apply {
        moveTo(0f, base)
        lineTo(0f, base - heights[0] * size.height)
        for (i in 1 until heights.size) {
            val x = step * i
            cubicTo(x - step / 2, base - heights[i - 1] * size.height, x - step / 2, base - heights[i] * size.height, x, base - heights[i] * size.height)
        }
        lineTo(size.width, base)
        close()
    }
    drawPath(path, color)
}
