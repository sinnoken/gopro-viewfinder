package com.sepp89117.goeasypro_android.quick

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.os.ParcelUuid
import android.util.Log
import com.sepp89117.goeasypro_android.gopro.GoProDevice
import kotlinx.coroutines.delay

/** Finds out which of the paired cameras are nearby and switched on. */
@SuppressLint("MissingPermission") // the caller has checked
class CameraFinder(private val adapter: BluetoothAdapter) {

    /**
     * Waits until at least one camera answers, plus a moment for the others.
     * Null when this phone can't scan right now; the caller then has to do without.
     */
    suspend fun find(cameras: List<GoProDevice>, onNothingYet: () -> Unit): List<CameraChoice.Seen<GoProDevice>>? {
        val scanner = adapter.bluetoothLeScanner ?: return null
        val seen = LinkedHashMap<String, CameraChoice.Seen<GoProDevice>>()
        // A connected camera doesn't advertise, so the scan would miss it
        cameras.filter { it.btConnectionStage != GoProDevice.BT_NOT_CONNECTED }
            .forEach { seen[it.btMacAddress] = CameraChoice.Seen(it, it.btMacAddress, true) }

        var failed = false
        val callback = object : ScanCallback() { // called on the main thread, like this coroutine
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val name = result.scanRecord?.deviceName
                val camera = cameras.firstOrNull { it.btMacAddress == result.device.address }
                    ?: cameras.firstOrNull { name != null && it.btDeviceName == name }
                    ?: return
                val awake = CameraChoice.awakeFrom(result.scanRecord?.getManufacturerSpecificData(GOPRO_COMPANY_ID))
                // Reports without the status must not erase a status already known
                seen[camera.btMacAddress] =
                    CameraChoice.Seen(camera, camera.btMacAddress, awake ?: seen[camera.btMacAddress]?.awake)
            }

            override fun onScanFailed(errorCode: Int) {
                Log.w("CameraFinder", "Scan failed: $errorCode")
                failed = true
            }
        }

        val filter = ScanFilter.Builder().setServiceUuid(GOPRO_SERVICE).build()
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(listOf(filter), settings, callback)
            var waited = 0L
            while (seen.isEmpty() && !failed && adapter.isEnabled) {
                delay(STEP_MS)
                waited += STEP_MS
                if (waited == NOTHING_YET_MS) onNothingYet()
            }
            if (failed || !adapter.isEnabled) return null
            delay(OTHERS_MS)
            return seen.values.toList()
        } finally {
            // Throws when Bluetooth was switched off meanwhile
            runCatching { scanner.stopScan(callback) }
        }
    }

    private companion object {
        val GOPRO_SERVICE: ParcelUuid = ParcelUuid.fromString("0000fea6-0000-1000-8000-00805f9b34fb")
        const val GOPRO_COMPANY_ID = 0x02F2
        const val STEP_MS = 100L
        const val NOTHING_YET_MS = 5_000L
        const val OTHERS_MS = 1_500L
    }
}
