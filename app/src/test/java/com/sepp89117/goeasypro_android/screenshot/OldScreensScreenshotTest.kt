package com.sepp89117.goeasypro_android.screenshot

import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import com.github.takahirom.roborazzi.captureRoboImage
import com.sepp89117.goeasypro_android.R
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

class ThemedActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        setTheme(R.style.Theme_GoPro_RC)
        super.onCreate(savedInstanceState)
    }
}

/** The screens behind "More": they must open with the real theme and menus. Pictures stay in build/, not in docs/. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "zh-rTW-w412dp-h892dp-port-xhdpi")
class OldScreensScreenshotTest {
    private val activity = Robolectric.buildActivity(ThemedActivity::class.java).setup().get()

    private fun screen(layout: Int, name: String) {
        activity.setContentView(layout)
        shadowOf(Looper.getMainLooper()).idle()
        activity.window.decorView.captureRoboImage("build/outputs/roborazzi/old/$name.png")
    }

    @Test fun main() = screen(R.layout.activity_main, "main")
    @Test fun camera() = screen(R.layout.golist_item, "camera")
    @Test fun storage() = screen(R.layout.activity_storage_browser, "storage")
    @Test fun file() = screen(R.layout.filelist_item, "file")
    @Test fun settings() = screen(R.layout.activity_go_settings, "settings")
    @Test fun pair() = screen(R.layout.activity_pair, "pair")
    @Test fun sync() = screen(R.layout.activity_sync_settings, "sync")
    @Test fun log() = screen(R.layout.activity_log, "log")
    @Test fun stream() = screen(R.layout.dialog_stream_settings, "stream")

    /** A popup is a window of its own, on top of the activity's. */
    private fun topWindow(): View {
        val global = Class.forName("android.view.WindowManagerGlobal")
        val instance = global.getMethod("getInstance").invoke(null)
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }.get(instance) as List<*>
        check(views.size > 1) { "The menu didn't open" }
        return views.last() as View
    }

    private fun menu(menu: Int, open: Int?, name: String) {
        val root = FrameLayout(activity)
        val anchor = View(activity)
        root.addView(anchor, FrameLayout.LayoutParams(80, 80, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
        activity.setContentView(root)
        shadowOf(Looper.getMainLooper()).idle()
        val popup = PopupMenu(activity, anchor, Gravity.BOTTOM)
        popup.setForceShowIcon(true)
        popup.inflate(menu)
        popup.show()
        shadowOf(Looper.getMainLooper()).idle()
        if (open != null) popup.menu.performIdentifierAction(open, 0)
        shadowOf(Looper.getMainLooper()).idle()
        topWindow().captureRoboImage("build/outputs/roborazzi/old/menu_$name.png")
    }

    @Test fun mainMenu() = menu(R.menu.main_menu, null, "main")
    @Test fun cameraMenu() = menu(R.menu.connected_dev_menu, null, "camera")
    @Test fun controlMenu() = menu(R.menu.connected_dev_menu, R.id.control, "control")
    @Test fun presetMenu() = menu(R.menu.preset_menu, null, "preset")
}
