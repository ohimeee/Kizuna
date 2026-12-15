package app.kizuna.beta.reader

import android.graphics.Paint
import android.graphics.Rect
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.splineBasedDecay
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/** How a page sits on the screen: around the screen's centre, moved by (x, y), at `s` times its fit. */
private class PageView {
  var s by mutableFloatStateOf(1f)
  var x by mutableFloatStateOf(0f)
  var y by mutableFloatStateOf(0f)
  /** The page at its fit, and the screen, in px. */
  var w = 0f
  var h = 0f
  var screenW = 0f
  var screenH = 0f

  private val maxX get() = maxOf(0f, (w * s - screenW) / 2)
  private val maxY get() = maxOf(0f, (h * s - screenH) / 2)

  fun moveTo(nx: Float, ny: Float) {
    x = nx.coerceIn(-maxX, maxX)
    y = ny.coerceIn(-maxY, maxY)
  }

  /** Zooms to `to`, keeping the spot under the screen point `at` still. */
  fun zoom(to: Float, at: Offset) {
    val ns = to.coerceIn(1f, MAX_SCALE)
    val k = ns / s
    val fx = at.x - screenW / 2
    val fy = at.y - screenH / 2
    s = ns
    moveTo(fx - k * (fx - x), fy - k * (fy - y))
  }

  /** Back to its fit: from the top, and for a page wider than the screen from `side` (-1 = left). */
  fun reset(side: Int) {
    s = 1f
    moveTo(-side * maxX, maxY)
  }

  /** Whether a drag by `d` would move the page, so it isn't a page turn. On a zoomed page a slanted
   *  drag counts for both directions. */
  fun canMove(d: Offset): Boolean {
    val slant = if (s > 1.01f) 2f else 1f
    val acrossX = abs(d.x) * slant > abs(d.y) && (if (d.x > 0) x < maxX - 1 else x > -maxX + 1)
    val acrossY = abs(d.y) * slant >= abs(d.x) && (if (d.y > 0) y < maxY - 1 else y > -maxY + 1)
    return acrossX || acrossY
  }
}

private const val MAX_SCALE = 4f
private const val DOUBLE_TAP_SCALE = 2.5f

/** The paged modes: left to right, right to left, and vertical. `onTap(x, y, zoomed)`: 0..1 across the screen. */
@Composable
fun Pages(c: ReaderController, ch: LoadedChapter, pager: PagerState, session: ReaderSession, ink: Color, onTap: (Float, Float, Boolean) -> Unit) {
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val width = constraints.maxWidth
    val height = constraints.maxHeight
    val density = LocalDensity.current.density
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(pager, width, height) {
      snapshotFlow { pager.currentPage }.collect { c.onPage(width, height, it) }
    }
    val pull = remember(ch) { ChapterPull(c, pager, !session.vertical, session.rtl, density, view, scope) }
    val page: @Composable (Int) -> Unit = { i -> ZoomablePage(c, ch.pages[i], i == pager.settledPage, width, height, session, ink, onTap) }
    if (session.vertical) {
      VerticalPager(pager, pull.modifier.fillMaxSize(), key = { it }, beyondViewportPageCount = 1, overscrollEffect = null) { page(it) }
    } else {
      HorizontalPager(pager, pull.modifier.fillMaxSize(), key = { it }, beyondViewportPageCount = 1, reverseLayout = session.rtl, overscrollEffect = null) { page(it) }
    }
    pull.Hint(this)
  }
}

private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

@Composable
private fun ZoomablePage(
  c: ReaderController, page: ReaderPage, settled: Boolean, width: Int, height: Int, session: ReaderSession, ink: Color, onTap: (Float, Float, Boolean) -> Unit,
) {
  val err = page.error
  val img = page.image
  val tap by rememberUpdatedState(onTap)
  val v = remember(page, width, height, img) {
    PageView().apply {
      screenW = width.toFloat()
      screenH = height.toFloat()
      if (img != null) {
        val (w, h) = c.fitOf(img, width, height)
        this.w = w.toFloat()
        this.h = h.toFloat()
        reset(session.startSide)
      }
    }
  }
  // A page left behind goes back to its fit.
  LaunchedEffect(settled, v) {
    if (!settled) v.reset(session.startSide)
    else snapshotFlow { v.s > 1.2f }.collect { if (it) c.sharpen(page) }
  }
  val scope = rememberCoroutineScope()
  Box(
    Modifier.fillMaxSize().clipToBounds()
      .pointerInput(v) {
        coroutineScope {
          var fling: Job? = null
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            fling?.cancel()
            val speed = VelocityTracker()
            var moved = Offset.Zero
            var ours = false // moving or zooming the page
            var theirs = false // the pager's drag, until a second finger comes down
            while (true) {
              val e = awaitPointerEvent()
              val down = e.changes.filter { it.pressed }
              if (down.isEmpty()) break
              val d = e.calculatePan()
              if (down.size > 1) {
                ours = true
                speed.resetTracking()
                val at = e.calculateCentroid(useCurrent = false)
                if (at != Offset.Unspecified) v.zoom(v.s * e.calculateZoom(), at)
                v.moveTo(v.x + d.x, v.y + d.y)
                e.changes.forEach { it.consume() }
                continue
              }
              if (!ours) {
                if (theirs) continue
                moved += d
                if (moved.getDistance() < viewConfiguration.touchSlop) continue
                if (!v.canMove(moved)) {
                  theirs = true
                  continue
                }
                ours = true
              }
              speed.addPosition(down[0].uptimeMillis, down[0].position)
              v.moveTo(v.x + d.x, v.y + d.y)
              down[0].consume()
            }
            if (!ours) return@awaitEachGesture
            val vel = speed.calculateVelocity()
            if (abs(vel.x) + abs(vel.y) > 100f) fling = launch {
              var last = Offset.Zero
              AnimationState(Offset.VectorConverter, Offset.Zero, Offset(vel.x, vel.y)).animateDecay(splineBasedDecay(this@pointerInput)) {
                v.moveTo(v.x + value.x - last.x, v.y + value.y - last.y)
                last = value
              }
            }
          }
        }
      }
      .pointerInput(v) {
        detectTapGestures(
          onDoubleTap = { at ->
            if (page.image != null) scope.launch {
              if (v.s > 1.01f) {
                val (s0, x0, y0) = Triple(v.s, v.x, v.y)
                animate(0f, 1f) { f, _ ->
                  v.s = s0 + (1 - s0) * f
                  v.moveTo(x0 * (1 - f), y0 * (1 - f))
                }
              } else animate(1f, DOUBLE_TAP_SCALE) { s, _ -> v.zoom(s, at) }
            }
          },
          onTap = { at -> tap(at.x / width, at.y / height, v.s > 1.01f) },
        )
      },
    contentAlignment = Alignment.Center,
  ) {
    when {
      err != null -> Message("Page ${page.index + 1}: $err", ink, "Retry") { c.retryPage(page) }
      img == null || !c.ready(page) -> CircularProgressIndicator()
      else -> {
        val dst = remember { Rect() }
        Canvas(Modifier.fillMaxSize()) {
          drawIntoCanvas { canvas ->
            val n = canvas.nativeCanvas
            n.save()
            n.translate(v.screenW / 2 + v.x, v.screenH / 2 + v.y)
            n.scale(v.s, v.s)
            n.translate(-v.w / 2, -v.h / 2)
            c.forEachTile(page, v.h.roundToInt()) { bitmap, top, bottom ->
              dst.set(0, top, v.w.roundToInt(), bottom)
              n.drawBitmap(bitmap, null, dst, paint)
            }
            n.restore()
          }
        }
      }
    }
  }
}
