package app.kizuna.beta.mihon

import android.app.Application
import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import dalvik.system.DelegateLastClassLoader
import dalvik.system.PathClassLoader
import eu.kanade.tachiyomi.network.JavaScriptEngine
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.protobuf.ProtoBuf
import nl.adaptivity.xmlutil.serialization.XML
import okhttp3.OkHttpClient
import okhttp3.Request
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.InjektScope
import uy.kohesive.injekt.api.addSingleton
import uy.kohesive.injekt.api.addSingletonFactory
import uy.kohesive.injekt.registry.default.DefaultRegistrar
import java.io.File

/**
 * Mihon extension APKs loaded in-process, the way Mihon's ExtensionLoader does it (APK in
 * app-private storage, read-only, child-first class loader whose parent is the app's, so the
 * extension links against the eu.kanade.tachiyomi classes bundled here). No JVM, no engine download.
 */
object MihonExtensions {
    private const val TAG = "KizunaMihon"
    private const val LIB_MIN = 1.4
    private const val LIB_MAX = 1.6
    private var injektReady = false

    fun initInjekt(app: Application) {
        if (injektReady) return
        Injekt = InjektScope(DefaultRegistrar())
        Injekt.addSingleton<Application>(app)
        Injekt.addSingleton<Context>(app)
        Injekt.addSingletonFactory { NetworkHelper(app) }
        Injekt.addSingletonFactory { JavaScriptEngine(app) }
        Injekt.addSingletonFactory { Json { ignoreUnknownKeys = true; explicitNulls = false } }
        Injekt.addSingletonFactory<ProtoBuf> { ProtoBuf }
        Injekt.addSingletonFactory { XML { } }
        injektReady = true
    }

    /** Loads an installed extension APK file and returns its sources. */
    fun load(context: Context, apk: File): List<Source> {
        apk.setReadOnly() // Android 14+ refuses to load writable dex files
        val pm = context.packageManager
        @Suppress("DEPRECATION")
        val info: PackageInfo = pm.getPackageArchiveInfo(
            apk.absolutePath,
            PackageManager.GET_CONFIGURATIONS or PackageManager.GET_META_DATA or PackageManager.GET_SIGNATURES,
        ) ?: error("not an APK: $apk")
        val appInfo = info.applicationInfo!!.apply { sourceDir = apk.absolutePath; publicSourceDir = apk.absolutePath }
        val lib = info.versionName!!.substringBeforeLast('.').toDouble()
        require(lib in LIB_MIN..LIB_MAX) { "unsupported extension lib $lib" }
        val meta = appInfo.metaData ?: error("no metadata")
        val loader = if (Build.VERSION.SDK_INT >= 27) {
            DelegateLastClassLoader(apk.absolutePath, null, context.classLoader)
        } else {
            PathClassLoader(apk.absolutePath, null, context.classLoader)
        }
        val classes = meta.getString("tachiyomi.extension.class")!!.split(";").map {
            val name = it.trim()
            if (name.startsWith(".")) info.packageName + name else name
        }
        return classes.flatMap { cls ->
            when (val obj = Class.forName(cls, false, loader).getDeclaredConstructor().newInstance()) {
                is Source -> listOf(obj)
                is SourceFactory -> obj.createSources()
                else -> error("unknown source class $cls")
            }
        }
    }

    /** Whole chain for one extension from a repo, logged under [TAG]. */
    fun runChain(app: Application, repo: String, name: String) {
        val t0 = System.currentTimeMillis()
        fun log(msg: String) = Log.i(TAG, "[$name] +${System.currentTimeMillis() - t0}ms $msg")
        try {
            initInjekt(app)
            val http = OkHttpClient()
            fun fetch(url: String) = http.newCall(Request.Builder().url(url).build()).execute().body.string()
            // v2 repos (Keiyoushi since 2026): index.json = {extensionList: {extensions: [...]}} with
            // direct resources.apkUrl; v1: index.min.json array, APKs at <repo>/apk/<apk>.
            val v2 = runCatching { Json.parseToJsonElement(fetch("$repo/index.json")).jsonObject["extensionList"] }.onFailure { Log.w(TAG, "no v2 index", it) }.getOrNull()
            val (count, apkUrl) = if (v2 != null) {
                val list = v2.jsonObject["extensions"]!!.jsonArray
                val ext = list.first { it.jsonObject["name"]!!.jsonPrimitive.content == name }.jsonObject
                list.size to ext["resources"]!!.jsonObject["apkUrl"]!!.jsonPrimitive.content
            } else {
                val list = Json.parseToJsonElement(fetch("$repo/index.min.json")).jsonArray
                val ext = list.first { it.jsonObject["name"]!!.jsonPrimitive.content == name }.jsonObject
                list.size to "$repo/apk/${ext["apk"]!!.jsonPrimitive.content}"
            }
            log("repo index: $count extensions (${if (v2 != null) "v2" else "v1"})")
            val apkName = apkUrl.substringAfterLast('/')
            val dir = File(app.filesDir, "exts").apply { mkdirs() }
            val apk = File(dir, apkName)
            if (apk.exists()) { apk.setWritable(true); apk.delete() }
            http.newCall(Request.Builder().url(apkUrl).build()).execute().body.byteStream().use { input ->
                apk.outputStream().use { input.copyTo(it) }
            }
            log("downloaded $apkName (${apk.length() / 1024} KB)")
            val sources = load(app, apk)
            log("loaded: ${sources.joinToString { "${it.name} [${it.lang}] id=${it.id}" }}")
            val src = sources.first() as CatalogueSource
            runBlocking {
                val popular = src.getPopularManga(1)
                log("popular: ${popular.mangas.size} titles, next=${popular.hasNextPage}; first: ${popular.mangas.take(3).joinToString { it.title }}")
                val manga = popular.mangas.first()
                val update = src.getMangaUpdate(manga, emptyList(), fetchDetails = true, fetchChapters = true)
                val details = update.manga
                log("details: author=${details.author} status=${details.status} genre=${details.genre?.take(60)}")
                val chapters = update.chapters
                log("chapters: ${chapters.size}; newest: ${chapters.firstOrNull()?.name}")
                val pages = src.getPageList(chapters.first())
                log("pages: ${pages.size}")
                val hs = src as HttpSource
                val p = pages.first()
                val url = p.imageUrl ?: hs.getImageUrl(p)
                p.imageUrl = url
                val img = hs.getImage(p)
                log("first image: HTTP ${img.code} ${img.header("Content-Type")} ${img.body.bytes().size / 1024} KB")
            }
            log("DONE")
        } catch (e: Throwable) {
            Log.e(TAG, "chain failed", e)
        }
    }
}
