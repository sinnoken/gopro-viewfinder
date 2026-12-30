package com.sepp89117.goeasypro_android.quick

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.sepp89117.goeasypro_android.R
import com.sepp89117.goeasypro_android.gopro.GoProDevice

data class PreviewInfo(
    val live: Boolean,
    val recording: Boolean,
    val battery: Int,
    val aspect: Float,
    val grid: Boolean,
    val centerLines: Boolean,
    val severalCameras: Boolean,
)

class PreviewActions(
    val choose: (GoProDevice) -> Unit,
    val chooseAgain: () -> Unit,
    val retry: () -> Unit,
    val shutter: () -> Unit,
    val toggleGrid: () -> Unit,
    val toggleCenterLines: () -> Unit,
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
                is QuickState.Preview -> Preview(state, info, actions)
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Preview(state: QuickState.Preview, info: PreviewInfo, actions: PreviewActions) {
    Box(Modifier.fillMaxSize()) {
        // Same shape as the video, so the guide lines sit on the picture and not on the black bars
        Box(Modifier.align(Alignment.Center).aspectRatio(info.aspect)) {
            key(state.view) { AndroidView(factory = { state.view }, modifier = Modifier.fillMaxSize()) }
            if (info.live) Guides(info.grid, info.centerLines)
        }

        val battery = if (info.battery > 0) "  ${info.battery}%" else ""
        val rec = if (info.recording) "  ● REC" else ""
        Text(
            text = state.device.displayName + battery + rec,
            color = if (info.recording) Color(0xFFFF8A80) else Color.White,
            modifier = Modifier.align(Alignment.TopCenter).safeDrawingPadding().padding(8.dp)
                .background(Scrim, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 6.dp),
        )

        Column(
            Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Button(
                onClick = actions.shutter,
                enabled = info.live,
                colors = ButtonDefaults.buttonColors(containerColor = RecordRed, contentColor = Color.White),
                modifier = Modifier.heightIn(min = 56.dp).widthIn(min = 140.dp),
            ) {
                Text(stringResource(if (info.recording) R.string.quick_stop else R.string.quick_shutter), fontSize = 18.sp)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                Toggle(R.string.quick_grid, info.grid, actions.toggleGrid)
                Toggle(R.string.quick_center_lines, info.centerLines, actions.toggleCenterLines)
                Toggle(R.string.quick_restart, false, actions.retry)
                if (info.severalCameras) Toggle(R.string.quick_switch_camera, false, actions.chooseAgain)
                Toggle(R.string.quick_more, false, actions.allFunctions)
            }
        }
    }
}

/** Fixed lines on the picture. They don't measure tilt: a level horizon has to be compared with them by eye. */
@Composable
private fun Guides(grid: Boolean, center: Boolean) {
    Canvas(Modifier.fillMaxSize()) {
        if (grid) {
            for (i in 1..2) {
                guide(Offset(size.width * i / 3, 0f), Offset(size.width * i / 3, size.height), Color.White)
                guide(Offset(0f, size.height * i / 3), Offset(size.width, size.height * i / 3), Color.White)
            }
        }
        if (center) {
            guide(Offset(0f, size.height / 2), Offset(size.width, size.height / 2), Color.Yellow)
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
private fun Toggle(label: Int, on: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        colors = ButtonDefaults.buttonColors(
            containerColor = if (on) Accent else Scrim,
            contentColor = if (on) Color.Black else Color.White,
        ),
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
