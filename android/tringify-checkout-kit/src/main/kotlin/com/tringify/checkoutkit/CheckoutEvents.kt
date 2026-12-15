package com.tringify.checkoutkit

import org.json.JSONObject
import java.math.BigDecimal

/** The hosted checkout's bridge: what it is called and how it marks its messages. */
object CheckoutKitBridge {
    /** Every message carries `protocol: "tringify-checkout-kit/1"`. */
    const val PROTOCOL = "tringify-checkout-kit/1"

    /** The page posts to `window.TringifyCheckout.postMessage(json)`. */
    const val JS_INTERFACE = "TringifyCheckout"

    /** `?checkout_kit=1` on the first URL turns the bridge on for the web view's session. */
    const val QUERY_PARAMETER = "checkout_kit"
}

/** The payment page that loaded (`checkout:loaded`). */
data class CheckoutPage(val value: String) {
    override fun toString(): String = value

    companion object {
        @JvmField val CHECKOUT = CheckoutPage("checkout")
        @JvmField val PAYMENT_STATUS = CheckoutPage("payment_status")
        @JvmField val CONFIRMATION = CheckoutPage("confirmation")
        @JvmField val ORDER_STATUS = CheckoutPage("order_status")
        @JvmField val PAYMENT_LINK = CheckoutPage("payment_link")
    }
}

/** The order the shopper placed (`checkout:completed`, once per order). */
data class CheckoutCompletedEvent(
    val orderId: String,
    val orderNumber: String,
    val total: BigDecimal,
    /** ISO 4217 code, for example `INR`. */
    val currency: String,
)

sealed class CheckoutError(message: String) : Exception(message) {
    /** The sheet stays usable after this error. */
    open val isRecoverable: Boolean get() = false

    /** The checkout session expired: create a new one. */
    class Expired : CheckoutError("The checkout session expired.")

    /** A page answered with an HTTP error (`code` is `page_error` unless the page names another). */
    class PageError(val code: String, val status: Int) : CheckoutError("The checkout page answered $status ($code).")

    /** The page could not be loaded: offline, DNS, TLS. `errorCode` is a `WebViewClient.ERROR_*`. */
    class Network(val errorCode: Int, val description: String) : CheckoutError(description)

    /**
     * A payment app link (UPI and others) that no installed app opens. Checkout stays open
     * and the shopper can pick another way to pay.
     */
    class AppNotInstalled(val url: String) : CheckoutError("No installed app opens this link.") {
        override val isRecoverable: Boolean get() = true
    }
}

/** How the shopper left the confirmation or order status page (`checkout:exit`). */
enum class CheckoutExitAction(val wire: String) {
    /** Continue shopping or the store logo: back to shopping in the app. */
    CONTINUE_SHOPPING("continue_shopping"),

    /** View in your account: the order in the app. */
    VIEW_ORDER("view_order");

    companion object {
        fun of(wire: String?): CheckoutExitAction? = values().firstOrNull { it.wire == wire }
    }
}

sealed class CheckoutEvent {
    data class Loaded(val page: CheckoutPage) : CheckoutEvent()
    data class Completed(val order: CheckoutCompletedEvent) : CheckoutEvent()

    /** Dismissed before the order was placed. */
    object Cancelled : CheckoutEvent()
    data class Error(val error: CheckoutError) : CheckoutEvent()

    /** An analytics event the page's own pixels received, with the ID the store recorded. */
    data class Pixel(val type: String, val eventId: String) : CheckoutEvent()

    /** The shopper left the confirmation or order status page; the sheet closes. */
    data class Exit(val action: CheckoutExitAction, val orderId: String?) : CheckoutEvent()
}

/** Receives a checkout sheet's lifecycle on the main thread. Every method has an empty default. */
interface CheckoutListener {
    fun onLoaded(page: CheckoutPage) {}
    fun onCompleted(event: CheckoutCompletedEvent) {}

    /** Dismissed before the order was placed. */
    fun onCancelled() {}
    fun onError(error: CheckoutError) {}
    fun onPixelEvent(type: String, eventId: String) {}

    /** The shopper left the confirmation or order status page; the sheet is closing. */
    fun onExit(action: CheckoutExitAction, orderId: String?) {}
}

internal object CheckoutMessage {
    fun parse(raw: String): CheckoutEvent? {
        val message = try {
            JSONObject(raw)
        } catch (e: Exception) {
            return null
        }
        if (message.optString("protocol") != CheckoutKitBridge.PROTOCOL) return null
        val data = message.optJSONObject("data") ?: JSONObject()
        return when (message.optString("type")) {
            "checkout:loaded" -> data.text("page")?.let { CheckoutEvent.Loaded(CheckoutPage(it)) }
            "checkout:completed" -> {
                val orderId = data.text("order_id") ?: return null
                val total = data.text("total")?.toBigDecimalOrNull() ?: return null
                CheckoutEvent.Completed(
                    CheckoutCompletedEvent(orderId, data.text("order_number") ?: "", total, data.text("currency") ?: ""),
                )
            }
            "checkout:error" -> {
                val code = data.text("code") ?: "page_error"
                if (code == "checkout_expired") {
                    CheckoutEvent.Error(CheckoutError.Expired())
                } else {
                    CheckoutEvent.Error(CheckoutError.PageError(code, data.optInt("status", 0)))
                }
            }
            "checkout:exit" -> {
                val action = CheckoutExitAction.of(data.text("action")) ?: return null
                CheckoutEvent.Exit(action, data.text("order_id"))
            }
            "checkout:pixel" -> {
                val type = data.text("type") ?: return null
                val eventId = data.text("event_id") ?: return null
                CheckoutEvent.Pixel(type, eventId)
            }
            else -> null
        }
    }

    private fun JSONObject.text(key: String): String? {
        if (!has(key) || isNull(key)) return null
        return when (val value = opt(key)) {
            is String -> value.ifEmpty { null }
            is Number -> value.toString()
            else -> null
        }
    }
}
