package app.kizuna.beta.reader

import android.graphics.Paint
import android.graphics.Rect
import androidx.compose.animation.core.animate
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

internal val Bar = Color(0xE61B1B1F)

/** What the volume keys and tap zones do: 1 = later in the chapter, -1 = earlier. */
typealias Step = (Int) -> Unit

@Composable
fun ReaderScreen(
  c: ReaderController,
  session: ReaderSession,
  controls: Boolean,
  onControls: (Boolean) -> Unit,
  onStep: (Step?) -> Unit,
  onBack: () -> Unit,
  onWebReader: () -> Unit,
) {
  val back = when (session.background) {
    "white" -> Color.White
    "gray" -> Color(0xFF202125)
    else -> Color.Black
  }
  val ink = if (session.background == "white") Color.Black else Color.White
  val showBars = controls || c.error != null // an error always keeps the way back
  val scope = rememberCoroutineScope()
  Box(Modifier.fillMaxSize().background(back)) {
    val ch = c.chapter
    val err = c.error
    when {
      err != null -> Message(err, ink, "Retry", c::retryChapter)
      ch == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
      else -> {
        val seek: (Int) -> Unit
        val step: Step
        // `zoomed`: a tap on a zoomed page only opens the menu, as in the web reader.
        fun tap(x: Float, y: Float, zoomed: Boolean, go: Step) {
          val d = if (showBars || zoomed) 0 else TapZones.step(session.tapLayout, session.tapInvert, x, y, session.rtl)
          if (d == 0) onControls(!showBars) else go(d)
        }
        // Either way a fresh position per chapter, starting on the saved page.
        if (session.paged) {
          val pager = remember(ch) { PagerState(ch.startPage) { ch.pages.size } }
          seek = { i -> scope.launch { pager.scrollToPage(i) } }
          step = { d ->
            val to = pager.targetPage + d
            when {
              to < 0 -> c.open(c.position - 1)
              to >= ch.pages.size -> c.finishAndNext()
              else -> scope.launch { pager.animateScrollToPage(to) }
            }
          }
          Pages(c, ch, pager, session, ink) { x, y, zoomed -> tap(x, y, zoomed, step) }
        } else {
          val list = remember(ch) { LazyListState(ch.startPage, 0) }
          val zoom = remember(ch) { StripZoom(list) }
          seek = { i -> scope.launch { list.scrollToItem(i) } }
          step = { d -> scope.launch { list.animateScrollBy(d * list.layoutInfo.viewportSize.height * 0.75f / zoom.s) } }
          Strip(c, ch, list, zoom, session, ink) { x, y -> tap(x, y, false, step) }
        }
        DisposableEffect(ch) {
          onStep(step)
          onDispose { onStep(null) }
        }
        if (showBars) BottomBar(c, ch, session.rtl, seek, Modifier.align(Alignment.BottomCenter))
        else Text(
          "${c.current + 1} / ${ch.pages.size}", color = Color.White, fontSize = 12.sp,
          modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 8.dp)
            .background(Color(0x99000000), RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
        )
      }
    }
    if (showBars) TopBar(session.title, c.entry.name, Modifier.align(Alignment.TopCenter), onBack, onWebReader)
  }
}

/**
 * Zoom of the webtoon strip: the list is drawn `s` times larger, moved by (x, y). Scrolling still
 * scrolls the list; only at its ends does the enlarged list itself move, so every edge is reachable.
 */
class StripZoom(private val list: LazyListState) {
  var s by mutableFloatStateOf(1f)
    private set
  var x by mutableFloatStateOf(0f)
    private set
  var y by mutableFloatStateOf(0f)
    private set
  var width = 0f
  var height = 0f

  fun panX(d: Float) {
    x = (x + d).coerceIn(width * (1 - s), 0f)
  }

  /** Moves the enlarged list by up to `d` px; returns what it used. */
  fun panY(d: Float): Float {
    val before = y
    y = (y + d).coerceIn(height * (1 - s), 0f)
    return y - before
  }

  /** Moves the content by `d` px on screen: the list first, then the enlarged list. */
  fun scrollY(d: Float) {
    val used = list.dispatchRawDelta(-d / s)
    panY(d + used * s)
  }

  fun atEdge(end: Boolean) = s <= 1.01f || (if (end) y <= height * (1 - s) + 1 else y >= -1)

  /** Zooms to `to`, keeping the spot under the screen point `at` still. */
  fun zoom(to: Float, at: Offset) {
    val ns = to.coerceIn(1f, 4f)
    val k = ns / s
    val nx = at.x - k * (at.x - x)
    val ny = at.y - k * (at.y - y)
    s = ns
    x = nx.coerceIn(width * (1 - ns), 0f)
    y = ny.coerceIn(height * (1 - ns), 0f)
    if (ny != y) list.dispatchRawDelta((y - ny) / ns) // the rest of the way by scrolling
  }
}

private data class Place(val first: Int, val offset: Int, val bottom: Boolean, val laidOut: Int)

@Composable
private fun Strip(c: ReaderController, ch: LoadedChapter, list: LazyListState, zoom: StripZoom, session: ReaderSession, ink: Color, onTap: (Float, Float) -> Unit) {
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val density = LocalDensity.current
    val screen = constraints.maxHeight
    val screenWidth = constraints.maxWidth
    val width = minOf(screenWidth, with(density) { session.maxWidth.dp.roundToPx() })
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val tap by rememberUpdatedState(onTap)
    zoom.width = screenWidth.toFloat()
    zoom.height = screen.toFloat()

    LaunchedEffect(list, width, screen) {
      snapshotFlow {
        val info = list.layoutInfo
        Place(
          list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset,
          info.totalItemsCount > 0 && !list.canScrollForward && zoom.atEdge(true),
          info.visibleItemsInfo.sumOf { it.size }, // a page got its size: look again
        )
      }.collect { c.onViewport(width, screen, it.first, it.offset, it.bottom) }
    }

    val pull = remember(ch) {
      ChapterPull(
        c, list, horizontal = false, reversed = false, density.density, view, scope,
        absorb = { d -> if (zoom.s > 1.01f) zoom.panY(d * zoom.s) / zoom.s else 0f },
        atEdge = zoom::atEdge,
      )
    }

    Box(
      Modifier.fillMaxSize()
        .pointerInput(zoom) {
          // Two fingers zoom; one finger on a zoomed strip also moves it sideways, while the list
          // scrolls up and down as usual.
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            var pinching = false
            while (true) {
              val e = awaitPointerEvent(PointerEventPass.Initial)
              val down = e.changes.count { it.pressed }
              if (down == 0) break
              if (down > 1) {
                pinching = true
                val at = e.calculateCentroid(useCurrent = false)
                if (at != Offset.Unspecified) zoom.zoom(zoom.s * e.calculateZoom(), at)
              }
              val d = e.calculatePan()
              if (zoom.s > 1.01f) zoom.panX(d.x)
              if (pinching) {
                zoom.scrollY(d.y)
                e.changes.forEach { it.consume() }
              }
            }
          }
        }
        .pointerInput(zoom) {
          detectTapGestures(
            onDoubleTap = { at ->
              val to = if (zoom.s > 1.01f) 1f else 2f
              scope.launch { animate(zoom.s, to) { s, _ -> zoom.zoom(s, at) } }
            },
            onTap = { at -> tap(at.x / size.width, at.y / size.height) },
          )
        },
    ) {
      LazyColumn(
        state = list,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(if (session.pageGap) 12.dp else 0.dp),
        overscrollEffect = null,
        modifier = Modifier.fillMaxSize()
          .graphicsLayer {
            transformOrigin = TransformOrigin(0f, 0f)
            scaleX = zoom.s
            scaleY = zoom.s
            translationX = zoom.x
            translationY = zoom.y
          }
          .then(pull.modifier),
      ) {
        items(ch.pages.size, key = { it }, contentType = { 0 }) { i -> PageStrip(c, ch.pages[i], width, screen, ink) }
        item(key = "end", contentType = 1) { EndCard(c, ch, ink) }
      }
    }
    pull.Hint(this)
  }
}

private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

@Composable
private fun PageStrip(c: ReaderController, page: ReaderPage, width: Int, screen: Int, ink: Color) {
  val height = c.heightOf(page, width, screen)
  Box(with(LocalDensity.current) { Modifier.width(width.toDp()).height(height.toDp()) }, contentAlignment = Alignment.Center) {
    val err = page.error
    when {
      err != null -> Message("Page ${page.index + 1}: $err", ink, "Retry") { c.retryPage(page) }
      page.image == null -> CircularProgressIndicator()
      else -> {
        val dst = remember { Rect() }
        Canvas(Modifier.fillMaxSize()) {
          drawIntoCanvas { canvas ->
            c.forEachTile(page, height) { bitmap, top, bottom ->
              dst.set(0, top, width, bottom)
              canvas.nativeCanvas.drawBitmap(bitmap, null, dst, paint)
            }
          }
        }
      }
    }
  }
}

@Composable
private fun EndCard(c: ReaderController, ch: LoadedChapter, ink: Color) {
  Column(
    Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 24.dp, bottom = 64.dp).navigationBarsPadding(), // clear of the page counter
    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Text("Finished: ${ch.name}", color = ink, textAlign = TextAlign.Center)
    val next = c.next
    if (next == null) Text("No more chapters", color = ink.copy(alpha = 0.6f))
    else {
      val missing = c.entry.missing
      if (missing > 0) Text("$missing ${if (missing == 1) "chapter" else "chapters"} missing before the next one", color = ink.copy(alpha = 0.7f), fontSize = 13.sp)
      Button(onClick = c::finishAndNext) { Text("Next: ${next.name}", maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
  }
}

@Composable
private fun TopBar(title: String, chapter: String, modifier: Modifier, onBack: () -> Unit, onWebReader: () -> Unit) {
  Row(
    modifier.fillMaxWidth().background(Bar).pointerInput(Unit) { detectTapGestures { } }.statusBarsPadding().padding(4.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    TextButton(onClick = onBack) { Text("Back") }
    Column(Modifier.weight(1f).padding(horizontal = 4.dp)) {
      Text(title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 15.sp)
      Text(chapter, color = Color.White.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 12.sp)
    }
    TextButton(onClick = onWebReader) { Text("Web reader") }
  }
}

@Composable
private fun BottomBar(c: ReaderController, ch: LoadedChapter, rtl: Boolean, onSeek: (Int) -> Unit, modifier: Modifier) {
  Column(
    // Taps on the bar mustn't reach the strip behind it.
    modifier.fillMaxWidth().background(Bar).pointerInput(Unit) { detectTapGestures { } }
      .navigationBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text("${c.current + 1} / ${ch.pages.size}", color = Color.White, fontSize = 13.sp)
    if (ch.pages.size > 1) {
      // Right to left: the slider runs the way the pages do.
      CompositionLocalProvider(LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr) {
        Slider(
          value = c.current.toFloat(),
          onValueChange = { v -> onSeek(v.roundToInt()) },
          valueRange = 0f..ch.pages.lastIndex.toFloat(),
        )
      }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
      TextButton(enabled = c.previous != null, onClick = { c.open(c.position - 1) }) { Text("Previous") }
      TextButton(enabled = c.next != null, onClick = { c.open(c.position + 1) }) { Text("Next") }
    }
  }
}

@Composable
internal fun Message(text: String, ink: Color, action: String, onAction: () -> Unit) {
  Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
    Text(text, color = ink, textAlign = TextAlign.Center)
    Button(onClick = onAction) { Text(action) }
  }
}
