package app.kizuna.beta.reader

import android.graphics.Paint
import android.graphics.Rect
import android.view.HapticFeedbackConstants
import androidx.compose.animation.core.animate
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

private val Bar = Color(0xE61B1B1F)

@Composable
fun WebtoonScreen(
  c: WebtoonController,
  session: ReaderSession,
  controls: Boolean,
  onControls: (Boolean) -> Unit,
  onList: (LazyListState) -> Unit,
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
  Box(Modifier.fillMaxSize().background(back)) {
    val ch = c.chapter
    val err = c.error
    when {
      err != null -> Message(err, ink, "Retry", c::retryChapter)
      ch == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
      else -> {
        // A fresh list position per chapter, starting on the saved page.
        val list = remember(ch) { LazyListState(ch.startPage, 0) }
        LaunchedEffect(list) { onList(list) }
        Strip(c, ch, list, session, ink) { onControls(!controls) }
        if (showBars) BottomBar(c, ch, list, Modifier.align(Alignment.BottomCenter))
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

private data class Place(val first: Int, val offset: Int, val bottom: Boolean, val laidOut: Int)

@Composable
private fun Strip(c: WebtoonController, ch: LoadedChapter, list: LazyListState, session: ReaderSession, ink: Color, onTap: () -> Unit) {
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val density = LocalDensity.current
    val screen = constraints.maxHeight
    val width = minOf(constraints.maxWidth, with(density) { session.maxWidth.dp.roundToPx() })
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val tap by rememberUpdatedState(onTap)

    LaunchedEffect(list, width, screen) {
      snapshotFlow {
        val info = list.layoutInfo
        Place(
          list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset,
          info.totalItemsCount > 0 && !list.canScrollForward,
          info.visibleItemsInfo.sumOf { it.size }, // a page got its size: look again
        )
      }.collect { c.onViewport(width, screen, it.first, it.offset, it.bottom) }
    }

    // Pull past either end for the next / previous chapter, as in the web reader (chapterPull.ts).
    // `travel` is the finger's travel past the end in dp, positive towards the next chapter.
    var travel by remember(ch) { mutableFloatStateOf(0f) }
    val pull = remember(ch) {
      object : NestedScrollConnection {
        var done = false
        /** Where the strip was when the finger went down: a swipe that only reaches the end stops there. */
        var fromTop = false
        var fromBottom = false

        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
          if (travel == 0f || done || source != NestedScrollSource.UserInput) return Offset.Zero
          val d = -available.y / density.density
          if (d * travel >= 0) return Offset.Zero
          // Dragging back: undo the pull before the strip scrolls again.
          val before = travel
          travel = if (abs(d) >= abs(travel)) 0f else travel + d
          return Offset(0f, -(travel - before) * density.density)
        }

        override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
          if (done || source != NestedScrollSource.UserInput || available.y == 0f) return Offset.Zero
          if (travel == 0f && !(if (available.y < 0) fromBottom else fromTop)) return Offset.Zero
          travel += -available.y / density.density
          val forward = travel > 0
          val has = if (forward) c.next != null else c.previous != null
          if (has && pullDistance(abs(travel), true) >= PULL_HARD) {
            done = true
            travel = 0f
            view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            if (forward) c.finishAndNext() else c.open(c.position - 1)
          }
          return available
        }

        override suspend fun onPreFling(available: Velocity): Velocity {
          if (travel == 0f) return Velocity.Zero
          scope.launch { animate(travel, 0f) { v, _ -> travel = v } }
          return available
        }
      }
    }

    LazyColumn(
      state = list,
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(if (session.pageGap) 12.dp else 0.dp),
      overscrollEffect = null,
      modifier = Modifier.fillMaxSize()
        .nestedScroll(pull)
        .pointerInput(pull) {
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            pull.fromTop = !list.canScrollBackward
            pull.fromBottom = !list.canScrollForward
          }
        }
        .pointerInput(Unit) { detectTapGestures { tap() } }
        .graphicsLayer {
          val has = if (travel > 0) c.next != null else c.previous != null
          translationY = -pullDistance(abs(travel), has) * density.density * if (travel > 0) 1 else -1
        },
    ) {
      items(ch.pages.size, key = { it }, contentType = { 0 }) { i -> PageStrip(c, ch.pages[i], width, screen, ink) }
      item(key = "end", contentType = 1) { EndCard(c, ch, ink) }
    }
    if (travel != 0f) {
      val target = if (travel > 0) c.next else c.previous
      Text(
        target?.let { "Keep pulling: ${it.name}" } ?: if (travel > 0) "No next chapter" else "No previous chapter",
        color = Color.White, fontSize = 13.sp, textAlign = TextAlign.Center,
        modifier = Modifier.align(if (travel > 0) Alignment.BottomCenter else Alignment.TopCenter)
          .statusBarsPadding().navigationBarsPadding().padding(20.dp)
          .background(Bar, RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 8.dp),
      )
    }
  }
}

private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

@Composable
private fun PageStrip(c: WebtoonController, page: ReaderPage, width: Int, screen: Int, ink: Color) {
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
            c.forEachTile(page, width, screen) { bitmap, top, bottom ->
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
private fun EndCard(c: WebtoonController, ch: LoadedChapter, ink: Color) {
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
private fun BottomBar(c: WebtoonController, ch: LoadedChapter, list: LazyListState, modifier: Modifier) {
  val scope = rememberCoroutineScope()
  Column(
    // Taps on the bar mustn't reach the strip behind it.
    modifier.fillMaxWidth().background(Bar).pointerInput(Unit) { detectTapGestures { } }
      .navigationBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text("${c.current + 1} / ${ch.pages.size}", color = Color.White, fontSize = 13.sp)
    if (ch.pages.size > 1) {
      Slider(
        value = c.current.toFloat(),
        onValueChange = { v -> scope.launch { list.scrollToItem(v.roundToInt()) } },
        valueRange = 0f..ch.pages.lastIndex.toFloat(),
      )
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
      TextButton(enabled = c.previous != null, onClick = { c.open(c.position - 1) }) { Text("Previous") }
      TextButton(enabled = c.next != null, onClick = { c.open(c.position + 1) }) { Text("Next") }
    }
  }
}

@Composable
private fun Message(text: String, ink: Color, action: String, onAction: () -> Unit) {
  Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
    Text(text, color = ink, textAlign = TextAlign.Center)
    Button(onClick = onAction) { Text(action) }
  }
}

// chapterPull.ts, in dp.
private const val PULL_HARD = 70f
private fun pullDistance(travel: Float, hasTarget: Boolean): Float = when {
  !hasTarget -> minOf(travel * 0.2f, 36f)
  travel <= 80f -> travel * 0.5f
  else -> minOf(PULL_HARD, 40f + (travel - 80f) * 0.25f)
}
