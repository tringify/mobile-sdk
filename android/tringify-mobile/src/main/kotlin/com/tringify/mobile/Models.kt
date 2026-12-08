package com.tringify.mobile

import org.json.JSONArray
import org.json.JSONObject

/** The app a `mobile_app` session runs in. */
data class AppContext(
    val appId: String,
    val appVersion: String? = null,
    val appBuild: String? = null,
    val osVersion: String? = android.os.Build.VERSION.RELEASE,
    val deviceModel: String? = android.os.Build.MODEL,
    val locale: String? = java.util.Locale.getDefault().toLanguageTag(),
    val timezone: String? = java.util.TimeZone.getDefault().id,
    val advertisingId: String? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("platform", "android")
        put("app_id", appId)
        putOpt("app_version", appVersion)
        putOpt("app_build", appBuild)
        putOpt("os_version", osVersion)
        putOpt("device_model", deviceModel?.take(100))
        putOpt("locale", locale)
        putOpt("timezone", timezone)
        putOpt("advertising_id", advertisingId)
    }
}

/** The consent body of `POST /sessions` and `PUT /sessions/{id}/consent`. */
data class ConsentInput(
    val given: Boolean,
    /** analytics, advertising, advertising_data, personalized_advertising, personalization */
    val purposes: List<String>,
    /** Kept only while advertising is allowed; "" removes it. */
    val advertisingId: String? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("given", given)
        put("purposes", JSONArray(purposes))
        putOpt("advertising_id", advertisingId)
    }
}

data class SessionInput(
    val country: String? = null,
    val language: String? = null,
    val landingUrl: String? = null,
    val referrer: String? = null,
    val consent: ConsentInput? = null,
    val app: AppContext,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        putOpt("country", country)
        putOpt("language", language)
        putOpt("landing_url", landingUrl)
        putOpt("referrer", referrer)
        consent?.let { put("consent", it.toJson()) }
        put("surface", "mobile_app")
        put("app", app.toJson())
    }
}

data class StoredSession(val id: String, val token: String, val expiresAt: String?)

/** An event the store accepted. Give [eventId] to Meta or Firebase as their event ID to deduplicate. */
data class AcceptedEvent(val type: String, val eventId: String, val event: JSONObject?)

data class CartItemInput(
    val productId: Long,
    val variantId: Long? = null,
    val quantity: Int = 1,
    val properties: Map<String, String>? = null,
    /** A signed line from an app surface. */
    val lineArtifact: String? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("product_id", productId)
        variantId?.let { put("variant_id", it) }
        put("quantity", quantity)
        properties?.let { put("properties", JSONObject(it)) }
        lineArtifact?.let { put("line_artifact", it) }
    }
}

/** A refusal or failure from the Shopper API. [status] is 0 when no answer came. */
class TringifyException(
    val status: Int,
    val code: String,
    message: String,
    val field: String? = null,
) : Exception(message)
