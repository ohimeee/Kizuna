package app.kizuna.beta.reader

import org.json.JSONObject

/** What the web side worked out before opening the reader (src/lib/reader/nativeReader.ts). */
class ReaderSession(json: String) {
  /** `missing`: whole chapters missing between this one and the next. */
  class Entry(val id: Long, val name: String, val missing: Int)

  private val o = JSONObject(json)
  private val s = o.getJSONObject("settings")

  val title: String = o.getString("title")
  val novelId: Long = o.getLong("novelId")
  /** Next / previous order, with skipped and hidden chapters already left out. */
  val chapters: List<Entry> = o.getJSONArray("chapters").let { a ->
    List(a.length()) { i -> a.getJSONObject(i).let { Entry(it.getLong("id"), it.getString("name"), it.optInt("missing")) } }
  }
  val start: Int = o.getInt("start").coerceIn(0, chapters.size - 1)

  val background: String = s.optString("background", "black")
  val pageGap: Boolean = s.optBoolean("pageGap")
  val maxWidth: Int = s.optInt("maxWidth", 900)
  val incognito: Boolean = s.optBoolean("incognito")
  val secure: Boolean = s.optBoolean("secure")
  val orientation: String = s.optString("orientation", "free")
  val volumeKeys: Boolean = s.optBoolean("volumeKeys")
  val volumeKeysInverted: Boolean = s.optBoolean("volumeKeysInverted")
  /** Minutes in the background before the app lock applies; -1 = app lock off. */
  val lockAfterMinutes: Int = s.optInt("lockAfterMinutes", -1)
}
