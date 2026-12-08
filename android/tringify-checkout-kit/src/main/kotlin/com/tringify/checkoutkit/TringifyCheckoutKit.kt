package com.tringify.checkoutkit

import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import androidx.annotation.MainThread

/**
 * Preloading and one-call presentation. Use it on the main thread.
 *
 * ```
 * TringifyCheckoutKit.preload(context, checkoutUrl)   // while the shopper is still on the cart
 * TringifyCheckoutKit.present(activity, checkoutUrl, listener = listener)
 * ```
 */
object TringifyCheckoutKit {
    private val handler by lazy { Handler(Looper.getMainLooper()) }
    private var preloaded: CheckoutWebViewHost? = null
    private var expiry: Runnable? = null
    private var memoryCallbacks: ComponentCallbacks2? = null

    /**
     * Loads the checkout in a hidden WebView on the application context. Presenting the same URL
     * within `configuration.preloadLifetimeMillis` shows it at once; another URL replaces it.
     * It is destroyed when it expires, on [invalidate] and when the system is short of memory.
     */
    @JvmStatic
    @JvmOverloads
    @MainThread
    fun preload(context: Context, checkoutUrl: String, configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration()) {
        val current = preloaded
        if (current != null && current.isReusable(checkoutUrl, configuration.preloadLifetimeMillis)) return
        invalidate()
        val app = context.applicationContext
        watchMemory(app)
        preloaded = CheckoutWebViewHost(app, checkoutUrl, configuration)
        val timeout = Runnable { invalidate() }
        expiry = timeout
        handler.postDelayed(timeout, configuration.preloadLifetimeMillis)
    }

    /** Destroys the preloaded checkout (for example when the cart changes). */
    @JvmStatic
    @MainThread
    fun invalidate() {
        expiry?.let(handler::removeCallbacks)
        expiry = null
        preloaded?.destroy()
        preloaded = null
    }

    /** Creates a sheet, shows it and returns it. */
    @JvmStatic
    @JvmOverloads
    @MainThread
    fun present(
        activity: Activity,
        checkoutUrl: String,
        configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration(),
        listener: CheckoutListener? = null,
    ): TringifyCheckoutSheet = TringifyCheckoutSheet(activity, checkoutUrl, configuration).also {
        it.listener = listener
        it.show()
    }

    /** The preloaded host when it fits, otherwise a new one (the old preload is destroyed). */
    internal fun takeHost(context: Context, checkoutUrl: String, configuration: TringifyCheckoutConfiguration): CheckoutWebViewHost {
        val current = preloaded
        if (current != null && current.isReusable(checkoutUrl, configuration.preloadLifetimeMillis)) {
            expiry?.let(handler::removeCallbacks)
            expiry = null
            preloaded = null
            return current
        }
        invalidate()
        return CheckoutWebViewHost(context.applicationContext, checkoutUrl, configuration)
    }

    private fun watchMemory(app: Context) {
        if (memoryCallbacks != null) return
        val callbacks = object : ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) {
                if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) handler.post { invalidate() }
            }

            override fun onConfigurationChanged(newConfig: Configuration) = Unit

            @Deprecated("Deprecated in Android")
            override fun onLowMemory() {
                handler.post { invalidate() }
            }
        }
        app.registerComponentCallbacks(callbacks)
        memoryCallbacks = callbacks
    }
}
