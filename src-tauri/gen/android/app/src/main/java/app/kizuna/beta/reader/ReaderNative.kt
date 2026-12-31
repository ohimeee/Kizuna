package app.kizuna.beta.reader

import org.json.JSONArray
import org.json.JSONObject

/** The Rust core behind the native reader (src-tauri/src/native_reader.rs). All of these block (a
 *  page may be downloaded): never call them on the main thread. */
object ReaderNative {
  @JvmStatic private external fun chapter(id: Long): String
  @JvmStatic private external fun page(id: Long, index: Int, refetch: Boolean, dark: Boolean): String
  @JvmStatic private external fun webUrl(id: Long): String
  @JvmStatic external fun progress(id: Long, page: Int, percent: Int, read: Boolean)
  @JvmStatic private external fun pageAction(id: Long, index: Int, action: String, stem: String): String
  /** Saves a change made in the reader (native_reader.rs `change`). */
  @JvmStatic external fun change(what: String)
  @JvmStatic private external fun translate(ask: String): String
  @JvmStatic private external fun asset(path: String): ByteArray?
  /** Ends the web side's wait: call once, after the last progress save. */
  @JvmStatic external fun closed(result: String)

  class ChapterInfo(val name: String, val read: Boolean, val lastPage: Int, val percent: Int, val pages: Int)

  fun loadChapter(id: Long): ChapterInfo = answer(chapter(id)).let {
    ChapterInfo(it.getString("name"), it.getBoolean("read"), it.getInt("lastPage"), it.getInt("percent"), it.getInt("pages"))
  }

  /** The file holding a page; `dark`: with the white space between its panels turned dark. `refetch`
   *  throws away a cached copy that wouldn't decode. */
  fun pagePath(id: Long, index: Int, dark: Boolean, refetch: Boolean = false): String = answer(page(id, index, refetch, dark)).getString("path")

  /** The chapter's page on its site, from its extension; "" when it has none to give. */
  fun webPage(id: Long): String = answer(webUrl(id)).getString("url")

  /** "save", "share" or "cover"; returns what to tell the user ("" = nothing). */
  fun doWithPage(id: Long, index: Int, action: String, stem: String): String = answer(pageAction(id, index, action, stem)).getString("message")

  /** `size`: bytes still to download, page models included. */
  class Language(val code: String, val size: Long, val here: Boolean)

  /** `highOffered`: this phone is strong enough for High quality. */
  class Languages(val all: List<Language>, val highOffered: Boolean)

  private fun ask(what: String, from: String = "", to: String = "", high: Boolean = false, fast: Boolean = false) =
    JSONObject().put("do", what).put("from", from).put("to", to).put("high", high).put("fast", fast)

  fun translateLanguages(from: String, high: Boolean, fast: Boolean = false): Languages {
    val reply = answer(translate(ask("languages", from, high = high, fast = fast).toString()))
    val all = reply.getJSONArray("languages")
    val list = List(all.length()) { i -> all.getJSONObject(i).let { Language(it.getString("code"), it.getLong("size"), it.getBoolean("here")) } }
    return Languages(list, reply.getBoolean("high"))
  }

  /** Answers when everything is on the phone; [translateProgress] says how far it is. */
  fun translateDownload(from: String, to: String, high: Boolean, fast: Boolean) {
    answer(translate(ask("download", from, to, high, fast).toString()))
  }

  fun translateProgress(): Int = answer(translate("{\"do\":\"progress\"}")).getInt("percent")

  fun translatePlan(from: String, to: String, high: Boolean, fast: Boolean): String = answer(translate(ask("plan", from, to, high, fast).toString())).toString()

  /** High quality: a page's texts (a JSON list); answers `{texts}` or `{error}`. */
  fun translateHigh(texts: String, to: String): String = translate(ask("high", to = to).put("texts", JSONArray(texts)).toString())

  fun translateStop() { translate(ask("stop").toString()) }

  fun assetOrNull(path: String): ByteArray? = asset(path)

  private fun answer(json: String): JSONObject {
    val o = JSONObject(json)
    if (o.has("error")) throw ReaderException(o.getString("error"))
    return o
  }
}

class ReaderException(message: String) : Exception(message)
