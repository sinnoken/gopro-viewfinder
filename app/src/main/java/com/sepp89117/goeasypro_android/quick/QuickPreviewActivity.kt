package com.sepp89117.goeasypro_android.quick

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.google.android.exoplayer2.ui.StyledPlayerView
import com.sepp89117.goeasypro_android.MainActivity
import com.sepp89117.goeasypro_android.MyApplication
import com.sepp89117.goeasypro_android.PairActivity
import com.sepp89117.goeasypro_android.R
import com.sepp89117.goeasypro_android.gopro.GoProDevice
import com.sepp89117.goeasypro_android.stream.GoProStreamManager
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Start screen: goes from the launcher icon to the live picture without a tap.
 *
 * Bluetooth -> camera WiFi -> preview stream. Leaving this screen stops the stream and gives the phone its
 * normal WiFi back; once the whole app is hidden, the cameras are released too, so they can fall asleep.
 */
@SuppressLint("MissingPermission") // checked in runSession() before anything needs it
class QuickPreviewActivity : AppCompatActivity() {
    private val app get() = application as MyApplication
    private val prefs by lazy { getSharedPreferences("quick_preview", MODE_PRIVATE) }

    private var state by mutableStateOf<QuickState>(QuickState.Starting)
    private var selected by mutableStateOf<String?>(null)
    private var askAgain = false
    private var current: GoProDevice? = null
    private var session: Job? = null
    private var stopping: Job? = null
    private var resting: Job? = null
    private var joiningWifi = false
    private var endedPreview = false // before a recording, so that the camera's stream is not blocked by it
    private var lastReconnect = 0L
    private var attempt by mutableIntStateOf(0)

    private var live by mutableStateOf(false)
    private var recording by mutableStateOf(false)
    private var shutterWaits by mutableStateOf(false) // pressed, and the camera has not yet done it
    private var shutterWatch: Job? = null
    private var bluetooth by mutableStateOf(true)
    private var hot by mutableStateOf(false)
    private var battery by mutableIntStateOf(-1)
    private var noBattery by mutableStateOf(false)
    private var charging by mutableStateOf(false)
    private var minutesLeft by mutableIntStateOf(-1)
    private var recordingSeconds by mutableIntStateOf(0)
    private var readout by mutableStateOf(Readout())
    private val words by lazy {
        Readout.Words(
            getString(R.string.quick_auto), getString(R.string.quick_native), getString(R.string.quick_wide), getString(R.string.quick_narrow),
            getString(R.string.quick_linear), getString(R.string.quick_linear_leveled), getString(R.string.quick_linear_locked),
        )
    }
    private var aspect by mutableFloatStateOf(16f / 9f)
    private var cameraCount by mutableIntStateOf(0)
    private var lines by mutableStateOf(GuideLines.GRID_AND_CENTER)

    private var permissionAsked = false
    private var bluetoothAsked = false

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { attempt++ }
    private val enableBluetoothLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) selected = intent.getStringExtra(CAMERA)
        lines = GuideLines.entries.firstOrNull { it.name == prefs.getString("lines", null) } ?: GuideLines.GRID_AND_CENTER

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }

        setContent {
            QuickPreviewScreen(
                state = state,
                info = PreviewInfo(live, recording, bluetooth, battery, minutesLeft, aspect, lines, cameraCount > 1, hot, recordingSeconds, readout, charging, noBattery, shutterWaits),
                actions = PreviewActions(
                    choose = { selected = it.btMacAddress },
                    chooseAgain = { selected = null; askAgain = true; attempt++ },
                    retry = { attempt++ },
                    shutter = ::toggleShutter,
                    nextLines = { lines = lines.next(); prefs.edit().putString("lines", lines.name).apply() },
                    pair = { startActivity(Intent(this, PairActivity::class.java)) },
                    allFunctions = ::openAllFunctions,
                    grantPermission = ::requestPermissions,
                    appSettings = ::openAppSettings,
                    enableBluetooth = ::askForBluetooth,
                    enableWifi = ::openWifiPanel,
                ),
            )
        }
    }

    /** From the other screens, with the camera to show. Also comes without one, e.g. from the notification. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val camera = intent.getStringExtra(CAMERA) ?: return
        askAgain = false
        selected = camera
        attempt++
    }

    override fun onStart() {
        super.onStart()
        stopping?.cancel()
        resting?.cancel()
        if (session?.isActive == true) {
            // Back quickly. Look again where the screen was waiting for something, e.g. a newly paired camera.
            when (state) {
                is QuickState.Choose, is QuickState.Failed, QuickState.NoCamera, QuickState.NeedPermission -> attempt++
                else -> Unit
            }
            return
        }
        val previous = session
        session = lifecycleScope.launch {
            previous?.join()
            // A new choice or retry cancels the running attempt; its clean-up finishes before the next one starts.
            // The same goes for a former instance of this screen, which Android replaces e.g. when the theme changes.
            cameraInUse.withLock { snapshotFlow { selected to attempt }.collectLatest { runSession() } }
        }
    }

    override fun onStop() {
        super.onStop()
        val running = session
        stopping = lifecycleScope.launch {
            // On some phones the system's WiFi question covers the whole screen. Stopping at once would withdraw it.
            withTimeoutOrNull(45_000) { while (joiningWifi) delay(200) }
            delay(1_500)
            running?.cancelAndJoin()
        }
        resting = lifecycleScope.launch { letCamerasRest() }
    }

    /** Once the whole app is out of sight, stop keeping the cameras awake. A running recording is not affected. */
    private suspend fun letCamerasRest() {
        if (app.shouldKeptAliveWhenPaused()) return
        while (true) {
            var hiddenFor = 0
            while (hiddenFor < 20) {
                delay(1_000)
                hiddenFor = if (app.isAppPaused && !app.isTransferRunning && !joiningWifi) hiddenFor + 1 else 0
            }
            session?.cancelAndJoin()
            val connected = connectedCameras()
            connected.forEach { it.wifiApOff() }
            delay(1_000) // the command has to go out before Bluetooth closes
            connected.forEach { it.disconnectGoProDevice() }
            // Another screen of the app may come back without this one
            while (app.isAppPaused) delay(1_000)
        }
    }

    private fun connectedCameras() = app.goProDevices.filter { it.btConnectionStage != GoProDevice.BT_NOT_CONNECTED }

    override fun onDestroy() {
        super.onDestroy()
        if (isFinishing) {
            val connected = connectedCameras()
            connected.forEach { it.wifiApOff() }
            // This scope ends here, but the command has to go out before Bluetooth closes
            Handler(Looper.getMainLooper()).postDelayed({
                if (app.isAppPaused) connected.forEach { it.disconnectGoProDevice() }
            }, 1_000)
        }
    }

    // region Session

    private suspend fun runSession() {
        var failures = 0
        while (true) {
            val startedAt = System.currentTimeMillis()
            var device: GoProDevice? = null
            val problem = try {
                device = prepare() ?: return
                previewUntilLost(device)
                QuickFailure(R.string.quick_error_lost)
            } catch (e: QuickFailure) {
                e
            }
            Log.w(TAG, "Attempt ended: ${getString(problem.text)} ${problem.detail.orEmpty()}")

            // Try again without bothering anyone, but not forever
            if (System.currentTimeMillis() - startedAt > 90_000) failures = 0
            if (!problem.retryHelps || ++failures >= 3) {
                state = QuickState.Failed(problem.text, problem.detail)
                return
            }
            if (device != null && (problem.text == R.string.quick_error_wifi || problem.text == R.string.quick_error_no_answer))
                restartAccessPoint(device)
        }
    }

    /** Everything that has to be true before connecting. Null means the screen now waits for the person. */
    private suspend fun prepare(): GoProDevice? {
        if (!hasPermissions()) {
            state = QuickState.NeedPermission
            if (!permissionAsked) {
                permissionAsked = true
                requestPermissions()
            }
            return null
        }

        val adapter = getSystemService(BluetoothManager::class.java)?.adapter
            ?: throw QuickFailure(R.string.str_no_bt)
        app.bluetoothAdapter = adapter
        if (!adapter.isEnabled) {
            state = QuickState.NeedBluetooth
            if (!bluetoothAsked) {
                bluetoothAsked = true
                askForBluetooth()
            }
            while (!adapter.isEnabled) delay(300)
        }

        val cameras = pairedCameras(adapter)
        cameraCount = cameras.size
        if (cameras.isEmpty()) {
            state = QuickState.NoCamera
            return null
        }
        cameras.singleOrNull()?.let { return it }
        cameras.firstOrNull { it.btMacAddress == selected }?.let { return it }

        val lastUsed = prefs.getString("last_camera", null)
        val all = CameraChoice.lastUsedFirst(cameras, lastUsed) { it.btMacAddress }
        if (askAgain) {
            askAgain = false
            state = QuickState.Choose(all)
            return null
        }

        // Several cameras are paired, but usually only one is switched on: take that one
        state = QuickState.Searching(false)
        val seen = CameraFinder(adapter).find(cameras) { state = QuickState.Searching(true) }
        val decision: CameraChoice.Decision<GoProDevice> =
            if (seen == null) CameraChoice.Decision.Ask(all) else CameraChoice.decide(seen, lastUsed)
        return when (decision) {
            is CameraChoice.Decision.Open -> decision.camera
            is CameraChoice.Decision.Ask -> { state = QuickState.Choose(decision.cameras); null }
            CameraChoice.Decision.Nobody -> { state = QuickState.Choose(all); null }
        }
    }

    /**
     * The camera's access point sometimes refuses every connection until it is restarted.
     * GoPro's FAQ gives this remedy for HERO11 and later; older ones have to be switched off and on by hand.
     */
    private suspend fun restartAccessPoint(device: GoProDevice) {
        if (device.modelID < GoProDevice.HERO11_BLACK || device.btConnectionStage != GoProDevice.BT_CONNECTED) return
        state = QuickState.Working(R.string.quick_step_wifi, device.displayName)
        device.wifiApOff()
        delay(1_500)
        device.wifiApOn()
        delay(1_500)
    }

    /** Adds cameras paired in the system settings to the list shared with the other screens. */
    private fun pairedCameras(adapter: BluetoothAdapter): List<GoProDevice> {
        val known = app.goProDevices
        adapter.bondedDevices.orEmpty()
            .filter { it.name?.contains("GoPro ") == true }
            .filter { bonded -> known.none { it.btMacAddress == bonded.address } }
            .forEach { known.add(app.getOrCreateCamera(it).apply { btPaired = true }) }
        return known.filter { it.btPaired }
    }

    /** Connects and shows the picture until the WiFi link is lost. */
    private suspend fun previewUntilLost(device: GoProDevice) {
        app.setFocusedDevice(device)
        current = device
        hot = false
        try {
            connectBluetooth(device)
            connectWifi(device)

            var misses = 0
            var triesWhileRecording = 0
            var stuck = false
            while (true) {
                val startedAt = SystemClock.elapsedRealtime()
                val problem = try {
                    showStream(device, stuck)
                } catch (e: QuickFailure) {
                    if (!device.status.isRecording) throw e
                    e.detail.orEmpty()
                }
                if (!device.isWifiConnected) return

                if (device.status.isRecording) {
                    // The camera ends the preview when recording starts. Some give it again when asked. Others say that
                    // they can't; asking these would even keep the picture from coming back after the recording.
                    if (device.status.previewAvailable && ++triesWhileRecording <= 3) {
                        stuck = false
                        Log.i(TAG, "Preview ended while recording: $problem. Asking again")
                        delay(500)
                        continue
                    }
                    state = QuickState.NoPicture(device.displayName)
                    while (device.status.isRecording) {
                        if (!device.isWifiConnected) return
                        watch(device)
                        delay(300)
                    }
                    recording = false // at once: the picture takes a while
                    misses = 0
                    triesWhileRecording = 0
                    // Up to HERO11, a recording that started during the preview has blocked the camera's stream
                    stuck = !endedPreview && device.modelID < GoProDevice.HERO12_BLACK
                    endedPreview = false
                    withTimeoutOrNull(10_000) { while (!device.status.previewAvailable) { watch(device); delay(200) } }
                    delay(1_000)
                    continue
                }

                triesWhileRecording = 0
                withTimeoutOrNull(10_000) { while (!device.status.previewAvailable) { watch(device); delay(200) } }
                endedPreview = false
                // Accepted, but nothing came: the camera's stream may be blocked, see above
                stuck = problem == NO_PICTURE && !stuck
                if (problem == RECORDING_CHANGED || SystemClock.elapsedRealtime() - startedAt > 60_000) misses = 0
                if (++misses >= 3) throw QuickFailure(R.string.quick_error_no_picture, problem)
                delay(1_000) // let the player release the UDP port
            }
        } finally {
            withContext(NonCancellable) {
                withContext(Dispatchers.IO) {
                    if (device.isWifiConnected) runCatching { httpGet(device.stopStream_query, 1_500) }
                }
                device.releaseWifi()
            }
        }
    }

    /** Runs one stream and returns why it ended. */
    private suspend fun showStream(device: GoProDevice, stuck: Boolean): String {
        watch(device) // the values of this camera, not of the one before
        state = QuickState.NoPicture(device.displayName)
        stopCameraStream(device)

        var problem: String? = null
        live = false
        val view = StyledPlayerView(this).apply { useController = false; keepScreenOn = true }
        val manager = GoProStreamManager(this, view, device, object : GoProStreamManager.Listener {
            override fun onVideoSize(width: Int, height: Int) {
                aspect = width.toFloat() / height
            }

            override fun onFirstFrame() {
                live = true
                Log.i(TAG, "First picture, recording: ${device.status.isRecording}")
                prefs.edit().putString("last_camera", device.btMacAddress).apply()
            }

            override fun onStreamError(message: String) {
                problem = message
            }
        })
        if (stuck) {
            Log.i(TAG, "No picture. Using the old commands")
            withContext(Dispatchers.IO) { runCatching { httpGet(OLD_STREAM + "stop", 1_500) } }
            manager.startUrl = OLD_STREAM + "restart"
        }
        try {
            state = QuickState.Preview(device, view)
            device.setSettingsListener(this) {} // being listened to, the device asks for its settings more often
            val wasRecording = device.status.isRecording
            val startedAt = SystemClock.elapsedRealtime()
            manager.startStream()
            while (device.isWifiConnected) {
                if (device.status.isRecording != wasRecording) {
                    recording = device.status.isRecording // at once: what follows takes a while
                    return RECORDING_CHANGED
                }
                problem?.let { return it }
                watch(device)
                val stoodStill = SystemClock.elapsedRealtime() - manager.lastFrameAt.coerceAtLeast(startedAt)
                val patience = if (live) 2_500 else if (device.status.isRecording) 5_000 else 8_000
                if (stoodStill > patience) return if (live) "timeout" else NO_PICTURE
                delay(300)
            }
            return "WiFi"
        } finally {
            live = false
            device.setSettingsListener(this, null)
            manager.stopStream()
        }
    }

    /**
     * Updates the status and brings Bluetooth back when it drops. The picture only needs WiFi,
     * and a camera in an awkward place may well lose Bluetooth first.
     */
    private fun watch(device: GoProDevice) {
        recording = device.status.isRecording
        recordingSeconds = device.status.recordingSeconds
        readout = Readout.of(device, words)
        battery = if (device.status.batteryKnown) device.status.remainingBatteryPercent else -1
        charging = device.status.isCharging
        noBattery = device.status.hasNoBattery()
        minutesLeft = device.status.remainingVideoSeconds.let { if (it < 0) -1 else it / 60 }
        bluetooth = device.btConnectionStage == GoProDevice.BT_CONNECTED
        if (bluetooth) hot = device.status.isHot // without Bluetooth the last word stands
        val now = SystemClock.elapsedRealtime()
        if (device.btConnectionStage == GoProDevice.BT_NOT_CONNECTED && now - lastReconnect > 5_000) {
            lastReconnect = now
            device.connectBt(null)
        }
    }

    private suspend fun connectBluetooth(device: GoProDevice) {
        state = QuickState.Working(R.string.quick_step_bluetooth, device.displayName)
        val ready = withTimeoutOrNull(60_000) {
            while (!device.isReady()) {
                if (device.btConnectionStage == GoProDevice.BT_NOT_CONNECTED) {
                    device.connectBt(null)
                    delay(1_000) // a failed attempt falls back to "not connected"; don't hammer the camera
                }
                delay(200)
            }
            true
        }
        if (ready == null) throw QuickFailure(R.string.quick_error_bluetooth)
    }

    private fun GoProDevice.isReady() = btConnectionStage == GoProDevice.BT_CONNECTED &&
            startStream_query.isNotEmpty() && wifiBSSID.isNotEmpty()

    private suspend fun connectWifi(device: GoProDevice) {
        val wifi = applicationContext.getSystemService(WifiManager::class.java)
        if (!wifi.isWifiEnabled) {
            state = QuickState.NeedWifi
            while (!wifi.isWifiEnabled) delay(300)
        }

        state = QuickState.Working(R.string.quick_step_wifi, device.displayName)
        if (device.isWifiConnected) return

        val result = CompletableDeferred<Boolean>()
        val askedAt = SystemClock.elapsedRealtime()
        joiningWifi = true
        val joined = try {
            withContext(Dispatchers.IO) { device.connectWifi { result.complete(device.isWifiConnected) } }
            withTimeoutOrNull(180_000) {
                // The first time, Android asks the person to confirm the camera's WiFi. Its question lies on top
                // of this screen; giving up would take it away, so only the time without it counts.
                var alone = 0
                while (!result.isCompleted && alone < 45_000) {
                    delay(200)
                    if (hasWindowFocus()) alone += 200
                }
                if (result.isCompleted) result.await() else null
            }
        } finally {
            joiningWifi = false
        }
        when (joined) {
            true -> Unit
            // Turned down in the dialog, or Android gave up: asking again at once would only annoy
            // People answer quickly; a late "no" is the phone failing to join, which a retry can solve
            false -> throw QuickFailure(R.string.quick_error_wifi, retryHelps = SystemClock.elapsedRealtime() - askedAt > 10_000)
            null -> throw QuickFailure(R.string.quick_error_wifi)
        }
    }

    /** The camera must end an old stream before it starts a new one. Also shows whether the WiFi link really works. */
    private suspend fun stopCameraStream(device: GoProDevice) {
        var problem = ""
        repeat(5) {
            val code = withContext(Dispatchers.IO) {
                try {
                    httpGet(device.stopStream_query, 3_000)
                } catch (e: IOException) {
                    problem = e.message ?: e.javaClass.simpleName
                    -1
                }
            }
            if (code in 200..299) return
            if (code == 404) throw QuickFailure(R.string.quick_error_firmware, retryHelps = false)
            if (code > 0) problem = "HTTP $code"
            delay(700)
        }
        throw QuickFailure(R.string.quick_error_no_answer, problem)
    }

    private fun httpGet(url: String, timeoutMs: Int): Int {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.responseCode
        } finally {
            connection.disconnect()
        }
    }

    // endregion

    // region Actions

    private fun toggleShutter() {
        val device = current ?: return
        if (device.btConnectionStage >= GoProDevice.BT_FETCHING_DATA) watchShutter(device)
        if (device.status.isRecording) return device.shutterOff()
        // Up to HERO11, a recording started during the preview blocks the preview until the camera is restarted
        // Without Bluetooth the start can't go out: the camera says so, and the preview stays
        if (!live || device.btConnectionStage < GoProDevice.BT_FETCHING_DATA || device.modelID >= GoProDevice.HERO12_BLACK) return device.shutterOn()
        lifecycleScope.launch {
            withContext(Dispatchers.IO) { runCatching { httpGet(device.stopStream_query, 1_500) } }
            endedPreview = true
            device.shutterOn()
        }
    }

    /** Shows at once that the button was pressed. What the camera is doing, it says itself, up to two seconds later. */
    private fun watchShutter(device: GoProDevice) {
        shutterWatch?.cancel()
        val wasRecording = device.status.isRecording
        shutterWaits = true
        shutterWatch = lifecycleScope.launch {
            withTimeoutOrNull(8_000) {
                var busy = false // a photo is no recording, but the camera is busy with it for a while
                while (device.status.isRecording == wasRecording && !(busy && !device.status.isBusy)) {
                    if (!wasRecording) busy = busy || device.status.isBusy
                    delay(100)
                }
            }
            recording = device.status.isRecording // so that a recording can be stopped at once, whatever the picture is doing
            shutterWaits = false
        }
    }

    private fun openAllFunctions() {
        startActivity(Intent(this, MainActivity::class.java))
    }

    private fun requiredPermissions(): Array<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun hasPermissions() = requiredPermissions().all {
        ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestPermissions() = permissionLauncher.launch(requiredPermissions())

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    private fun askForBluetooth() = enableBluetoothLauncher.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))

    private fun openWifiPanel() {
        val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS
        startActivity(Intent(action))
    }

    // endregion

    companion object {
        private const val TAG = "QuickPreview"
        private const val CAMERA = "camera"

        /** Back to this screen, which lies below the others, with the picture of this camera. */
        @JvmStatic
        fun intentFor(context: Context, camera: GoProDevice): Intent =
            Intent(context, QuickPreviewActivity::class.java)
                .putExtra(CAMERA, camera.btMacAddress)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        /** The camera ends the preview when recording starts and when it stops. */
        private const val RECORDING_CHANGED = "recording changed"
        private const val NO_PICTURE = "no picture"

        /** The stream commands of the time before Open GoPro, which newer cameras still know. */
        private const val OLD_STREAM = "http://10.5.5.9/gp/gpControl/execute?p1=gpStream&c1="

        /** Held while an instance of this screen works with a camera, until its clean-up is done. */
        private val cameraInUse = Mutex()
    }
}
