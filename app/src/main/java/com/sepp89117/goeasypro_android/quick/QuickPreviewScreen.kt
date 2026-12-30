package com.sepp89117.goeasypro_android.quick

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.sepp89117.goeasypro_android.R
import com.sepp89117.goeasypro_android.gopro.GoProDevice
import kotlinx.coroutines.delay
import kotlin.math.abs

data class PreviewInfo(
    val live: Boolean,
    val recording: Boolean,
    val bluetooth: Boolean,
    val battery: Int,
    /** Recording time left on the card, -1 while unknown. */
    val minutesLeft: Int,
    val aspect: Float,
    val lines: GuideLines,
    val severalCameras: Boolean,
    /** The camera itself says that it is overheating. It gives no temperature. */
    val hot: Boolean = false,
)

class PreviewActions(
    val choose: (GoProDevice) -> Unit,
    val chooseAgain: () -> Unit,
    val retry: () -> Unit,
    val shutter: () -> Unit,
    val nextLines: () -> Unit,
    val pair: () -> Unit,
    val allFunctions: () -> Unit,
    val grantPermission: () -> Unit,
    val appSettings: () -> Unit,
    val enableBluetooth: () -> Unit,
    val enableWifi: () -> Unit,
)

private val Accent = Color(0xFF4FC3F7)
private val RecordRed = Color(0xFFD32F2F)
private val Scrim = Color(0x99000000)

@Composable
fun QuickPreviewScreen(state: QuickState, info: PreviewInfo, actions: PreviewActions) {
    val level = rememberSaveable { mutableFloatStateOf(LEVEL_CENTER) } // here, so it survives a reconnect
    MaterialTheme(colorScheme = darkColorScheme(primary = Accent, onPrimary = Color.Black)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            when (state) {
                QuickState.Starting -> Progress(null, null)
                QuickState.NeedPermission -> Message(R.string.quick_need_permission) {
                    BigButton(R.string.quick_allow, actions.grantPermission)
                    SmallButton(R.string.quick_app_settings, actions.appSettings)
                }
                QuickState.NeedBluetooth -> Message(R.string.quick_need_bluetooth) {
                    BigButton(R.string.quick_turn_on, actions.enableBluetooth)
                }
                QuickState.NeedWifi -> Message(R.string.quick_need_wifi) {
                    BigButton(R.string.quick_turn_on, actions.enableWifi)
                }
                QuickState.NoCamera -> Message(R.string.quick_no_camera) {
                    BigButton(R.string.quick_pair, actions.pair)
                    SmallButton(R.string.quick_all_functions, actions.allFunctions)
                }
                is QuickState.Searching -> {
                    Progress(null, if (state.nothingYet) R.string.quick_searching_nothing else R.string.quick_searching)
                    if (state.nothingYet) {
                        Box(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp)) {
                            SmallButton(R.string.quick_switch_camera, actions.chooseAgain)
                        }
                    }
                }
                is QuickState.Choose -> Message(R.string.quick_choose) {
                    state.cameras.forEach { camera -> BigButton(camera.displayName) { actions.choose(camera) } }
                    SmallButton(R.string.quick_pair, actions.pair)
                    SmallButton(R.string.quick_all_functions, actions.allFunctions)
                }
                is QuickState.Working -> {
                    Progress(state.camera, state.step)
                    if (info.severalCameras) {
                        Box(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp)) {
                            SmallButton(R.string.quick_switch_camera, actions.chooseAgain)
                        }
                    }
                }
                is QuickState.Preview -> PreviewLayout(state.device.displayName, info, actions, level) {
                    key(state.view) { AndroidView(factory = { state.view }, modifier = Modifier.fillMaxSize()) }
                }
                is QuickState.RecordingBlind -> {
                    Message(R.string.quick_recording_blind, state.camera) { if (info.hot) HotWarning() }
                    Shutter(true, info.bluetooth, actions.shutter, Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp))
                }
                is QuickState.Failed -> Message(state.message, state.detail) {
                    BigButton(R.string.quick_retry, actions.retry)
                    if (info.severalCameras) SmallButton(R.string.quick_switch_camera, actions.chooseAgain)
                    SmallButton(R.string.quick_pair, actions.pair)
                    SmallButton(R.string.quick_all_functions, actions.allFunctions)
                }
            }
        }
    }
}

/** Only the picture, the guide lines and the shutter. Everything else appears after a tap and leaves by itself. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PreviewLayout(
    camera: String,
    info: PreviewInfo,
    actions: PreviewActions,
    level: MutableFloatState = remember { mutableFloatStateOf(LEVEL_CENTER) },
    picture: @Composable () -> Unit,
) {
    var controls by remember { mutableStateOf(false) }
    var lastTap by remember { mutableIntStateOf(0) }
    LaunchedEffect(controls, lastTap) {
        if (controls) {
            delay(5_000)
            controls = false
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Sideways, the shutter goes to the black bar at the right, where it doesn't cover the picture
        val wide = maxWidth > maxHeight

        // Same shape as the video, so the guide lines sit on the picture and not on the black bars
        Box(Modifier.align(Alignment.Center).aspectRatio(info.aspect)) {
            picture()
            if (info.live) Guides(info.lines, level.floatValue, handles = controls)
        }

        val label = stringResource(R.string.quick_show_controls)
        Box(
            Modifier.fillMaxSize().clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClickLabel = label,
            ) { controls = !controls }
                .pointerInput(info.aspect, info.live && info.lines.center) {
                    if (info.live && info.lines.center) dragLevel(info.aspect, level)
                }
        )

        val lowBattery = info.battery in 1..20
        val showBattery = info.battery > 0 && (controls || lowBattery)
        val cardAlmostFull = info.minutesLeft in 0..9
        val showTime = info.minutesLeft >= 0 && (controls || cardAlmostFull)
        val status = listOfNotNull("● REC".takeIf { info.recording }, camera.takeIf { controls })
        if (status.isNotEmpty() || showBattery || showTime || info.hot) {
            val color = if (info.recording || lowBattery || cardAlmostFull) Color(0xFFFF8A80) else Color.White
            Row(
                Modifier.align(Alignment.TopCenter).safeDrawingPadding().padding(8.dp)
                    .background(Scrim, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (info.hot) HotWarning()
                status.forEach { Text(it, color = color) }
                if (showBattery) CameraBattery(info.battery, color)
                if (showTime) {
                    val hours = info.minutesLeft / 60
                    val minutes = info.minutesLeft % 60
                    Text(
                        if (hours > 0) stringResource(R.string.quick_time_left_hours, hours, minutes)
                        else stringResource(R.string.quick_time_left_minutes, minutes),
                        color = color,
                    )
                }
            }
        }

        if (controls) {
            FlowRow(
                Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(start = 12.dp, end = 12.dp, bottom = if (wide) 12.dp else 96.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            ) {
                Control(R.string.quick_lines) { lastTap++; actions.nextLines() }
                if (info.severalCameras) Control(R.string.quick_switch_camera, actions.chooseAgain)
                Control(R.string.quick_restart, actions.retry)
                Control(R.string.quick_more, actions.allFunctions)
            }
        }

        if (info.live) {
            val place = if (wide) Modifier.align(Alignment.CenterEnd).safeDrawingPadding().padding(end = 8.dp)
            else Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp)
            Shutter(info.recording, info.bluetooth, actions.shutter, place)
        }
    }
}

/** Always visible while it lasts: the camera may stop recording at any moment. */
@Composable
private fun HotWarning() {
    Text(
        stringResource(R.string.quick_hot),
        color = Color.White,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.background(RecordRed, RoundedCornerShape(4.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

/** The camera's battery, not the phone's. */
@Composable
private fun CameraBattery(percent: Int, color: Color) {
    val label = stringResource(R.string.quick_camera_battery, percent)
    Row(
        Modifier.clearAndSetSemantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Canvas(Modifier.size(width = 24.dp, height = 12.dp)) {
            val line = 1.5.dp.toPx()
            val body = Size(size.width - 3.dp.toPx(), size.height)
            drawRoundRect(color, Offset(line / 2, line / 2), Size(body.width - line, body.height - line), CornerRadius(2.dp.toPx()), style = Stroke(line))
            drawRect(color, Offset(body.width, size.height * 0.3f), Size(2.dp.toPx(), size.height * 0.4f))
            val gap = line * 2
            drawRect(color, Offset(gap, gap), Size((body.width - 2 * gap) * percent.coerceIn(0, 100) / 100f, body.height - 2 * gap))
        }
        Text("$percent%", color = color)
    }
}

/** Ring with a dot, or with a square while recording, as on phone cameras. */
@Composable
private fun Shutter(recording: Boolean, enabled: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val label = stringResource(if (recording) R.string.quick_stop else R.string.quick_shutter)
    Canvas(
        modifier.size(64.dp).alpha(if (enabled) 1f else 0.4f).clip(CircleShape).background(Scrim)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
    ) {
        drawCircle(Color.White, radius = size.minDimension / 2 - 3.dp.toPx(), style = Stroke(3.dp.toPx()))
        if (recording) {
            val side = size.minDimension * 0.36f
            drawRoundRect(RecordRed, Offset((size.width - side) / 2, (size.height - side) / 2), Size(side, side), CornerRadius(4.dp.toPx()))
        } else {
            drawCircle(RecordRed, radius = size.minDimension * 0.34f)
        }
    }
}

internal const val LEVEL_CENTER = 0.5f

/** Moves the horizontal line with a finger that starts near it. It stays level and catches in the center. */
private suspend fun PointerInputScope.dragLevel(aspect: Float, level: MutableFloatState) {
    var position: Float? = null
    detectVerticalDragGestures(
        onDragStart = { start ->
            val height = minOf(size.height.toFloat(), size.width / aspect)
            val y = (size.height - height) / 2 + height * level.floatValue
            position = level.floatValue.takeIf { abs(start.y - y) < 40.dp.toPx() }
        },
    ) { change, amount ->
        val moved = (position ?: return@detectVerticalDragGestures) + amount / minOf(size.height.toFloat(), size.width / aspect)
        change.consume()
        position = moved
        level.floatValue = if (abs(moved - LEVEL_CENTER) < 0.015f) LEVEL_CENTER else moved.coerceIn(0.02f, 0.98f)
    }
}

/** Lines on the picture. They don't measure tilt: a level horizon has to be compared with them by eye. */
enum class GuideLines(val grid: Boolean, val center: Boolean) {
    GRID_AND_CENTER(true, true), GRID(true, false), NONE(false, false);

    fun next() = entries[(ordinal + 1) % entries.size]
}

@Composable
private fun Guides(lines: GuideLines, level: Float, handles: Boolean) {
    Canvas(Modifier.fillMaxSize()) {
        if (lines.grid) {
            for (i in 1..2) {
                guide(Offset(size.width * i / 3, 0f), Offset(size.width * i / 3, size.height), Color.White)
                guide(Offset(0f, size.height * i / 3), Offset(size.width, size.height * i / 3), Color.White)
            }
        }
        if (lines.center) {
            val y = size.height * level
            guide(Offset(0f, y), Offset(size.width, y), Color.Yellow)
            if (handles) {
                // Shows that this line can be moved
                val grip = 14.dp.toPx()
                for (x in listOf(grip, size.width - grip)) {
                    drawCircle(Color.Black.copy(alpha = 0.4f), grip / 2 + 1.dp.toPx(), Offset(x, y))
                    drawCircle(Color.Yellow, grip / 2, Offset(x, y))
                }
            }
            guide(Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), Color.Yellow)
        }
    }
}

/** A dark edge keeps the line visible in front of bright sky. */
private fun DrawScope.guide(from: Offset, to: Offset, color: Color) {
    drawLine(Color.Black.copy(alpha = 0.4f), from, to, strokeWidth = 3.dp.toPx())
    drawLine(color.copy(alpha = 0.8f), from, to, strokeWidth = 1.dp.toPx())
}

@Composable
private fun Control(label: Int, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        colors = ButtonDefaults.buttonColors(containerColor = Scrim, contentColor = Color.White),
        modifier = Modifier.heightIn(min = 48.dp),
    ) { Text(stringResource(label)) }
}

@Composable
private fun Progress(camera: String?, step: Int?) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CircularProgressIndicator()
        if (camera != null) Text(camera, color = Color.White, fontSize = 20.sp)
        if (step != null) Text(stringResource(step), color = Color.White, textAlign = TextAlign.Center)
    }
}

@Composable
private fun Message(text: Int, detail: String? = null, buttons: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(stringResource(text), color = Color.White, fontSize = 20.sp, textAlign = TextAlign.Center)
        if (!detail.isNullOrBlank()) Text(detail, color = Color.LightGray, textAlign = TextAlign.Center)
        buttons()
    }
}

@Composable
private fun BigButton(label: Int, onClick: () -> Unit) = BigButton(stringResource(label), onClick)

@Composable
private fun BigButton(label: String, onClick: () -> Unit) {
    Button(onClick = onClick, modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth().heightIn(min = 64.dp)) {
        Text(label, fontSize = 20.sp)
    }
}

@Composable
private fun SmallButton(label: Int, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(label)) }
}
