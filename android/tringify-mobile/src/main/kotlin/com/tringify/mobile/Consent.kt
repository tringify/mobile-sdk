package com.tringify.mobile

import android.content.Context
import com.google.android.gms.ads.identifier.AdvertisingIdClient

/**
 * Consent from the Android advertising ID: the advertising purposes and the
 * ID only when the shopper has not limited ad tracking (or deleted the ID).
 * Analytics and personalisation come from your own consent screen.
 */
object TrackingConsent {
    val ADVERTISING_PURPOSES = listOf("advertising", "advertising_data", "personalized_advertising")
    private const val ZERO_ID = "00000000-0000-0000-0000-000000000000"
    private val ID_RE = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    fun consent(
        limitAdTracking: Boolean,
        advertisingId: String?,
        analytics: Boolean = false,
        personalization: Boolean = false,
    ): ConsentInput {
        val purposes = mutableListOf<String>()
        if (analytics) purposes += "analytics"
        if (!limitAdTracking) purposes += ADVERTISING_PURPOSES
        if (personalization) purposes += "personalization"
        val id = advertisingId?.lowercase()?.takeIf { !limitAdTracking && it != ZERO_ID && ID_RE.matches(it) } ?: ""
        return ConsentInput(given = purposes.isNotEmpty(), purposes = purposes, advertisingId = id)
    }

    /**
     * Reads the advertising ID info (Google Play services) and returns the
     * consent. Blocking: call it off the main thread. Without Play services
     * the shopper is treated as having limited ad tracking.
     */
    fun read(context: Context, analytics: Boolean = false, personalization: Boolean = false): ConsentInput {
        val info = try {
            AdvertisingIdClient.getAdvertisingIdInfo(context.applicationContext)
        } catch (e: Exception) {
            null
        }
        val limited = info == null || info.isLimitAdTrackingEnabled
        return consent(limited, if (limited) null else info?.id, analytics, personalization)
    }
}
