package com.tringify.mobile

import android.content.Context

/** Where the shopper session token is kept between launches. */
interface SessionStore {
    fun load(key: String): String?
    fun save(key: String, value: String)
    fun remove(key: String)
}

/** Keeps the token in the app's private SharedPreferences. */
class SharedPreferencesSessionStore(context: Context, name: String = "tringify_mobile") : SessionStore {
    private val prefs = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun load(key: String): String? = prefs.getString(key, null)
    override fun save(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }
    override fun remove(key: String) {
        prefs.edit().remove(key).apply()
    }
}

/** Keeps the token in memory only. */
class MemorySessionStore : SessionStore {
    private val values = java.util.concurrent.ConcurrentHashMap<String, String>()

    override fun load(key: String): String? = values[key]
    override fun save(key: String, value: String) {
        values[key] = value
    }
    override fun remove(key: String) {
        values.remove(key)
    }
}
