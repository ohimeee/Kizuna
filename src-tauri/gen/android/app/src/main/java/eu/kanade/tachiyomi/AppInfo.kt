package eu.kanade.tachiyomi

import app.kizuna.beta.BuildConfig

/** Read by some extensions (extensions-lib API). */
@Suppress("UNUSED")
object AppInfo {
    fun getVersionCode(): Int = BuildConfig.VERSION_CODE
    fun getVersionName(): String = BuildConfig.VERSION_NAME
    fun getSupportedImageMimeTypes(): List<String> =
        listOf("image/avif", "image/gif", "image/heif", "image/jpeg", "image/jxl", "image/png", "image/webp")
}
