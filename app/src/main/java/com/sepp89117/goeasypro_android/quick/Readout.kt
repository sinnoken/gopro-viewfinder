package com.sepp89117.goeasypro_android.quick

import com.sepp89117.goeasypro_android.gopro.GoProDevice

/**
 * What the camera is set to, for the strip above the picture; null where it doesn't tell.
 * These are settings: on "Auto" a camera never reports the shutter speed or ISO that it picked.
 */
data class Readout(
    val shutter: String? = null,
    val iso: String? = null,
    val ev: String? = null,
    val lens: String? = null,
    val fps: String? = null,
    val resolution: String? = null,
    val whiteBalance: String? = null,
) {
    /** The few option names that differ between languages. */
    class Words(val auto: String, val native: String, val wide: String, val narrow: String, val linear: String, val leveled: String, val locked: String)

    companion object {
        /** Modes that use the video settings read here. -1: the camera hasn't said yet. */
        private val VIDEO_MODES = setOf(-1, 0, 12, 15, 27)

        fun of(device: GoProDevice, words: Words): Readout =
            if ((device.mode?.id ?: -1) in VIDEO_MODES) of(device.goSettings.associate { it.settingId to it.currentOptionName }, words) else Readout()

        /**
         * [options]: setting id to the name of the chosen option, as in go_settings.json.
         * 145, 102, 13, 118 and 115 are missing in GoPro's documentation, yet the cameras report them.
         */
        fun of(options: Map<Int, String>, words: Words) = Readout(
            shutter = options[145]?.let { word(it, words) },
            iso = iso(options[102], options[13], words),
            ev = options[118]?.let(::ev),
            lens = (options[229] ?: options[121])?.let { word(it, words) },
            fps = options[234] ?: options[3],
            // The lens has its own place, and 16:9 is what everybody expects
            resolution = options[2]?.removeSuffix(" SuperView")?.removeSuffix(" 16:9"),
            whiteBalance = options[115]?.let { word(it, words) },
        )

        private fun iso(min: String?, max: String?, words: Words): String? = when {
            max == null -> min?.let { word(it, words) }
            min == null || min == max || min == "Auto" || max == "Auto" -> word(max, words)
            else -> "$min–$max"
        }

        private fun ev(name: String): String {
            val short = name.removeSuffix(".0")
            return if (short.startsWith("-") || short == "0") short.replace('-', '−') else "+$short"
        }

        private fun word(name: String, words: Words): String = when (name) {
            "Auto", "Auto Cinematic" -> words.auto
            "Native" -> words.native
            "Wide" -> words.wide
            "Narrow" -> words.narrow
            "Linear" -> words.linear
            "Linear + Horizon Leveling" -> words.leveled
            "Linear + Horizon Lock" -> words.locked
            "Superview" -> "SuperView"
            else -> name
        }
    }
}
