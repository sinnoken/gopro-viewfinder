package com.sepp89117.goeasypro_android.quick

/** Which camera to open, kept free of Android classes so it can be unit tested. */
object CameraChoice {
    /** The camera used last comes first; the others keep their order. */
    fun <T> lastUsedFirst(cameras: List<T>, lastUsed: String?, address: (T) -> String): List<T> =
        cameras.sortedByDescending { address(it) == lastUsed }

    /** The camera to open without asking, or null when the person has to choose. */
    fun <T> pick(cameras: List<T>, selected: String?, address: (T) -> String): T? =
        cameras.firstOrNull { address(it) == selected } ?: cameras.singleOrNull()
}
