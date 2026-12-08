package com.tringify.checkoutkit

import android.net.Uri

object CheckoutUrls {
    /** The URL the sheet loads: the checkout URL with `checkout_kit=1` in its query. */
    @JvmStatic
    fun sheetUrl(checkoutUrl: String): String {
        val uri = Uri.parse(checkoutUrl)
        val name = CheckoutKitBridge.QUERY_PARAMETER
        val kept = uri.encodedQuery
            ?.split('&')
            ?.filter { it.isNotEmpty() && it != name && !it.startsWith("$name=") }
            .orEmpty()
        return uri.buildUpon().encodedQuery((kept + "$name=1").joinToString("&")).build().toString()
    }

    /** `https://host[:port]`, or null when the URL is not https. */
    internal fun origin(uri: Uri): String? {
        if (uri.scheme?.lowercase() != "https") return null
        val host = uri.host?.lowercase() ?: return null
        val port = uri.port
        return if (port == -1 || port == 443) "https://$host" else "https://$host:$port"
    }

    internal fun sameOrigin(a: Uri, b: Uri): Boolean {
        val origin = origin(a) ?: return false
        return origin == origin(b)
    }
}

/** Hosts of payment gateways whose pages stay inside the sheet. */
internal class GatewayHosts(patterns: List<String>, private val threeDSHosts: Boolean) {
    private val patterns = patterns.map { it.lowercase() }

    /**
     * `*.example.com` matches example.com and every subdomain; other patterns match exactly.
     * 3-D Secure and ACS hosts (a label starting with `acs` or `3ds`, or containing `3dsecure`) match too.
     */
    fun contains(rawHost: String?): Boolean {
        val host = rawHost?.lowercase()?.takeIf { it.isNotEmpty() } ?: return false
        for (pattern in patterns) {
            if (pattern.startsWith("*.")) {
                val base = pattern.substring(2)
                if (host == base || host.endsWith(".$base")) return true
            } else if (host == pattern) {
                return true
            }
        }
        if (!threeDSHosts) return false
        return host.split('.').dropLast(1).any { it.startsWith("acs") || it.startsWith("3ds") || it.contains("3dsecure") }
    }
}
