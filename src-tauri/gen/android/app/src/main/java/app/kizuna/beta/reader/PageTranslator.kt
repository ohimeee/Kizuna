package app.kizuna.beta.reader

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Translates page files: a WebView nobody sees runs the app's own translator
 * (static/translate/pages.html), so it works the same on every phone. Results are kept in the cache.
 * Main thread only, apart from what WebView calls.
 */
/** A page by its place. */
class At(val chapter: Long, val page: Int, val dark: Boolean)

class PageTranslator(private val context: Context, val title: String, private val log: (String) -> Unit) {
  /** How far a page is, in percent: `high` = by High quality. */
  var onProgress: (path: String, high: Boolean, percent: Int) -> Unit = { _, _, _ -> }
  /** High quality writes several pages at once. */
  var several = false
  private val main = Handler(Looper.getMainLooper())
  /** One page at a time for Fast; High quality has as many as it's given (translate_llm.rs `SEVERAL` at once). */
  private val turns = mapOf(false to Semaphore(1), true to Semaphore(SEVERAL))
  private val starting = Mutex()
  private val folder = File(context.cacheDir, "translated-pages")
  private var web: WebView? = null
  private var pair = ""
  @Volatile private var target = ""
  private var opened = CompletableDeferred<Unit>()
  private var ready = CompletableDeferred<Unit>()
  private class Job(val file: File, val high: Boolean, val result: CompletableDeferred<ByteArray?>)
  /** Under way, by number; WebView's own thread reads the files. */
  private val jobs = ConcurrentHashMap<Int, Job>()
  private var number = 0

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private val finder = BubbleFinder(File(context.dataDir, "translate/pages/detect"))
  private val oneByOne = Dispatchers.IO.limitedParallelism(1)
  /** The bubbles of the latest pages, found or being looked for. */
  private val finds = object : LinkedHashMap<String, Deferred<String>>() {
    override fun removeEldestEntry(eldest: Map.Entry<String, Deferred<String>>) = size > KEEP_FINDS
  }
  /** Pages sent to be read before their turn. */
  private val reading = mutableSetOf<String>()

  /** As JSON for the worker; "null" has it look itself. */
  private fun find(page: File) = finds.getOrPut(page.path) {
    scope.async(oneByOne) {
      runCatching { finder.find(page) }.onFailure { log("finding bubbles: $it") }.getOrNull() ?: "null"
    }
  }

  /** Has the bubbles of pages found that come up later: most of the wait is over when it's their turn. */
  fun lookAhead(paths: List<String>, from: String, to: String, high: Boolean) {
    scope.launch {
      for (path in paths) if (path !in finds && kept(withContext(Dispatchers.IO) { File(folder, name(File(path), from, if (high) "$to+" else to)) }) == null) find(File(path))
    }
  }

  /** The file to show for the page at [path], or null when it has nothing to translate. */
  /** `high`: this page by High quality; `both`: the small translator is wanted beside it. */
  suspend fun translate(at: At, path: String, from: String, to: String, high: Boolean, both: Boolean): String? {
    kept(lasting(at, to, high))?.let { return it.ifEmpty { null } }
    val source = File(path)
    val kept = withContext(Dispatchers.IO) { File(folder, name(source, from, if (high) "$to+" else to)) }
    kept(kept)?.let {
      note(at, kept.name, to, high)
      return it.ifEmpty { null }
    }
    // Once, whoever asks, and to its end even if the chapter is left: it's most likely the next one's.
    return underWay.getOrPut(kept.path) {
      scope.async { make(source, kept, from, to, high, both).also { note(at, kept.name, to, high) } }.also { job -> job.invokeOnCompletion { main.post { underWay.remove(kept.path, job) } } }
    }.await()
  }

  private val underWay = HashMap<String, Deferred<String?>>()

  /** Which pages of a chapter are in the cache, as "page name" lines: a page's name there comes from its
   *  file, which isn't known before the page is loaded again. */
  private fun list(chapter: Long, to: String, high: Boolean, dark: Boolean) = File(context.cacheDir, "translated-lists/$chapter-$to${if (high) "-hq" else ""}${if (dark) "-dark" else ""}")
  private val noted = mutableSetOf<String>()

  private suspend fun note(at: At, name: String, to: String, high: Boolean) {
    if (!noted.add("${at.chapter} $name")) return
    withContext(Dispatchers.IO) {
      synchronized(noted) {
        val list = list(at.chapter, to, high, at.dark)
        val line = "${at.page} $name"
        if (list.isFile && line in list.readLines()) return@synchronized
        list.parentFile?.mkdirs()
        list.appendText("$line\n")
      }
    }
  }

  /** The pages of a chapter that are translated already, in the cache or for good. */
  suspend fun known(chapter: Long, pages: Int, to: String, high: Boolean, dark: Boolean): List<Int> = withContext(Dispatchers.IO) {
    val names = synchronized(noted) { list(chapter, to, high, dark).takeIf { it.isFile }?.readLines().orEmpty() }
    val cached = names.mapNotNull { l -> l.substringBefore(' ').toIntOrNull()?.takeIf { File(folder, l.substringAfter(' ')).isFile } }
    (cached + (0 until pages).filter { lasting(At(chapter, it, dark), to, high).isFile }).distinct()
  }

  private suspend fun make(source: File, kept: File, from: String, to: String, high: Boolean, both: Boolean): String? {
    return turns.getValue(high).withPermit {
      kept(kept)?.let { return@withPermit it.ifEmpty { null } }
      // Side by side: what reads the page, and High quality's model, load while the bubbles are found.
      val bubbles = find(source)
      starting.withLock { start(from, to, high || both, both) }
      val found = bubbles.await()
      val job = Job(source, high, CompletableDeferred())
      val id = ++number
      jobs[id] = job
      val bytes = try {
        web?.evaluateJavascript("translate($id, ${JSONObject.quote(source.path)}, $high, $found)", null) ?: throw ReaderException("closed")
        job.result.await()
      } finally {
        jobs.remove(id)
      }
      withContext(Dispatchers.IO) {
        folder.mkdirs()
        val part = File(folder, kept.name + ".part")
        part.writeBytes(bytes ?: ByteArray(0))
        part.renameTo(kept)
        prune()
      }
      if (bytes == null) null else kept.path
    }
  }

  /** The phone is hot enough to slow down: no more work than what's being read. */
  fun hot() = Build.VERSION.SDK_INT >= 29 && context.getSystemService(PowerManager::class.java).currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE

  /** Has a page read while High quality writes another, so that its turn is shorter. */
  fun readAhead(path: String) {
    if (web == null || !ready.isCompleted || !reading.add(path)) return
    scope.launch {
      val found = find(File(path)).await()
      val id = ++number
      val job = Job(File(path), false, CompletableDeferred())
      jobs[id] = job
      job.result.invokeOnCompletion { jobs.remove(id) }
      web?.evaluateJavascript("translate($id, ${JSONObject.quote(path)}, null, $found)", null) ?: jobs.remove(id)
    }
  }

  private suspend fun kept(f: File): String? = withContext(Dispatchers.IO) {
    if (!f.isFile) null else if (f.length() == 0L) "" else f.path
  }

  /** Where a page translated for good is kept: by its place in the chapter, so it's found with or without
   *  the chapter's download. `dark`: with dark space between the panels. Empty: nothing to translate on it. */
  private fun lasting(at: At, to: String, high: Boolean) = File(context.dataDir, "translated/${at.chapter}/${at.page}-$to${if (high) "-hq" else ""}${if (at.dark) "-dark" else ""}")

  /** Keeps a page translated just now with its chapter, out of reach of the cache's clearing up. */
  suspend fun keep(at: At, path: String, from: String, to: String, high: Boolean) = withContext(Dispatchers.IO) {
    val out = lasting(at, to, high)
    val made = File(folder, name(File(path), from, if (high) "$to+" else to))
    if (out.isFile || !made.isFile) return@withContext
    out.parentFile?.mkdirs()
    val part = File(out.path + ".part")
    made.copyTo(part, overwrite = true)
    part.renameTo(out)
  }

  private fun name(f: File, from: String, to: String): String {
    val key = "$VERSION|${f.path}|${f.length()}|$from|$to"
    return MessageDigest.getInstance("SHA-1").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
  }

  private fun prune() {
    val all = folder.listFiles() ?: return
    if (all.size > KEEP) all.sortedBy { it.lastModified() }.take(all.size - KEEP).forEach { it.delete() }
  }

  private suspend fun start(from: String, to: String, high: Boolean, both: Boolean) {
    val wanted = "$from>$to $both $high"
    if (web != null && pair == wanted && !ready.isCancelled) return ready.await()
    // The series' name: its logo on a page is left as it is.
    val plan = withContext(Dispatchers.IO) { JSONObject(ReaderNative.translatePlan(from, to, high, several)).put("title", title) }
    if (web == null) open()
    pair = wanted
    target = to
    ready = CompletableDeferred()
    opened.await()
    web?.evaluateJavascript("load($plan)", null)
    ready.await()
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun open() {
    opened = CompletableDeferred()
    web = WebView(context).apply {
      settings.javaScriptEnabled = true
      addJavascriptInterface(Host(), "host")
      webViewClient = object : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse = serve(request)
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        // Without this Android ends the whole app when the web process dies.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
          fail("Not enough memory to translate pages")
          close()
          return true
        }
      }
      loadUrl("$HOST/translate/pages.html")
    }
  }

  /** Every request is answered here: nothing goes to the network. */
  private fun serve(request: WebResourceRequest): WebResourceResponse {
    val path = request.url.path.orEmpty()
    val data = if (request.url.host != HOST.substringAfter("//")) null
    else if (path.startsWith("/page/")) jobs[path.substringAfterLast('/').toIntOrNull()]?.let { runCatching { it.file.readBytes() }.getOrNull() }
    else ReaderNative.assetOrNull(path)
    val type = when (path.substringAfterLast('.', "")) {
      "html" -> "text/html"
      "js", "mjs" -> "text/javascript"
      "wasm" -> "application/wasm"
      "json" -> "application/json"
      else -> "application/octet-stream"
    }
    return if (data == null) WebResourceResponse("text/plain", null, 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    else WebResourceResponse(type, if (type.startsWith("text/")) "utf-8" else null, ByteArrayInputStream(data))
  }

  private fun fail(why: String) {
    val e = ReaderException(why)
    opened.completeExceptionally(e)
    ready.completeExceptionally(e)
    for (j in jobs.values) j.result.completeExceptionally(e)
  }

  /** Frees its memory; the next page starts it again. */
  fun close() {
    if (pair.endsWith("true")) thread {
      ReaderNative.translateStop()
      ReaderNative.translateHold(false)
    }
    fail("closed")
    web?.destroy()
    web = null
    scope.coroutineContext.cancelChildren()
    finds.clear()
    underWay.clear()
    reading.clear()
    thread { finder.close() }
    pair = ""
  }

  private inner class Host {
    @JavascriptInterface fun loaded() { main.post { opened.complete(Unit) } }
    /** High quality takes seconds: on its own thread, or the page's script would stand still. */
    @JavascriptInterface fun high(asked: Int, page: Int, texts: String) {
      val writing = AtomicBoolean(true)
      thread {
        while (writing.get()) {
          // Its part of the whole, as in manga-worker.js `report`.
          val part = runCatching { ReaderNative.translateWritten(page) }.getOrDefault(0)
          main.post { if (writing.get()) jobs[page]?.let { onProgress(it.file.path, true, 60 + part * 33 / 100) } }
          Thread.sleep(600)
        }
      }
      thread {
        val reply = ReaderNative.translateHigh(page, texts, target, several)
        writing.set(false)
        main.post { web?.evaluateJavascript("answer($asked, $reply)", null) }
      }
    }
    @JavascriptInterface fun progress(id: Int, percent: Int) { main.post { jobs[id]?.let { onProgress(it.file.path, it.high, percent) } } }
    /** The worker reads or draws a page: High quality leaves it the processor. */
    @JavascriptInterface fun busy(on: Boolean) { runCatching { ReaderNative.translateHold(on) } }
    @JavascriptInterface fun ready() { main.post { ready.complete(Unit) } }
    @JavascriptInterface fun broken(why: String) { main.post { fail(why); close() } }
    @JavascriptInterface fun failed(id: Int, why: String) { main.post { jobs[id]?.result?.completeExceptionally(ReaderException(why)) } }
    @JavascriptInterface fun done(id: Int, page: String, ms: String) {
      val bytes = if (page.isEmpty()) null else Base64.decode(page, Base64.DEFAULT)
      main.post {
        log("page translated: $ms")
        jobs[id]?.result?.complete(bytes)
      }
    }
  }

  companion object {
    /** Pages High quality writes at once when `several` (translate_llm.rs `SEVERAL`). */
    const val SEVERAL = 4
    private const val HOST = "https://pages.kizuna.invalid"
    /** Pages kept; raise [VERSION] when the translator changes what it draws. */
    private const val KEEP = 500
    private const val VERSION = 4
    private const val KEEP_FINDS = 40
  }
}
