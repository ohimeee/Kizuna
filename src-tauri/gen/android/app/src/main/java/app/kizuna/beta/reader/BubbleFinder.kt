package app.kizuna.beta.reader

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import java.io.File
import java.nio.FloatBuffer
import java.nio.LongBuffer
import org.json.JSONArray
import org.json.JSONObject

/**
 * Finds a page's speech bubbles and texts for [PageTranslator]: `findBubbles` of
 * static/translate/manga-worker.js with the same model, outside the WebView. There it has one core and
 * no dot-product instructions: 1.7 s for each look at the best, against 0.3 s here (POCO F5 Pro).
 * One page at a time; what it can't open, the worker looks at itself.
 */
class BubbleFinder(private val model: File) {
  private var session: OrtSession? = null

  private class Found(val kind: Int, val score: Float, val box: FloatArray)
  /** Rows of the page that are looked at together. */
  private class Piece(val top: Int, val end: Int)

  /** `{ms, found: [{kind, score, box}]}` with boxes on the page, or null when it can't. */
  @Synchronized
  fun find(page: File): String? {
    val started = System.nanoTime()
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(page.path, size)
    val (w, h) = size.outWidth to size.outHeight
    if (w <= 0 || h <= 0 || !model.isFile) return null
    // No larger than needed: the model sees a strip 320 px wide, a page 640.
    val wide = if (h > w * 1.8) SIDE / 2 else SIDE
    val options = BitmapFactory.Options()
    while (w / (options.inSampleSize.coerceAtLeast(1) * 2) >= wide) options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    val small = BitmapFactory.decodeFile(page.path, options) ?: return null
    try {
      val found = look(small, w, h)
      val out = JSONArray()
      for (f in found) out.put(JSONObject().put("kind", f.kind).put("score", f.score.toDouble()).put("box", JSONArray(f.box.map { it.toDouble() })))
      return JSONObject().put("ms", (System.nanoTime() - started) / 1_000_000).put("found", out).toString()
    } finally {
      small.recycle()
    }
  }

  @Synchronized
  fun close() {
    session?.close()
    session = null
  }

  private fun look(small: Bitmap, w: Int, h: Int): List<Found> {
    val env = OrtEnvironment.getEnvironment()
    val run = session ?: OrtSession.SessionOptions().use { o ->
      o.setIntraOpNumThreads(2) // four are hardly faster, and the translator wants them too
      o.addConfigEntry("session.intra_op.allow_spinning", "0")
      env.createSession(model.path, o)
    }.also { session = it }
    val cuts = cut(small, w, h)
    val side = if (cuts.size > 1) 2 else 1
    val all = mutableListOf<Found>()
    val square = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(square)
    val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    val pixels = IntArray(SIDE * SIDE)
    val input = FloatBuffer.allocate(3 * SIDE * SIDE)
    for (pair in cuts.chunked(side)) {
      val each = SIDE / pair.size
      canvas.drawColor(Color.WHITE)
      // Pieces keep their shape; a whole page is stretched to the square, as the detector was taught.
      val tall = pair.map { if (side == 1) SIDE.toFloat() else minOf(SIDE.toFloat(), (it.end - it.top).toFloat() * each / w) }
      pair.forEachIndexed { i, p ->
        val from = Rect(0, (p.top.toLong() * small.height / h).toInt(), small.width, (p.end.toLong() * small.height / h).toInt())
        canvas.drawBitmap(small, from, RectF((i * each).toFloat(), 0f, ((i + 1) * each).toFloat(), tall[i]), paint)
      }
      square.getPixels(pixels, 0, SIDE, 0, 0, SIDE, SIDE)
      for (c in 0..2) for (i in pixels.indices) input.put(c * pixels.size + i, ((pixels[i] shr (16 - 8 * c)) and 255) / 255f)
      input.rewind()
      OnnxTensor.createTensor(env, input, longArrayOf(1, 3, SIDE.toLong(), SIDE.toLong())).use { images ->
        OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(SIDE.toLong(), SIDE.toLong())), longArrayOf(1, 2)).use { sizes ->
          run.run(mapOf("images" to images, "orig_target_sizes" to sizes)).use { r ->
            val scores = (r.get("scores").get() as OnnxTensor).floatBuffer
            val labels = (r.get("labels").get() as OnnxTensor).longBuffer
            val boxes = (r.get("boxes").get() as OnnxTensor).floatBuffer
            for (i in 0 until scores.remaining()) {
              val score = scores.get(i)
              if (score < MIN_SCORE) continue
              val (x0, y0, x1, y1) = List(4) { boxes.get(i * 4 + it) }
              val at = ((x0 + x1) / 2 / each).toInt().coerceIn(0, pair.lastIndex)
              val p = pair[at]
              val sx = w.toFloat() / each
              val sy = (p.end - p.top) / tall[at]
              val top = p.top + y0 * sy
              val end = p.top + y1 * sy
              // Cut by the piece's edge: the next piece has all of it.
              if (top < p.top + 4 && p.top > 0 && cuts.any { it.top < p.top && it.end > p.top + 9 }) continue
              if (end > p.end - 4 && p.end < h && cuts.any { it.top < p.end - 9 && it.end > p.end }) continue
              all += Found(labels.get(i).toInt(), score, floatArrayOf(
                maxOf(0f, (x0 - at * each) * sx), maxOf(0f, top), minOf(w.toFloat(), (x1 - at * each) * sx), minOf(h.toFloat(), end),
              ))
            }
          }
        }
      }
    }
    square.recycle()
    // The same thing found twice (two pieces, or two guesses): the surer one stays.
    val kept = mutableListOf<Found>()
    for (f in all.sortedByDescending { it.score }) {
      if (kept.none { (it.kind == BUBBLE) == (f.kind == BUBBLE) && shared(it.box, f.box) > 0.6f * minOf(area(it.box), area(f.box)) }) kept += f
    }
    return kept
  }

  /** Where to cut a strip: at rows of one colour (between panels) where there are any, or else with an
   *  overlap. Stretches of one colour have nothing to find and are left out. */
  private fun cut(small: Bitmap, w: Int, h: Int): List<Piece> {
    if (h <= w * 1.8) return listOf(Piece(0, h))
    val rows = (h + ROW - 1) / ROW
    val plain = BooleanArray(rows)
    val line = IntArray(small.width)
    val sums = IntArray(COLUMNS * 3)
    for (y in 0 until rows) {
      val from = (y.toLong() * small.height / rows).toInt()
      val to = ((y + 1L) * small.height / rows).toInt().coerceIn(from + 1, small.height)
      sums.fill(0)
      for (r in from until to) {
        small.getPixels(line, 0, small.width, 0, r, small.width, 1)
        for (x in line.indices) {
          val o = x * COLUMNS / small.width * 3
          sums[o] += (line[x] shr 16) and 255
          sums[o + 1] += (line[x] shr 8) and 255
          sums[o + 2] += line[x] and 255
        }
      }
      var far = 0
      for (c in 0..2) {
        var first = 0
        for (x in 0 until COLUMNS) {
          val n = ((x + 1) * small.width + COLUMNS - 1) / COLUMNS - (x * small.width + COLUMNS - 1) / COLUMNS
          val mean = sums[x * 3 + c] / (n.coerceAtLeast(1) * (to - from))
          if (x == 0) first = mean else far = maxOf(far, kotlin.math.abs(mean - first))
        }
      }
      plain[y] = far < 14
    }
    val out = mutableListOf<Piece>()
    val most = w * PIECE / ROW
    var y = 0
    while (y < rows) {
      while (y < rows && plain[y]) y++
      if (y >= rows) break
      val top = maxOf(0, y - 2)
      var end = minOf(rows, top + most)
      var next = end
      if (end < rows) {
        var c = end
        while (c > top + most * 0.4 && !plain[c]) c--
        if (plain[c]) {
          end = c
          next = c
        } else next = end - (w * OVERLAP / ROW).toInt()
      }
      // The plain rows at its foot, too.
      var foot = end
      while (foot > top + 1 && plain[foot - 1]) foot--
      out += Piece(top * ROW, minOf(h, minOf(end, foot + 2) * ROW))
      y = next
    }
    return out
  }

  private fun area(b: FloatArray) = maxOf(0f, b[2] - b[0]) * maxOf(0f, b[3] - b[1])
  private fun shared(a: FloatArray, b: FloatArray) = area(floatArrayOf(maxOf(a[0], b[0]), maxOf(a[1], b[1]), minOf(a[2], b[2]), minOf(a[3], b[3])))

  private companion object {
    // As in manga-worker.js.
    const val SIDE = 640
    const val BUBBLE = 0
    const val MIN_SCORE = 0.35f
    const val PIECE = 2
    const val OVERLAP = 0.6
    const val ROW = 8
    const val COLUMNS = 48
  }
}
