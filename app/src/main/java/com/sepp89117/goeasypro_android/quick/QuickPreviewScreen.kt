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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.sepp89117.goeasypro_android.R
import com.sepp89117.goeasypro_android.gopro.GoProDevice
import java.util.Locale
import kotlin.math.abs

data class PreviewInfo(
    val live: Boolean,
    val recording: Boolean,
    val bluetooth: Boolean,
    /** In percent, -1 while unknown. */
    val battery: Int,
    /** Recording time left on the card, -1 while unknown. */
    val minutesLeft: Int,
    val aspect: Float,
    val lines: GuideLines,
    val severalCameras: Boolean,
    /** The camera itself says that it is overheating. It gives no temperature. */
    val hot: Boolean = false,
    val recordingSeconds: Int = 0,
    val readout: Readout = Readout(),
    val charging: Boolean = false,
    /** The camera has no battery in it and runs on USB alone. */
    val noBattery: Boolean = false,
    /** The shutter button was pressed and the camera has not yet done it. */
    val shutterWaits: Boolean = false,
) {
    val lowBattery get() = battery in 0..20 && !charging && !noBattery
    val cardAlmostFull get() = minutesLeft in 0..9
}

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
private val Warning = Color(0xFFFF8A80)
private val Dim = Color(0xFFCFD8DC)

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
                    val unknown = stringResource(R.string.str_NC)
                    state.cameras.forEach { camera ->
                        // The model is known once the camera was connected
                        BigButton(camera.displayName, camera.modelName.takeIf { it != unknown }) { actions.choose(camera) }
                    }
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
                // One branch, so that nothing but the picture changes when it comes and goes
                is QuickState.Preview, is QuickState.NoPicture -> {
                    val camera = if (state is QuickState.Preview) state.device.displayName else (state as QuickState.NoPicture).camera
                    PreviewLayout(camera, info, actions, level) {
                        if (state is QuickState.Preview) key(state.view) { AndroidView(factory = { state.view }, modifier = Modifier.fillMaxSize()) }
                        if (!info.live) {
                            if (info.recording) Message(R.string.quick_recording_blind) {} else Progress(null, R.string.quick_step_stream)
                        }
                    }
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

/**
 * The picture with the camera's values above it and the buttons beside the shutter, each always in the same place
 * (arranged like a cinema camera app, for the thumb's memory). A tap clears everything off the picture except the
 * guide lines, the shutter and warnings.
 */
@Composable
internal fun PreviewLayout(
    camera: String,
    info: PreviewInfo,
    actions: PreviewActions,
    level: MutableFloatState = remember { mutableFloatStateOf(LEVEL_CENTER) },
    picture: @Composable () -> Unit,
) {
    var controls by rememberSaveable { mutableStateOf(true) }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth > maxHeight

        // Same shape as the video, so the guide lines sit on the picture and not on the black bars
        var pictureTop by remember { mutableFloatStateOf(0f) }
        var stripBottom by remember { mutableFloatStateOf(0f) }
        Box(Modifier.align(Alignment.Center).aspectRatio(info.aspect).onGloballyPositioned { pictureTop = it.boundsInRoot().top }) {
            picture()
            if (info.live) Guides(info.lines, level.floatValue, handles = controls, top = if (controls) stripBottom - pictureTop else 0f)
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

        Column(Modifier.align(Alignment.TopCenter).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (controls) TopStrip(info, Modifier.onGloballyPositioned { stripBottom = it.boundsInRoot().bottom }) else Essentials(info)
            if (info.hot) Box(Modifier.padding(top = 8.dp)) { HotWarning() }
        }

        val shutter = @Composable {
            Shutter(info, actions.shutter)
        }
        val before = @Composable {
            if (controls) {
                IconControl(R.drawable.quick_lines, R.string.quick_lines, actions.nextLines)
                if (info.severalCameras) IconControl(R.drawable.quick_switch, R.string.quick_switch_camera, actions.chooseAgain)
            }
        }
        val after = @Composable {
            if (controls) {
                IconControl(R.drawable.quick_restart, R.string.quick_restart, actions.retry)
                IconControl(R.drawable.quick_more, R.string.quick_more, actions.allFunctions)
            }
        }
        // Sideways the buttons go to the black bar at the right, where they don't cover the picture
        if (wide) {
            Column(
                Modifier.align(Alignment.CenterEnd).safeDrawingPadding().padding(top = STRIP, end = 4.dp).width(72.dp).fillMaxHeight(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Column(Modifier.weight(1f), Arrangement.SpaceEvenly, Alignment.CenterHorizontally) { before() }
                shutter()
                Column(Modifier.weight(1f), Arrangement.SpaceEvenly, Alignment.CenterHorizontally) { after() }
            }
        } else {
            Row(
                Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(vertical = 16.dp).fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(Modifier.weight(1f), Arrangement.SpaceEvenly, Alignment.CenterVertically) { before() }
                shutter()
                Row(Modifier.weight(1f), Arrangement.SpaceEvenly, Alignment.CenterVertically) { after() }
            }
        }

        if (controls && info.severalCameras) {
            Text(
                camera, color = Color.White, fontSize = 12.sp,
                modifier = Modifier.align(if (wide) Alignment.BottomStart else Alignment.CenterStart).safeDrawingPadding()
                    .padding(8.dp).offset(y = if (wide) 0.dp else 136.dp)
                    .background(Scrim, RoundedCornerShape(4.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
    }
}

private val STRIP = 48.dp

/** Clear of the camera hole and rounded corners, without the space that only matters at the bottom edge. */
@Composable
private fun Modifier.topInsets() = windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))

/** Every value has its place, also when the camera doesn't tell it, so the eye finds it without looking. */
@Composable
private fun TopStrip(info: PreviewInfo, modifier: Modifier) {
    val values = info.readout
    val left = @Composable { cell: Modifier ->
        val battery = when {
            info.noBattery -> stringResource(R.string.quick_no_battery)
            info.battery < 0 -> null
            info.charging -> "${info.battery}% ⚡\uFE0E" // the plain sign, not the coloured emoji
            else -> "${info.battery}%"
        }
        Value(R.string.quick_label_battery, battery, cell, if (info.lowBattery) Warning else Color.White)
        Value(R.string.quick_label_shutter, values.shutter, cell)
        Value(R.string.quick_label_iso, values.iso, cell)
        Value(R.string.quick_label_ev, values.ev, cell)
    }
    val right = @Composable { cell: Modifier ->
        Value(R.string.quick_label_lens, values.lens, cell)
        Value(R.string.quick_label_fps, values.fps, cell)
        Value(R.string.quick_label_resolution, values.resolution, cell)
        Value(R.string.quick_label_white_balance, values.whiteBalance, cell)
    }
    BoxWithConstraints(modifier.fillMaxWidth().background(Scrim).topInsets().alpha(if (info.bluetooth) 1f else 0.5f)) {
        if (maxWidth > 560.dp) {
            Row(Modifier.fillMaxWidth().height(STRIP), verticalAlignment = Alignment.CenterVertically) {
                left(Modifier.weight(1f))
                Time(info, Modifier.width(136.dp))
                right(Modifier.weight(1f))
            }
        } else {
            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
                Time(info, Modifier)
                Row(Modifier.fillMaxWidth()) { left(Modifier.weight(1f)) }
                Row(Modifier.fillMaxWidth()) { right(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun Value(label: Int, value: String?, modifier: Modifier, color: Color = Color.White) {
    val name = stringResource(label)
    Column(
        modifier.clearAndSetSemantics { contentDescription = if (value == null) name else "$name $value" },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Line(14.sp) { Text(name, color = Dim, fontSize = 10.sp, maxLines = 1) }
        Line(20.sp) {
            Text(value ?: "–", color = color, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Chinese and Latin letters have fonts of different height: a fixed line keeps the values level. */
@Composable
private fun Line(height: TextUnit, text: @Composable () -> Unit) {
    Box(Modifier.height(with(LocalDensity.current) { height.toDp() }).wrapContentHeight(unbounded = true), Alignment.Center) { text() }
}

/** Before a recording the time that fits on the card; during one its length, on red. */
@Composable
private fun Time(info: PreviewInfo, modifier: Modifier) {
    val left = when {
        info.minutesLeft < 0 -> "–"
        info.minutesLeft < 60 -> stringResource(R.string.quick_minutes, info.minutesLeft)
        else -> stringResource(R.string.quick_hours_minutes, info.minutesLeft / 60, info.minutesLeft % 60)
    }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        if (info.recording) {
            Text(
                info.recordingSeconds.let { "%02d:%02d:%02d".format(Locale.ROOT, it / 3600, it / 60 % 60, it % 60) },
                color = Color.White, fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"), // digits of one width don't jump
                modifier = Modifier.background(RecordRed, RoundedCornerShape(4.dp)).padding(horizontal = 8.dp),
            )
            if (info.cardAlmostFull) Text(stringResource(R.string.quick_label_left) + " " + left, color = Warning, fontSize = 12.sp, lineHeight = 14.sp)
        } else {
            Line(14.sp) { Text(stringResource(R.string.quick_label_left), color = Dim, fontSize = 10.sp) }
            Line(20.sp) { Text(left, color = if (info.cardAlmostFull) Warning else Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1) }
        }
    }
}

/** What stays on a cleared picture: a running recording, and whatever is about to end it. */
@Composable
private fun Essentials(info: PreviewInfo) {
    if (!info.recording && !info.lowBattery && !info.cardAlmostFull) return
    Row(
        Modifier.topInsets().padding(8.dp).background(Scrim, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (info.recording || info.cardAlmostFull) Time(info, Modifier)
        if (info.lowBattery) CameraBattery(info.battery, Warning)
    }
}

@Composable
private fun IconControl(icon: Int, label: Int, onClick: () -> Unit) {
    Column(
        Modifier.width(72.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(painterResource(icon), null, Modifier.background(Scrim, CircleShape).padding(5.dp).size(24.dp), tint = Color.White)
        Text(stringResource(label), color = Color.White, fontSize = 10.sp, lineHeight = 12.sp, maxLines = 1, softWrap = false)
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
private fun Shutter(info: PreviewInfo, onClick: () -> Unit) = Box(contentAlignment = Alignment.Center) {
    val usable = info.live || info.recording
    val label = stringResource(if (info.recording) R.string.quick_stop else R.string.quick_shutter)
    Canvas(
        Modifier.size(64.dp).alpha(if (usable && info.bluetooth && !info.shutterWaits) 1f else 0.4f).clip(CircleShape).background(Scrim)
            .clickable(enabled = usable, role = Role.Button, onClick = onClick) // dimmed for want of Bluetooth, it still says so
            .semantics { contentDescription = label }
    ) {
        drawCircle(Color.White, radius = size.minDimension / 2 - 3.dp.toPx(), style = Stroke(3.dp.toPx()))
        if (info.recording) {
            val side = size.minDimension * 0.36f
            drawRoundRect(RecordRed, Offset((size.width - side) / 2, (size.height - side) / 2), Size(side, side), CornerRadius(4.dp.toPx()))
        } else {
            drawCircle(RecordRed, radius = size.minDimension * 0.34f)
        }
    }
    if (info.shutterWaits) CircularProgressIndicator(Modifier.size(64.dp), Color.White)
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

/** The lines end below [top], so that they don't run through the values there. */
@Composable
private fun Guides(lines: GuideLines, level: Float, handles: Boolean, top: Float) {
    Canvas(Modifier.fillMaxSize().drawWithContent { clipRect(top = top.coerceIn(0f, size.height)) { this@drawWithContent.drawContent() } }) {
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
private fun BigButton(label: Int, onClick: () -> Unit) = BigButton(stringResource(label), onClick = onClick)

@Composable
private fun BigButton(label: String, detail: String? = null, onClick: () -> Unit) {
    Button(onClick = onClick, modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth().heightIn(min = 64.dp)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(label, fontSize = 20.sp)
            if (detail != null) Text(detail, fontSize = 14.sp)
        }
    }
}

@Composable
private fun SmallButton(label: Int, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(label)) }
}
