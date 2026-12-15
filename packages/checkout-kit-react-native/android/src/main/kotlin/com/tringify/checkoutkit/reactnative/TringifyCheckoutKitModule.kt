package com.tringify.checkoutkit.reactnative

import android.graphics.Color
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.tringify.checkoutkit.CheckoutError
import com.tringify.checkoutkit.CheckoutEvent
import com.tringify.checkoutkit.TringifyCheckoutConfiguration
import com.tringify.checkoutkit.TringifyCheckoutKit
import com.tringify.checkoutkit.TringifyCheckoutSheet

/** `NativeModules.TringifyCheckoutKit`: events go out as `TringifyCheckoutKitEvent` with a `type`. */
class TringifyCheckoutKitModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private var sheet: TringifyCheckoutSheet? = null

    override fun getName(): String = NAME

    @ReactMethod
    fun preload(url: String, promise: Promise) {
        UiThreadUtil.runOnUiThread {
            try {
                TringifyCheckoutKit.preload(context, url)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("preload_failed", e.message, e)
            }
        }
    }

    @ReactMethod
    fun present(url: String, options: ReadableMap?, promise: Promise) {
        UiThreadUtil.runOnUiThread {
            val activity = context.currentActivity
            if (activity == null) {
                promise.reject("no_activity", "There is no Activity to present checkout from.")
                return@runOnUiThread
            }
            try {
                sheet?.dismiss()
                val next = TringifyCheckoutSheet(activity, url, configuration(options))
                next.onEvent = ::emit
                sheet = next
                next.show()
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("present_failed", e.message, e)
            }
        }
    }

    @ReactMethod
    fun invalidatePreload(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            TringifyCheckoutKit.invalidate()
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun dismissSheet(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            sheet?.dismiss()
            sheet = null
            promise.resolve(null)
        }
    }

    // NativeEventEmitter asks for these.
    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Double) = Unit

    override fun invalidate() {
        UiThreadUtil.runOnUiThread {
            sheet?.dismiss()
            sheet = null
        }
        super.invalidate()
    }

    private fun emit(event: CheckoutEvent) {
        val body: WritableMap = Arguments.createMap()
        when (event) {
            is CheckoutEvent.Loaded -> {
                body.putString("type", "loaded")
                body.putString("page", event.page.value)
            }
            is CheckoutEvent.Completed -> {
                body.putString("type", "completed")
                body.putString("orderId", event.order.orderId)
                body.putString("orderNumber", event.order.orderNumber)
                body.putString("total", event.order.total.toPlainString())
                body.putString("currency", event.order.currency)
            }
            is CheckoutEvent.Cancelled -> body.putString("type", "cancelled")
            is CheckoutEvent.Error -> {
                body.putString("type", "error")
                body.putString("message", event.error.message)
                body.putBoolean("recoverable", event.error.isRecoverable)
                when (val error = event.error) {
                    is CheckoutError.Expired -> body.putString("code", "checkout_expired")
                    is CheckoutError.PageError -> {
                        body.putString("code", error.code)
                        body.putInt("status", error.status)
                    }
                    is CheckoutError.Network -> {
                        body.putString("code", "network_error")
                        body.putInt("status", error.errorCode)
                    }
                    is CheckoutError.AppNotInstalled -> {
                        body.putString("code", "app_not_installed")
                        body.putString("url", error.url)
                    }
                }
            }
            is CheckoutEvent.Exit -> {
                body.putString("type", "exit")
                body.putString("action", event.action.wire)
                event.orderId?.let { body.putString("orderId", it) }
            }
            is CheckoutEvent.Pixel -> {
                body.putString("type", "pixel")
                body.putString("eventType", event.type)
                body.putString("eventId", event.eventId)
            }
        }
        if (context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(EVENT, body)
        }
    }

    private fun configuration(options: ReadableMap?): TringifyCheckoutConfiguration {
        val defaults = TringifyCheckoutConfiguration()
        if (options == null) return defaults
        fun string(key: String): String? =
            if (options.hasKey(key) && options.getType(key) == ReadableType.String) options.getString(key) else null
        fun bool(key: String): Boolean? =
            if (options.hasKey(key) && options.getType(key) == ReadableType.Boolean) options.getBoolean(key) else null
        fun number(key: String): Double? =
            if (options.hasKey(key) && options.getType(key) == ReadableType.Number) options.getDouble(key) else null

        val leave = if (options.hasKey("leaveConfirmation") && options.getType("leaveConfirmation") == ReadableType.Map) {
            options.getMap("leaveConfirmation")
        } else {
            null
        }
        val leaveDefaults = defaults.leaveConfirmation
        val leaveConfirmation = if (leave == null) {
            leaveDefaults
        } else {
            fun leaveText(key: String): String? =
                if (leave.hasKey(key) && leave.getType(key) == ReadableType.String) leave.getString(key) else null
            TringifyCheckoutConfiguration.LeaveConfirmation(
                title = leaveText("title") ?: leaveDefaults.title,
                message = leaveText("message") ?: leaveDefaults.message,
                leave = leaveText("leave") ?: leaveDefaults.leave,
                stay = leaveText("stay") ?: leaveDefaults.stay,
            )
        }
        val gatewayHosts = if (options.hasKey("gatewayHosts") && options.getType("gatewayHosts") == ReadableType.Array) {
            val array = options.getArray("gatewayHosts")
            (0 until (array?.size() ?: 0)).mapNotNull { array?.getString(it) }
        } else {
            defaults.gatewayHosts
        }
        return TringifyCheckoutConfiguration(
            colorScheme = when (string("colorScheme")) {
                "light" -> TringifyCheckoutConfiguration.ColorScheme.LIGHT
                "dark" -> TringifyCheckoutConfiguration.ColorScheme.DARK
                else -> TringifyCheckoutConfiguration.ColorScheme.SYSTEM
            },
            accentColor = string("tintColor")?.let { runCatching { Color.parseColor(it) }.getOrNull() },
            title = string("title") ?: defaults.title,
            confirmDismiss = bool("confirmDismiss") ?: defaults.confirmDismiss,
            leaveConfirmation = leaveConfirmation,
            preloadLifetimeMillis = number("preloadLifetime")?.let { (it * 1000).toLong() } ?: defaults.preloadLifetimeMillis,
            gatewayHosts = gatewayHosts,
            threeDSHostsAreGateways = bool("threeDSHostsAreGateways") ?: defaults.threeDSHostsAreGateways,
            closeLabel = string("closeLabel") ?: defaults.closeLabel,
        )
    }

    companion object {
        const val NAME = "TringifyCheckoutKit"
        const val EVENT = "TringifyCheckoutKitEvent"
    }
}
