package com.tringify.mobile

import android.net.Uri

/**
 * A link the app was opened with (App Link or custom scheme), read the way
 * the store reads a landing URL.
 */
class DeepLink private constructor(
    /** The link as received. */
    val uri: Uri,
    val isCustomScheme: Boolean,
    /** The https URL on the store to send as `landing_url`. */
    val landingUrl: String,
    val path: String,
    /** UTM tags by name; utm_source and utm_medium lower-cased. */
    val utm: Map<String, String>,
    /** Click IDs by the name the store records (gclid, fbclid, sccid…). */
    val clickIds: Map<String, String>,
    /** gad_source, gad_campaignid. */
    val campaignMetadata: Map<String, String>,
) {
    val hasAttribution: Boolean get() = utm.isNotEmpty() || clickIds.isNotEmpty() || campaignMetadata.isNotEmpty()

    companion object {
        /** Click IDs the store records, with the other spellings it accepts. */
        val CLICK_ID_PARAMETERS: List<Pair<String, List<String>>> = listOf(
            "gclid" to listOf(), "dclid" to listOf(), "wbraid" to listOf(), "gbraid" to listOf(),
            "srsltid" to listOf(), "msclkid" to listOf(), "fbclid" to listOf(), "ttclid" to listOf(),
            "sccid" to listOf("ScCid"), "li_fat_id" to listOf(), "twclid" to listOf(), "epik" to listOf(),
            "rdt_cid" to listOf(), "yclid" to listOf(), "nclid" to listOf(), "ef_id" to listOf(),
            "tblci" to listOf(), "ob_click_id" to listOf("OutbrainClickId"), "irclickid" to listOf(),
            "awc" to listOf(), "clickref" to listOf(), "tduid" to listOf(),
        )
        val CAMPAIGN_PARAMETERS: List<Pair<String, List<String>>> = listOf(
            "gad_source" to listOf("gad"), "gad_campaignid" to listOf(),
        )
        val UTM_PARAMETERS = listOf(
            "utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content",
            "utm_source_platform", "utm_creative_format", "utm_marketing_tactic",
        )

        /**
         * Parses [uri]. `myapp://products/x?utm_source=y` becomes
         * `https://<storeDomain>/products/x?utm_source=y`; an https link stays
         * as it is. [mapPath] turns an app route into the store page it stands for.
         */
        fun parse(uri: Uri, storeDomain: String, mapPath: ((String) -> String)? = null): DeepLink? {
            val scheme = uri.scheme?.lowercase() ?: return null
            val web = scheme == "http" || scheme == "https"
            val query = uri.encodedQuery?.let { "?$it" } ?: ""
            val landing: String
            val path: String
            if (web) {
                val host = uri.host?.takeIf { it.isNotEmpty() } ?: return null
                path = uri.encodedPath?.takeIf { it.isNotEmpty() } ?: "/"
                landing = "https://$host$path$query"
            } else {
                var p = (uri.authority?.let { "/$it" } ?: "") + (uri.encodedPath ?: "")
                if (uri.isOpaque) p = "/" + (uri.encodedSchemeSpecificPart ?: "").substringBefore('?')
                if (!p.startsWith("/")) p = "/$p"
                p = p.replace(Regex("/{2,}"), "/")
                if (mapPath != null) p = mapPath(p).let { if (it.startsWith("/")) it else "/$it" }
                path = p
                landing = "https://${storeDomain.lowercase()}$p$query"
            }
            val first = mutableMapOf<String, String>()
            val parsed = Uri.parse(landing)
            for (name in parsed.queryParameterNames) {
                parsed.getQueryParameter(name)?.trim()?.take(512)?.let { first[name] = it }
            }
            val utm = UTM_PARAMETERS.mapNotNull { key ->
                val value = first[key]?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                key to if (key == "utm_source" || key == "utm_medium") value.lowercase() else value
            }.toMap()
            fun read(list: List<Pair<String, List<String>>>) = list.mapNotNull { (key, aliases) ->
                (listOf(key) + aliases).firstNotNullOfOrNull { first[it]?.takeIf { v -> v.isNotEmpty() } }?.let { key to it }
            }.toMap()
            return DeepLink(uri, !web, landing, path, utm, read(CLICK_ID_PARAMETERS), read(CAMPAIGN_PARAMETERS))
        }
    }
}
