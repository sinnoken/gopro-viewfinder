package com.sepp89117.goeasypro_android.quick

import androidx.annotation.StringRes
import com.google.android.exoplayer2.ui.StyledPlayerView
import com.sepp89117.goeasypro_android.gopro.GoProDevice

/** What the quick preview screen shows. */
sealed interface QuickState {
    data object Starting : QuickState
    data object NeedPermission : QuickState
    data object NeedBluetooth : QuickState
    data object NeedWifi : QuickState
    data object NoCamera : QuickState
    data class Searching(val nothingYet: Boolean) : QuickState
    data class Choose(val cameras: List<GoProDevice>) : QuickState
    data class Working(@param:StringRes val step: Int, val camera: String) : QuickState
    data class Preview(val device: GoProDevice, val view: StyledPlayerView) : QuickState
    /** The same screen without a picture for now: it is being started, or the camera gives none while it records. */
    data class NoPicture(val camera: String) : QuickState
    data class Failed(@param:StringRes val message: Int, val detail: String? = null) : QuickState
}

/** A step of the connection that can't continue; ends up as [QuickState.Failed]. */
class QuickFailure(@param:StringRes val text: Int, val detail: String? = null, val retryHelps: Boolean = true) : Exception(detail)
