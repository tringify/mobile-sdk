package com.tringify.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant

/**
 * A Shopper API client for one store and one shopper. Every call is
 * blocking: run it off the main thread (an executor or a coroutine on
 * Dispatchers.IO).
 */
class TringifyClient(
    storeDomain: String,
    private val shopKey: String,
    private val store: SessionStore = MemorySessionStore(),
) {
    val storeDomain: String = storeDomain.lowercase().removePrefix("https://").removePrefix("http://").trimEnd('/')
    val baseUrl: String = "https://${this.storeDomain}/api/shop/$API_VERSION"
    private val storageKey = "tringify.shop.session:${this.storeDomain}"
    private val lock = Any()
    @Volatile private var pendingLanding: Pair<String, String?>? = null

    companion object {
        const val API_VERSION = "2026-11"
        const val SESSION_REQUIRED = "SHOP_API_SESSION_REQUIRED"
    }

    // ---- Session ----------------------------------------------------------

    /** The stored session, if it has not expired. */
    fun storedSession(): StoredSession? = synchronized(lock) {
        val raw = store.load(storageKey) ?: return null
        val json = try { JSONObject(raw) } catch (e: Exception) { return null }
        val session = StoredSession(json.optString("id"), json.optString("token"), json.optString("expires_at").ifEmpty { null })
        val expired = session.expiresAt?.let { runCatching { Instant.parse(it).isBefore(Instant.now()) }.getOrDefault(false) } ?: false
        if (session.token.isEmpty() || expired) {
            store.remove(storageKey)
            return null
        }
        session
    }

    private fun keep(session: StoredSession?) = synchronized(lock) {
        if (session == null) {
            store.remove(storageKey)
        } else {
            store.save(storageKey, JSONObject().put("id", session.id).put("token", session.token).putOpt("expires_at", session.expiresAt).toString())
        }
    }

    fun clearSession() = keep(null)

    /** `POST /sessions`: starts a session and keeps its token. A pending landing URL is sent with it. */
    fun createSession(input: SessionInput): JSONObject {
        val pending = pendingLanding
        val body = input.toJson()
        if (input.landingUrl == null && pending != null) {
            body.put("landing_url", pending.first)
            if (input.referrer == null) body.putOpt("referrer", pending.second)
        }
        val answer = request("POST", "/sessions", body, withSession = false)
        pendingLanding = null
        val session = answer.getJSONObject("session")
        keep(StoredSession(session.getString("id"), session.getString("token"), session.optString("expires_at").ifEmpty { null }))
        return answer
    }

    /** `PUT /sessions/{id}/consent`. */
    fun updateConsent(consent: ConsentInput): JSONObject {
        val session = storedSession() ?: throw noSession()
        return request("PUT", "/sessions/${session.id}/consent", consent.toJson())
    }

    /**
     * Handles a link the app was opened with. A new session starts a new
     * guest cart, so by default one is started only when there is none;
     * otherwise the link goes with the next session.
     */
    fun handleOpenUrl(link: DeepLink, input: SessionInput, referrer: String? = null, alwaysStartSession: Boolean = false) {
        if (alwaysStartSession || storedSession() == null) {
            createSession(input.copy(landingUrl = link.landingUrl, referrer = referrer))
        } else {
            pendingLanding = link.landingUrl to referrer
        }
    }

    // ---- Events -----------------------------------------------------------

    /** `POST /events` (at most 20). Each [AcceptedEvent.eventId] is the ID to give Meta or Firebase. */
    fun track(events: List<JSONObject>): List<AcceptedEvent> {
        val answer = request("POST", "/events", JSONObject().put("events", JSONArray(events.take(20))))
        val list = answer.optJSONArray("events") ?: JSONArray()
        return (0 until list.length()).map {
            val item = list.getJSONObject(it)
            AcceptedEvent(item.optString("type"), item.getString("event_id"), item.optJSONObject("event"))
        }
    }

    fun event(type: String, url: String?, payload: JSONObject): JSONObject =
        JSONObject().put("type", type).putOpt("url", url).put("payload", payload)

    fun trackPageView(url: String, pageType: String = "page", slug: String? = null): AcceptedEvent? =
        track(listOf(event("page_view", url, JSONObject().put("page_type", pageType).putOpt("slug", slug)))).firstOrNull()

    fun trackProductView(productId: Long, variantId: Long? = null, url: String? = null): AcceptedEvent? =
        track(listOf(event("product_viewed", url, JSONObject().put("product_id", productId).putOpt("variant_id", variantId)))).firstOrNull()

    fun trackSearch(query: String, resultsTotal: Int? = null, url: String? = null): AcceptedEvent? =
        track(listOf(event("search", url, JSONObject().put("query", query).putOpt("results_total", resultsTotal)))).firstOrNull()

    // ---- Cart and checkout ------------------------------------------------

    /** `GET /cart`: `{cart, context}`. */
    fun cart(): JSONObject = request("GET", "/cart", null)

    /** `POST /cart/items`. One refused item adds nothing. */
    fun addToCart(items: List<CartItemInput>): JSONObject =
        request("POST", "/cart/items", JSONObject().put("items", JSONArray(items.map { it.toJson() })))

    /** `POST /cart/checkout`: open the returned URL in a Custom Tab. */
    fun checkoutUrl(email: String? = null, discountCode: String? = null): String? {
        val answer = request("POST", "/cart/checkout", JSONObject().putOpt("email", email).putOpt("discount_code", discountCode))
        return answer.getJSONObject("checkout_session").optString("checkout_url").ifEmpty { null }
    }

    /** `POST /checkout-sessions` with these lines (an app surface's buy now); returns its checkout URL. */
    fun checkoutUrlFor(lines: List<CartItemInput>): String? {
        val answer = request("POST", "/checkout-sessions", JSONObject().put("lines", JSONArray(lines.map { it.toJson() })))
        return answer.getJSONObject("checkout_session").optString("checkout_url").ifEmpty { null }
    }

    // ---- App surfaces -----------------------------------------------------

    /** `POST /surface-launches`: the URL to load in a WebView with [SurfaceBridge]. */
    fun createSurfaceLaunch(appId: String, surfaceKey: String, productId: Long, variantId: Long? = null): String {
        val body = JSONObject().put("app_id", appId).put("surface_key", surfaceKey).put("product_id", productId).putOpt("variant_id", variantId)
        return request("POST", "/surface-launches", body).getString("url")
    }

    // ---- Transport --------------------------------------------------------

    private fun noSession() = TringifyException(401, SESSION_REQUIRED, "Start a shopper session first.")

    /** Sends any Shopper API request; [path] starts with "/". */
    fun request(method: String, path: String, body: JSONObject?, withSession: Boolean = true): JSONObject {
        val connection = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Tringify-Shop-Key", shopKey)
            if (withSession) storedSession()?.let { setRequestProperty("Tringify-Shop-Session", it.token) }
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            if (status >= 400) {
                val error = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                val code = error?.optString("code")?.ifEmpty { null } ?: "HTTP_$status"
                if (code == SESSION_REQUIRED && withSession) clearSession()
                throw TringifyException(status, code, error?.optString("message") ?: "The Shopper API answered $status.", error?.optString("field")?.ifEmpty { null })
            }
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        } catch (e: IOException) {
            throw TringifyException(0, "NETWORK_ERROR", e.message ?: "The request failed.")
        } finally {
            connection.disconnect()
        }
    }
}
