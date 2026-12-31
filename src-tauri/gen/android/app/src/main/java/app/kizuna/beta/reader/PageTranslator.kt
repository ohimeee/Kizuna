package app.kizuna.beta.reader

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Translates page files: a WebView nobody sees runs the app's own translator
 * (static/translate/pages.html), so it works the same on every phone. Results are kept in the cache.
 * Main thread only, apart from what WebView calls.
 */
class PageTranslator(private val context: Context, private val title: String, private val log: (String) -> Unit) {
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

  /** The file to show for the page at [path], or null when it has nothing to translate. */
  /** `high`: this page by High quality; `both`: the small translator is wanted beside it. */
  suspend fun translate(path: String, from: String, to: String, high: Boolean, both: Boolean): String? {
    val source = File(path)
    val kept = withContext(Dispatchers.IO) { File(folder, name(source, from, if (high) "$to+" else to)) }
    kept(kept)?.let { return it.ifEmpty { null } }
    return turns.getValue(high).withPermit {
      kept(kept)?.let { return it.ifEmpty { null } } // the page ahead was this one
      starting.withLock { start(from, to, high || both, both) }
      val job = Job(source, high, CompletableDeferred())
      val id = ++number
      jobs[id] = job
      val bytes = try {
        web?.evaluateJavascript("translate($id, ${JSONObject.quote(source.path)}, $high)", null) ?: throw ReaderException("closed")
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

  /** Has a page read while High quality writes another, so that its turn is shorter. */
  fun readAhead(path: String) {
    if (web == null || !ready.isCompleted) return
    val id = ++number
    val job = Job(File(path), false, CompletableDeferred())
    jobs[id] = job
    job.result.invokeOnCompletion { jobs.remove(id) }
    web?.evaluateJavascript("translate($id, ${JSONObject.quote(path)}, null)", null)
  }

  private suspend fun kept(f: File): String? = withContext(Dispatchers.IO) {
    if (!f.isFile) null else if (f.length() == 0L) "" else f.path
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
    val plan = withContext(Dispatchers.IO) { JSONObject(ReaderNative.translatePlan(from, to, high)).put("title", title) }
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
    if (pair.endsWith("true")) thread { ReaderNative.translateStop() }
    fail("closed")
    web?.destroy()
    web = null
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
    private const val KEEP = 300
    private const val VERSION = 1
  }
}
