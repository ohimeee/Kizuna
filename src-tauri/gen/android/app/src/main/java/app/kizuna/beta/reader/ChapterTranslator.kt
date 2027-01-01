package app.kizuna.beta.reader

import android.os.Build
import android.os.PowerManager
import android.util.Log
import app.kizuna.beta.LibraryUpdateJob
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Translates whole manga chapters for the translation queue (src/lib/translations.svelte.ts), without the
 * reader. Pages are kept under `translated/<chapter id>` and [PageTranslator] finds them there.
 */
object ChapterTranslator {
  private var translator: PageTranslator? = null // main thread
  @Volatile private var stopped = false

  /** From Rust, on a thread of its own: blocks until the chapter is through. `{chapterId, from, to, high,
   *  several, dark, title}`, or `{stop, close}`. Answers `{}`, `{stopped}` or `{error}`. */
  @JvmStatic
  fun run(ask: String): String {
    val o = JSONObject(ask)
    if (o.optBoolean("stop")) {
      stopped = true
      if (o.optBoolean("close")) runBlocking { withContext(Dispatchers.Main) { translator?.close(); translator = null } }
      return "{}"
    }
    if (o.optBoolean("phone")) return phone()
    stopped = false
    return try {
      runBlocking { withContext(Dispatchers.Main) { chapter(o) } }
      "{}"
    } catch (_: CancellationException) {
      JSONObject().put("stopped", true).toString()
    } catch (e: Exception) {
      Log.w("Kizuna", "translating a chapter", e)
      JSONObject().put("error", e.message ?: e.toString()).toString()
    }
  }

  /** Free space in bytes, and whether the phone is hot enough to slow down. */
  private fun phone(): String {
    val context = LibraryUpdateJob.appContext ?: return "{}"
    val hot = Build.VERSION.SDK_INT >= 29 && context.getSystemService(PowerManager::class.java).currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
    return JSONObject().put("free", context.dataDir.usableSpace).put("hot", hot).toString()
  }

  private suspend fun chapter(o: JSONObject) {
    val context = LibraryUpdateJob.appContext ?: throw ReaderException("the app isn't ready")
    val id = o.getLong("chapterId")
    val (from, to) = o.getString("from") to o.getString("to")
    val high = o.optBoolean("high")
    val several = high && o.optBoolean("several")
    val dark = o.optBoolean("dark")
    val t = translator?.takeIf { it.title == o.optString("title") } ?: PageTranslator(context, o.optString("title")) { Log.i("Kizuna", it) }.also { translator?.close(); translator = it }
    t.several = several
    val pages = withContext(Dispatchers.IO) { ReaderNative.loadChapter(id).pages }
    if (pages == 0) throw ReaderException("This chapter has no pages")
    var (next, done) = 0 to 0
    coroutineScope {
      repeat(if (several) PageTranslator.SEVERAL else 1) {
        launch {
          while (next < pages) {
            val i = next++
            // Pages being read come first, and a hot phone gets a rest.
            while (!stopped && (ReaderActivity.translating || t.hot())) delay(1000)
            if (stopped) throw CancellationException("stopped")
            val file = withContext(Dispatchers.IO) { ReaderNative.pagePath(id, i, dark) }
            val at = At(id, i, dark)
            t.translate(at, file, from, to, high, false)
            t.keep(at, file, from, to, high)
            done++
            withContext(Dispatchers.IO) { ReaderNative.translatedSoFar(done * 100 / pages) }
          }
        }
      }
    }
    // A stop while the last ones were under way.
    if (stopped && done < pages) throw CancellationException("stopped")
  }
}
