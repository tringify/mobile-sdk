package com.tringify.checkoutkit

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import androidx.annotation.ColorInt

/** The sheet's close icon (an X), drawn so the module carries no resources. */
internal class CloseDrawable(@ColorInt color: Int, private val density: Float) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        strokeCap = Paint.Cap.ROUND
    }

    override fun draw(canvas: Canvas) {
        val half = 6f * density
        val x = bounds.exactCenterX()
        val y = bounds.exactCenterY()
        canvas.drawLine(x - half, y - half, x + half, y + half, paint)
        canvas.drawLine(x + half, y - half, x - half, y + half, paint)
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Android")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    override fun getIntrinsicWidth(): Int = (24 * density).toInt()

    override fun getIntrinsicHeight(): Int = (24 * density).toInt()
}
