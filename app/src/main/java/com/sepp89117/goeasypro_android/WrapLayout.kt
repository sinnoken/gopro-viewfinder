package com.sepp89117.goeasypro_android

import android.content.Context
import android.util.AttributeSet
import android.view.View
import android.view.ViewGroup

/** Buttons side by side, as many as fit in a line, each line stretched to the full width. */
class WrapLayout @JvmOverloads constructor(context: Context, attrs: AttributeSet? = null) : ViewGroup(context, attrs) {
    private val lines = ArrayList<List<View>>()

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val room = (width - paddingLeft - paddingRight).coerceAtLeast(0)
        val anyHeight = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)

        lines.clear()
        var line = ArrayList<View>()
        var used = 0
        for (i in 0 until childCount) {
            val child = getChildAt(i).takeIf { it.visibility != View.GONE } ?: continue
            child.measure(MeasureSpec.makeMeasureSpec(room, MeasureSpec.AT_MOST), anyHeight)
            if (line.isNotEmpty() && used + child.measuredWidth > room) {
                lines += line
                line = ArrayList()
                used = 0
            }
            line += child
            used += child.measuredWidth
        }
        if (line.isNotEmpty()) lines += line

        for (row in lines) {
            val spare = room - row.sumOf { it.measuredWidth }
            row.forEachIndexed { i, child ->
                val extra = spare * (i + 1) / row.size - spare * i / row.size // adds up to exactly the spare width
                child.measure(MeasureSpec.makeMeasureSpec(child.measuredWidth + extra, MeasureSpec.EXACTLY), anyHeight)
            }
        }
        val height = paddingTop + paddingBottom + lines.sumOf { row -> row.maxOf { it.measuredHeight } }
        setMeasuredDimension(width, resolveSize(height, heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        var y = paddingTop
        for (row in lines) {
            var x = paddingLeft
            for (child in if (layoutDirection == LAYOUT_DIRECTION_RTL) row.asReversed() else row) {
                child.layout(x, y, x + child.measuredWidth, y + child.measuredHeight)
                x += child.measuredWidth
            }
            y += row.maxOf { it.measuredHeight }
        }
    }
}
