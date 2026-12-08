package com.tringify.checkoutkit

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.annotation.MainThread
import androidx.appcompat.view.ContextThemeWrapper
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.color.MaterialColors
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.LinearProgressIndicator
import com.google.android.material.R as MaterialR

/**
 * Hosted checkout in a full-height bottom sheet with a title and a close button.
 *
 * ```
 * TringifyCheckoutSheet(activity, checkoutUrl).apply {
 *     listener = object : CheckoutListener {
 *         override fun onCompleted(event: CheckoutCompletedEvent) = showThankYou(event.orderNumber)
 *     }
 * }.show()
 * ```
 *
 * The sheet stays open on the confirmation page after `onCompleted`; call [dismiss] to close it
 * sooner. It closes itself when the Activity is destroyed. Use it on the main thread.
 */
class TringifyCheckoutSheet @JvmOverloads constructor(
    private val activity: Activity,
    val checkoutUrl: String,
    val configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration(),
) {
    var listener: CheckoutListener? = null

    /** Every event, after [listener]. */
    var onEvent: ((CheckoutEvent) -> Unit)? = null

    var isShowing = false
        private set

    private var dialog: BottomSheetDialog? = null
    private var host: CheckoutWebViewHost? = null
    private var popupLayer: FrameLayout? = null
    private var progress: LinearProgressIndicator? = null
    private var finished = false
    private var lifecycleObserver: LifecycleEventObserver? = null

    /** Shows the sheet once. A preloaded WebView for the same URL is reused. */
    @MainThread
    fun show() {
        if (dialog != null || finished) return
        val themed = themedContext()
        val host = TringifyCheckoutKit.takeHost(activity, checkoutUrl, configuration)
        host.configuration = configuration
        host.attachContext(themed)
        this.host = host

        val dialog = BottomSheetDialog(themed, MaterialR.style.ThemeOverlay_Material3_BottomSheetDialog)
        dialog.setContentView(
            buildContent(themed, host),
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        dialog.setCanceledOnTouchOutside(false)
        @Suppress("DEPRECATION")
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        dialog.behavior.apply {
            skipCollapsed = true
            // The WebView scrolls; only the close button and back close the sheet.
            isDraggable = false
            state = BottomSheetBehavior.STATE_EXPANDED
        }
        dialog.setOnShowListener {
            dialog.findViewById<View>(MaterialR.id.design_bottom_sheet)?.let { sheet ->
                sheet.layoutParams = sheet.layoutParams.apply { height = ViewGroup.LayoutParams.MATCH_PARENT }
            }
        }
        dialog.onBackPressedDispatcher.addCallback(dialog, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (this@TringifyCheckoutSheet.host?.closeTopPopup() != true) requestClose()
            }
        })
        dialog.setOnDismissListener { finish() }
        this.dialog = dialog

        (activity as? LifecycleOwner)?.lifecycle?.let { lifecycle ->
            val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_DESTROY) dismiss() }
            lifecycle.addObserver(observer)
            lifecycleObserver = observer
        }

        host.ui = Ui()
        isShowing = true
        host.attach(::deliver)
        updateProgress()
        dialog.show()
    }

    /** Closes the sheet without asking. Reports `onCancelled` unless the order was placed. */
    @MainThread
    fun dismiss() {
        val current = dialog
        if (current != null && current.isShowing) current.dismiss() else finish()
    }

    private fun requestClose() {
        val host = host ?: return dismiss()
        if (!host.shouldConfirmDismiss) return dismiss()
        val text = configuration.leaveConfirmation
        val context = dialog?.context ?: return dismiss()
        MaterialAlertDialogBuilder(context)
            .setTitle(text.title)
            .setMessage(text.message)
            .setPositiveButton(text.leave) { _, _ -> dismiss() }
            .setNegativeButton(text.stay, null)
            .show()
    }

    private fun finish() {
        if (finished) return
        finished = true
        isShowing = false
        val current = host
        if (current != null && !current.isCompleted) deliver(CheckoutEvent.Cancelled)
        current?.destroy()
        host = null
        dialog = null
        popupLayer = null
        progress = null
        lifecycleObserver?.let { observer -> (activity as? LifecycleOwner)?.lifecycle?.removeObserver(observer) }
        lifecycleObserver = null
    }

    private fun deliver(event: CheckoutEvent) {
        val target = listener
        when (event) {
            is CheckoutEvent.Loaded -> target?.onLoaded(event.page)
            is CheckoutEvent.Completed -> target?.onCompleted(event.order)
            is CheckoutEvent.Cancelled -> target?.onCancelled()
            is CheckoutEvent.Error -> target?.onError(event.error)
            is CheckoutEvent.Pixel -> target?.onPixelEvent(event.type, event.eventId)
        }
        onEvent?.invoke(event)
    }

    // ---- Views --------------------------------------------------------------------------------

    private fun themedContext(): Context {
        val themed = ContextThemeWrapper(activity, MaterialR.style.Theme_Material3_DayNight_NoActionBar)
        val night = when (configuration.colorScheme) {
            TringifyCheckoutConfiguration.ColorScheme.LIGHT -> Configuration.UI_MODE_NIGHT_NO
            TringifyCheckoutConfiguration.ColorScheme.DARK -> Configuration.UI_MODE_NIGHT_YES
            TringifyCheckoutConfiguration.ColorScheme.SYSTEM -> null
        }
        if (night != null) {
            val override = Configuration()
            override.uiMode = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
            themed.applyOverrideConfiguration(override)
        }
        return themed
    }

    private fun buildContent(context: Context, host: CheckoutWebViewHost): View {
        val density = context.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).toInt()
        val surface = MaterialColors.getColor(context, MaterialR.attr.colorSurface, Color.WHITE)
        val onSurface = MaterialColors.getColor(context, MaterialR.attr.colorOnSurface, Color.BLACK)
        val accent = configuration.accentColor

        val title = TextView(context).apply {
            text = configuration.title
            setTextAppearance(MaterialR.style.TextAppearance_Material3_TitleMedium)
            setTextColor(onSurface)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = Gravity.CENTER_VERTICAL
        }
        val close = ImageButton(context).apply {
            setImageDrawable(CloseDrawable(accent ?: onSurface, density))
            contentDescription = configuration.closeLabel
            val ripple = TypedValue()
            if (context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)) {
                setBackgroundResource(ripple.resourceId)
            } else {
                background = null
            }
            setOnClickListener { requestClose() }
        }
        val header = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(4), dp(8), dp(4))
            addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(close, LinearLayout.LayoutParams(dp(48), dp(48)))
        }

        val webView = host.webView
        (webView.parent as? ViewGroup)?.removeView(webView)
        val popups = FrameLayout(context).apply {
            visibility = View.GONE
            setBackgroundColor(surface)
        }
        val bar = LinearProgressIndicator(context).apply {
            isIndeterminate = true
            if (accent != null) setIndicatorColor(accent)
        }
        val body = FrameLayout(context).apply {
            addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(popups, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        }
        popupLayer = popups
        progress = bar

        return LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(surface)
            addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }
    }

    private fun updateProgress() {
        val current = host ?: return
        progress?.visibility = if (current.hasLoaded || current.didFailToLoad) View.GONE else View.VISIBLE
    }

    private inner class Ui : CheckoutHostUi {
        override fun openInBrowser(uri: Uri) {
            val tabs = CustomTabsIntent.Builder().apply {
                configuration.accentColor?.let { color ->
                    setDefaultColorSchemeParams(CustomTabColorSchemeParams.Builder().setToolbarColor(color).build())
                }
                setColorScheme(
                    when (configuration.colorScheme) {
                        TringifyCheckoutConfiguration.ColorScheme.LIGHT -> CustomTabsIntent.COLOR_SCHEME_LIGHT
                        TringifyCheckoutConfiguration.ColorScheme.DARK -> CustomTabsIntent.COLOR_SCHEME_DARK
                        TringifyCheckoutConfiguration.ColorScheme.SYSTEM -> CustomTabsIntent.COLOR_SCHEME_SYSTEM
                    },
                )
            }.build()
            try {
                tabs.launchUrl(activity, uri)
            } catch (e: ActivityNotFoundException) {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                } catch (ignored: ActivityNotFoundException) {
                    deliver(CheckoutEvent.Error(CheckoutError.AppNotInstalled(uri.toString())))
                }
            }
        }

        override fun showPopup(webView: WebView) {
            val layer = popupLayer ?: return
            (webView.parent as? ViewGroup)?.removeView(webView)
            layer.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            layer.visibility = View.VISIBLE
        }

        override fun hidePopup(webView: WebView) {
            val layer = popupLayer ?: return
            layer.removeView(webView)
            if (layer.childCount == 0) layer.visibility = View.GONE
        }

        override fun onHostStateChanged() {
            updateProgress()
        }

        override fun onWebViewGone() {
            dismiss()
        }
    }
}
