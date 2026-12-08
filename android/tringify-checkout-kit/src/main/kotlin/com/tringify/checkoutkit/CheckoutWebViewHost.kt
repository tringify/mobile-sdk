package com.tringify.checkoutkit

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.lang.ref.WeakReference
import java.net.URISyntaxException

/** What the web view needs from the screen showing it. */
internal interface CheckoutHostUi {
    fun openInBrowser(uri: Uri)
    fun showPopup(webView: WebView)
    fun hidePopup(webView: WebView)
    fun onHostStateChanged()
    fun onWebViewGone()
}

/**
 * Owns the checkout WebView: loads the sheet URL, listens to the bridge and applies the
 * navigation policy. A preloaded host waits here, on the application context, without a screen.
 */
@SuppressLint("SetJavaScriptEnabled")
internal class CheckoutWebViewHost(
    appContext: Context,
    val checkoutUrl: String,
    var configuration: TringifyCheckoutConfiguration,
) {
    private val createdAt = SystemClock.elapsedRealtime()
    private val checkoutUri = Uri.parse(checkoutUrl)
    private val context = MutableContextWrapper(appContext.applicationContext)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val usesMessageListener: Boolean
    val webView: WebView = WebView(context)

    var ui: CheckoutHostUi? = null
    var lastPage: CheckoutPage? = null
        private set
    var isCompleted = false
        private set
    var hasLoaded = false
        private set
    var didFailToLoad = false
        private set
    var isDestroyed = false
        private set
    private val popups = ArrayList<WebView>()
    private val completedOrders = HashSet<String>()
    private val pending = ArrayList<CheckoutEvent>()
    private var sink: ((CheckoutEvent) -> Unit)? = null

    init {
        configure(webView, multipleWindows = true)
        usesMessageListener = installBridge()
        webView.webViewClient = MainClient()
        webView.webChromeClient = Chrome(isMain = true)
        webView.loadUrl(CheckoutUrls.sheetUrl(checkoutUrl))
    }

    fun isReusable(url: String, lifetimeMillis: Long): Boolean =
        url == checkoutUrl && !isDestroyed && !didFailToLoad && !isCompleted &&
            SystemClock.elapsedRealtime() - createdAt < lifetimeMillis

    /** Moves the WebView onto the sheet's themed Activity context (dialogs, `<select>` pop-ups). */
    fun attachContext(themed: Context) {
        context.baseContext = themed
    }

    /** Starts delivering events, first the ones that arrived while preloading. */
    fun attach(handler: (CheckoutEvent) -> Unit) {
        sink = handler
        val queued = pending.toList()
        pending.clear()
        queued.forEach(handler)
    }

    val shouldConfirmDismiss: Boolean
        get() {
            if (!configuration.confirmDismiss || isCompleted) return false
            if (popups.isNotEmpty()) return true
            val page = lastPage ?: return false
            return page == CheckoutPage.CHECKOUT || page == CheckoutPage.PAYMENT_LINK || page == CheckoutPage.PAYMENT_STATUS
        }

    val hasPopup: Boolean get() = popups.isNotEmpty()

    /** Closes the newest pop-up window, if any. */
    fun closeTopPopup(): Boolean {
        val popup = popups.lastOrNull() ?: return false
        if (popup.canGoBack()) {
            popup.goBack()
        } else {
            closePopup(popup)
        }
        return true
    }

    fun destroy() {
        if (isDestroyed) return
        isDestroyed = true
        sink = null
        ui = null
        pending.clear()
        popups.toList().forEach(::destroyWebView)
        popups.clear()
        if (usesMessageListener && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(webView, CheckoutKitBridge.JS_INTERFACE)
        } else {
            webView.removeJavascriptInterface(CheckoutKitBridge.JS_INTERFACE)
        }
        destroyWebView(webView)
        context.baseContext = context.applicationContext
    }

    // ---- Bridge -------------------------------------------------------------------------------

    /**
     * Prefers the WebView message listener: it is injected only into frames of the checkout's
     * origin and reports the frame. Older WebViews get a JavaScript interface whose messages are
     * accepted only while the main frame is on the checkout's origin.
     */
    private fun installBridge(): Boolean {
        val origin = CheckoutUrls.origin(checkoutUri) ?: return false
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, CheckoutKitBridge.JS_INTERFACE, setOf(origin)) { _, message, sourceOrigin, isMainFrame, _ ->
                val data = message.data
                if (isMainFrame && data != null && CheckoutUrls.sameOrigin(sourceOrigin, checkoutUri)) receive(data)
            }
            return true
        }
        webView.addJavascriptInterface(CheckoutJsBridge(this), CheckoutKitBridge.JS_INTERFACE)
        return false
    }

    /** From the JavaScript interface (a background thread). */
    internal fun receiveFromInterface(raw: String) {
        mainHandler.post {
            if (isDestroyed) return@post
            val current = webView.url?.let(Uri::parse) ?: return@post
            if (CheckoutUrls.sameOrigin(current, checkoutUri)) receive(raw)
        }
    }

    private fun receive(raw: String) {
        if (isDestroyed) return
        val event = CheckoutMessage.parse(raw) ?: return
        when (event) {
            is CheckoutEvent.Loaded -> lastPage = event.page
            is CheckoutEvent.Completed -> {
                if (!completedOrders.add(event.order.orderId)) return
                isCompleted = true
            }
            else -> Unit
        }
        emit(event)
    }

    private fun emit(event: CheckoutEvent) {
        if (isDestroyed) return
        val target = sink
        if (target != null) {
            target(event)
        } else if (pending.size < 32) {
            pending += event
        }
        ui?.onHostStateChanged()
    }

    // ---- Navigation policy --------------------------------------------------------------------

    private fun isTrusted(uri: Uri): Boolean =
        uri.scheme?.lowercase() == "https" &&
            (CheckoutUrls.sameOrigin(uri, checkoutUri) || configuration.gateways.contains(uri.host))

    /** True when the WebView must not load [uri] itself. */
    private fun intercept(view: WebView, uri: Uri, mainFrame: Boolean, tapped: Boolean): Boolean {
        when (val scheme = uri.scheme?.lowercase()) {
            null, "about", "data", "blob", "javascript" -> return false
            "intent" -> {
                openIntentUri(view, uri.toString())
                return true
            }
            "http", "https" -> {
                // Frames (gateway widgets, 3-D Secure iframes) load where the page puts them.
                if (!mainFrame || isTrusted(uri)) return false
                if (tapped || scheme == "http") {
                    ui?.openInBrowser(uri)
                    return true
                }
                // Redirects to 3-D Secure / bank pages, whose hosts cannot be listed.
                return false
            }
            else -> {
                openPaymentApp(uri)
                return true
            }
        }
    }

    /** `intent://…#Intent;…;end`: start it, else load its `browser_fallback_url`. */
    private fun openIntentUri(view: WebView, raw: String) {
        val intent = try {
            Intent.parseUri(raw, Intent.URI_INTENT_SCHEME)
        } catch (e: URISyntaxException) {
            emit(CheckoutEvent.Error(CheckoutError.AppNotInstalled(raw)))
            return
        }
        intent.addCategory(Intent.CATEGORY_BROWSABLE)
        intent.component = null
        intent.selector = null
        if (start(intent)) return
        val fallback = intent.getStringExtra("browser_fallback_url")
        val fallbackScheme = fallback?.let { Uri.parse(it).scheme?.lowercase() }
        if (fallback != null && (fallbackScheme == "https" || fallbackScheme == "http")) {
            view.loadUrl(fallback)
        } else {
            emit(CheckoutEvent.Error(CheckoutError.AppNotInstalled(raw)))
        }
    }

    /** `upi:`, `tez:`, `phonepe:`, `paytmmp:` and other payment app links. */
    private fun openPaymentApp(uri: Uri) {
        val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
        if (!start(intent)) emit(CheckoutEvent.Error(CheckoutError.AppNotInstalled(uri.toString())))
    }

    private fun start(intent: Intent): Boolean {
        // A preloaded checkout is still on the application context.
        if (unwrapActivity(context.baseContext) == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (e: ActivityNotFoundException) {
            false
        } catch (e: SecurityException) {
            false
        }
    }

    private inner class MainClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            intercept(view, request.url, request.isForMainFrame, request.hasGesture() && !request.isRedirect)

        override fun onPageFinished(view: WebView, url: String?) {
            if (!hasLoaded) {
                hasLoaded = true
                ui?.onHostStateChanged()
            }
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            // The hand-off has no bridge, so its error is reported here.
            val uri = request.url
            if (request.isForMainFrame && response.statusCode >= 400 &&
                CheckoutUrls.sameOrigin(uri, checkoutUri) && uri.path.orEmpty().startsWith("/cart/handoff")
            ) {
                emit(CheckoutEvent.Error(CheckoutError.PageError("page_error", response.statusCode)))
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            if (!hasLoaded) didFailToLoad = true
            emit(CheckoutEvent.Error(CheckoutError.Network(error.errorCode, error.description.toString())))
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (!isDestroyed) {
                emit(CheckoutEvent.Error(CheckoutError.Network(WebViewClient.ERROR_UNKNOWN, "The checkout page stopped.")))
                ui?.onWebViewGone()
            }
            return true
        }
    }

    // ---- Pop-up windows -----------------------------------------------------------------------

    private inner class Chrome(private val isMain: Boolean) : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isMain || ui == null || isDestroyed) return false
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            val popup = WebView(view.context)
            configure(popup, multipleWindows = false)
            popup.webViewClient = PopupClient(popup)
            popup.webChromeClient = Chrome(isMain = false)
            popups += popup
            transport.webView = popup
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView) {
            if (window !== webView) closePopup(window)
        }
    }

    /** Shows the window in the sheet once its first URL is a gateway or the checkout's origin. */
    private inner class PopupClient(private val popup: WebView) : WebViewClient() {
        private var decided = false

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!decided && request.isForMainFrame && decide(request.url)) return true
            return intercept(view, request.url, request.isForMainFrame, request.hasGesture() && !request.isRedirect)
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            if (!decided && url != null && url != "about:blank") decide(Uri.parse(url))
        }

        /** True when the window was closed instead. */
        private fun decide(uri: Uri): Boolean {
            decided = true
            when (uri.scheme?.lowercase()) {
                "https", "http" -> {
                    if (isTrusted(uri)) {
                        ui?.showPopup(popup)
                        return false
                    }
                    closePopup(popup)
                    ui?.openInBrowser(uri)
                }
                "intent" -> {
                    closePopup(popup)
                    openIntentUri(webView, uri.toString())
                }
                else -> {
                    closePopup(popup)
                    openPaymentApp(uri)
                }
            }
            return true
        }
    }

    private fun closePopup(popup: WebView) {
        if (!popups.remove(popup)) return
        ui?.hidePopup(popup)
        ui?.onHostStateChanged()
        mainHandler.post { destroyWebView(popup) }
    }

    private fun configure(view: WebView, multipleWindows: Boolean) {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(multipleWindows)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            // Gateway widgets and 3-D Secure frames keep their own sessions.
            setAcceptThirdPartyCookies(view, true)
        }
    }

    private fun destroyWebView(view: WebView) {
        view.stopLoading()
        (view.parent as? ViewGroup)?.removeView(view)
        view.webChromeClient = null
        view.destroy()
    }

    private fun unwrapActivity(context: Context): Activity? {
        var current: Context? = context
        while (current is android.content.ContextWrapper) {
            if (current is Activity) return current
            current = current.baseContext
        }
        return null
    }
}

/** The JavaScript interface the page posts to on WebViews without the message listener feature. */
internal class CheckoutJsBridge(host: CheckoutWebViewHost) {
    private val host = WeakReference(host)

    @JavascriptInterface
    fun postMessage(message: String) {
        host.get()?.receiveFromInterface(message)
    }
}
