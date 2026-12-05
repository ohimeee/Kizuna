package app.kizuna.mihon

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
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.protobuf.ProtoBuf
import nl.adaptivity.xmlutil.serialization.XML
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.InjektScope
import uy.kohesive.injekt.api.addSingleton
import uy.kohesive.injekt.api.addSingletonFactory
import uy.kohesive.injekt.registry.default.DefaultRegistrar
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Mihon extension APKs loaded in-process, the way Mihon's ExtensionLoader does it: the APK in
 * app-private storage, read-only, a child-first class loader whose parent is the app's, so the
 * extension links against the eu.kanade.tachiyomi classes bundled here. No JVM, no engine download.
 */
object MihonExtensions {
    @Volatile private var injektReady = false
    @Volatile private var registry: ExtensionRegistry? = null

    @Synchronized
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

    /** The installed extensions, loaded on first use (shared by the UI plugin and background work). */
    @Synchronized
    fun registry(context: Context): ExtensionRegistry {
        registry?.let { return it }
        val app = context.applicationContext as Application
        initInjekt(app)
        val r = ExtensionRegistry(app, File(app.filesDir, "mihon/extensions"))
        r.loadAll().forEach { Log.w(TAG, "not loaded: $it") }
        registry = r
        return r
    }

    const val TAG = "KizunaMihon"
}

private const val EXTENSION_FEATURE = "tachiyomi.extension"
private const val METADATA_SOURCE_CLASS = "tachiyomi.extension.class"
private const val METADATA_NSFW = "tachiyomi.extension.nsfw"
private const val METADATA_CONTENT_WARNING = "tachiyomix.contentWarning"
private const val LIB_VERSION_MIN = 1.4
private const val LIB_VERSION_MAX = 1.6

/** Same shape as the desktop ext-host's (src-tauri/src/manga/mod.rs `InstalledExtension`). */
@Serializable
data class ExtensionInfo(
    val pkgName: String,
    val name: String,
    val versionName: String,
    val versionCode: Int,
    val lang: String,
    val nsfw: Boolean,
    val signatureHash: String?,
    val sources: List<SourceInfo>,
)

@Serializable
data class SourceInfo(
    /** Sent as a string: source ids are 64-bit and lose precision as JS numbers. */
    val id: String,
    val name: String,
    val lang: String,
    val supportsLatest: Boolean,
    val baseUrl: String?,
    val pkgName: String,
)

/** Installed extensions: `<root>/<pkg>.apk`, loaded at startup. */
class ExtensionRegistry(private val context: Context, private val root: File) {
    val extensions = ConcurrentHashMap<String, ExtensionInfo>()
    val sources = ConcurrentHashMap<Long, Source>()

    init {
        root.mkdirs()
    }

    /** Loads every installed extension. Failures are reported, not fatal. */
    fun loadAll(): List<String> = root.listFiles { f -> f.extension == "apk" }.orEmpty().mapNotNull { apk ->
        runCatching { load(apk) }.exceptionOrNull()?.let { "${apk.nameWithoutExtension}: ${it.message}" }
    }

    /** Installs (or updates) an extension from a downloaded APK. The input file is not kept. */
    @Synchronized
    fun install(download: File): ExtensionInfo {
        val pkg = packageInfo(download).packageName
        unload(pkg)
        val apk = File(root, "$pkg.apk")
        if (apk.exists()) {
            apk.setWritable(true)
            apk.delete()
        }
        download.copyTo(apk)
        return try {
            load(apk)
        } catch (e: Throwable) {
            apk.setWritable(true)
            apk.delete()
            throw e
        }
    }

    @Synchronized
    fun uninstall(pkg: String) {
        unload(pkg)
        File(root, "$pkg.apk").apply { setWritable(true); delete() }
    }

    private fun unload(pkg: String) {
        extensions.remove(pkg)?.sources?.forEach { sources.remove(it.id.toLong()) }
    }

    @Suppress("DEPRECATION")
    private fun packageInfo(apk: File): PackageInfo {
        val flags = PackageManager.GET_CONFIGURATIONS or PackageManager.GET_META_DATA or
            (if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)
        val info = context.packageManager.getPackageArchiveInfo(apk.absolutePath, flags)
            ?: error("This file is not an Android package")
        info.applicationInfo!!.apply { sourceDir = apk.absolutePath; publicSourceDir = apk.absolutePath }
        return info
    }

    private fun load(apk: File): ExtensionInfo {
        apk.setReadOnly() // Android 14+ refuses to load writable dex files
        val info = packageInfo(apk)
        val pkg = info.packageName
        require(info.reqFeatures.orEmpty().any { it.name == EXTENSION_FEATURE }) { "This file is not a Tachiyomi/Mihon extension" }
        val versionName = info.versionName ?: error("No version in the extension")
        val lib = versionName.substringBeforeLast('.').toDouble()
        require(lib in LIB_VERSION_MIN..LIB_VERSION_MAX) {
            "Extension lib $lib is not supported (only $LIB_VERSION_MIN to $LIB_VERSION_MAX)"
        }
        val appInfo = info.applicationInfo!!
        val meta = appInfo.metaData ?: error("No extension metadata")
        val classNames = requireNotNull(meta.getString(METADATA_SOURCE_CLASS)) { "No extension class in the manifest" }
            .split(";").map { it.trim() }.filter { it.isNotEmpty() }
            .map { if (it.startsWith(".")) pkg + it else it }
        @Suppress("DEPRECATION")
        val nsfw = (meta.get(METADATA_CONTENT_WARNING) ?: meta.get(METADATA_NSFW))?.toString()?.toIntOrNull() == 1
        val loader = if (Build.VERSION.SDK_INT >= 27) {
            DelegateLastClassLoader(apk.absolutePath, null, context.classLoader)
        } else {
            PathClassLoader(apk.absolutePath, null, context.classLoader)
        }
        val loaded = classNames.flatMap { cls ->
            when (val obj = Class.forName(cls, false, loader).getDeclaredConstructor().newInstance()) {
                is Source -> listOf(obj)
                is SourceFactory -> obj.createSources()
                else -> error("Unknown source class type ${obj.javaClass}")
            }
        }
        val infos = loaded.map { s ->
            sources[s.id] = s
            SourceInfo(s.id.toString(), s.name, s.lang, s.supportsLatest, (s as? HttpSource)?.baseUrl, pkg)
        }
        val langs = infos.map { it.lang }.toSet()
        val ext = ExtensionInfo(
            pkgName = pkg,
            name = appInfo.loadLabel(context.packageManager).toString().removePrefix("Tachiyomi: "),
            versionName = versionName,
            versionCode = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode.toInt() else @Suppress("DEPRECATION") info.versionCode,
            lang = if (langs.size == 1) langs.first() else "all",
            nsfw = nsfw,
            signatureHash = signatureHash(info),
            sources = infos,
        )
        extensions[pkg] = ext
        return ext
    }

    @Suppress("DEPRECATION")
    private fun signatureHash(info: PackageInfo): String? {
        val sig = if (Build.VERSION.SDK_INT >= 28) {
            info.signingInfo?.apkContentsSigners?.firstOrNull()
        } else {
            info.signatures?.firstOrNull()
        } ?: return null
        return MessageDigest.getInstance("SHA-256").digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
