package com.sepp89117.goeasypro_android.quick

/** Which camera to open, kept free of Android classes so it can be unit tested. */
object CameraChoice {
    /** A paired camera that answered. [awake] is null when it doesn't tell. */
    data class Seen<T>(val camera: T, val address: String, val awake: Boolean?)

    sealed interface Decision<out T> {
        data object Nobody : Decision<Nothing>
        data class Open<T>(val camera: T) : Decision<T>
        data class Ask<T>(val cameras: List<T>) : Decision<T>
    }

    /** The camera used last comes first; the others keep their order. */
    fun <T> lastUsedFirst(cameras: List<T>, lastUsed: String?, address: (T) -> String): List<T> =
        cameras.sortedByDescending { address(it) == lastUsed }

    /**
     * Asks only when it is really unclear. A camera that is switched on wins over sleeping ones;
     * if all of them sleep, the one used last is woken.
     */
    fun <T> decide(seen: List<Seen<T>>, lastUsed: String?): Decision<T> {
        val awake = seen.filter { it.awake != false }
        val candidates = awake.ifEmpty { seen }
        if (candidates.isEmpty()) return Decision.Nobody
        candidates.singleOrNull()?.let { return Decision.Open(it.camera) }
        if (awake.isEmpty()) candidates.firstOrNull { it.address == lastUsed }?.let { return Decision.Open(it.camera) }
        return Decision.Ask(lastUsedFirst(candidates, lastUsed) { it.address }.map { it.camera })
    }

    /**
     * Reads "switched on" from the manufacturer data of a GoPro advertisement (company ID already removed).
     * Layout of schema version 2: byte 0 = version, byte 1 = status, status bit 0 = awake.
     * https://gopro.github.io/OpenGoPro/docs/ble/protocol/ble_setup
     */
    fun awakeFrom(manufacturerData: ByteArray?): Boolean? {
        if (manufacturerData == null || manufacturerData.size < 2 || manufacturerData[0].toInt() != 2) return null
        return manufacturerData[1].toInt() and 1 == 1
    }
}
