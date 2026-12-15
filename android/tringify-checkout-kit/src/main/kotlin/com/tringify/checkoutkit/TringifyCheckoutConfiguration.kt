package com.tringify.checkoutkit

import androidx.annotation.ColorInt

data class TringifyCheckoutConfiguration @JvmOverloads constructor(
    /** Light, dark or the system's (the page follows it through `prefers-color-scheme`). */
    val colorScheme: ColorScheme = ColorScheme.SYSTEM,
    /** The close button, progress bar and Custom Tabs toolbar. */
    @ColorInt val accentColor: Int? = null,
    val title: String = "Checkout",
    /** Ask before closing while a checkout or payment page shows and the order is not placed. */
    val confirmDismiss: Boolean = true,
    val leaveConfirmation: LeaveConfirmation = LeaveConfirmation(),
    /** How long a preloaded checkout can be reused. */
    val preloadLifetimeMillis: Long = 5 * 60 * 1000L,
    /** `*.example.com` or `pay.example.com`. Links the shopper taps to other hosts open in Custom Tabs. */
    val gatewayHosts: List<String> = DEFAULT_GATEWAY_HOSTS,
    /** Treat 3-D Secure / ACS hosts (`acs…`, `3ds…`, `…3dsecure…` labels) as gateways. */
    val threeDSHostsAreGateways: Boolean = true,
    /** The close button's accessibility label. */
    val closeLabel: String = "Close",
) {
    enum class ColorScheme { LIGHT, DARK, SYSTEM }

    /** The "Leave checkout?" dialog's text. */
    data class LeaveConfirmation @JvmOverloads constructor(
        val title: String = "Leave checkout?",
        val message: String? = "Your order has not been placed yet.",
        val leave: String = "Leave",
        val stay: String = "Stay",
    )

    internal val gateways: GatewayHosts get() = GatewayHosts(gatewayHosts, threeDSHostsAreGateways)

    companion object {
        /** Hosts whose pages stay in the sheet, besides the checkout's own origin. */
        @JvmField
        val DEFAULT_GATEWAY_HOSTS: List<String> = listOf(
            "*.razorpay.com", "*.stripe.com", "*.stripe.network", "*.paypal.com", "*.paypalobjects.com",
            "*.phonepe.com", "*.paytm.in", "*.paytm.com", "*.cashfree.com", "*.payu.in", "*.checkout.com",
        "*.klarna.com", "*.klarnaservices.com", "*.klarnacdn.net",
        )
    }
}
