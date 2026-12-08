package com.tringify.mobile

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/**
 * Receives an app surface's results in a WebView. The surface host calls
 * `window.TringifySurface.postMessage(json)`; line artifacts go to the cart
 * (`cart.add_lines`) or a checkout session (`checkout.buy_now`). Listener
 * calls arrive on the main thread.
 *
 *     val bridge = SurfaceBridge(client, listener)
 *     bridge.attach(webView)
 *     executor.execute { val url = client.createSurfaceLaunch(appId, surfaceKey, productId)
 *                        webView.post { webView.loadUrl(url) } }
 */
class SurfaceBridge(
    private val client: TringifyClient,
    private val listener: Listener,
    private val executor: Executor = Executors.newSingleThreadExecutor(),
) {
    interface Listener {
        /** The lines were added to the cart; [cart] is `{cart, context}`. */
        fun onCartChanged(cart: JSONObject) {}
        /** Buy now: open [url] in a Custom Tab. */
        fun onCheckoutUrl(url: String) {}
        /** resize, presentation, toast, navigate, empty, scroll-into-view. */
        fun onEvent(type: String, data: JSONObject) {}
        fun onError(error: Exception) {}
    }

    companion object {
        const val INTERFACE_NAME = "TringifySurface"
        const val PROTOCOL = "tringify-surface-host/1"
    }

    private val main = Handler(Looper.getMainLooper())
    private var webView: WebView? = null

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    fun attach(webView: WebView) {
        this.webView = webView
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.addJavascriptInterface(this, INTERFACE_NAME)
    }

    fun detach() {
        webView?.removeJavascriptInterface(INTERFACE_NAME)
        webView = null
    }

    /** Called by the surface host. */
    @JavascriptInterface
    fun postMessage(json: String) {
        val message = try { JSONObject(json) } catch (e: Exception) { return }
        if (message.optString("protocol") != PROTOCOL) return
        when (message.optString("__tf")) {
            "surface-host:event" -> {
                val type = message.optString("type").ifEmpty { return }
                val data = message.optJSONObject("data") ?: JSONObject()
                main.post { listener.onEvent(type, data) }
            }
            "surface-host:line-artifacts" -> {
                val list = message.optJSONArray("line_artifacts") ?: return
                val lines = (0 until list.length()).map { i ->
                    val item = list.optJSONObject(i) ?: return
                    val token = item.optString("token").ifEmpty { return }
                    val productId = item.optLong("product_id").takeIf { it > 0 } ?: return
                    val quantity = item.optInt("quantity").takeIf { it > 0 } ?: return
                    val variantId = item.optLong("variant_id").takeIf { it > 0 }
                    CartItemInput(productId, variantId, quantity, lineArtifact = token)
                }
                if (lines.isEmpty()) return
                val buyNow = message.optString("action") == "checkout.buy_now"
                executor.execute {
                    try {
                        if (buyNow) {
                            val url = client.checkoutUrlFor(lines)
                            if (url != null) main.post { listener.onCheckoutUrl(url) }
                        } else {
                            val cart = client.addToCart(lines)
                            main.post {
                                send(JSONObject().put("__tf", "surface-host:cart-changed"))
                                listener.onCartChanged(cart)
                            }
                        }
                    } catch (e: Exception) {
                        main.post { listener.onError(e) }
                    }
                }
            }
        }
    }

    /**
     * Sends a command to the app: `surface-host:context` (with
     * `{context: {variant_id}}`), `surface-host:cart-changed` or
     * `surface-host:presentation-cancel`. Main thread.
     */
    fun send(command: JSONObject) {
        webView?.evaluateJavascript("window.tringifySurfaceHost&&window.tringifySurfaceHost.send($command);true;", null)
    }
}
