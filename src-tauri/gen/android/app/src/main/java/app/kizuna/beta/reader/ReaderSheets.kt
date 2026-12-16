package app.kizuna.beta.reader

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private val PanelColour = Color(0xFF1F1F24)
private val Faint = Color.White.copy(alpha = 0.65f)

/** Material icons (Apache 2.0), drawn here so the app doesn't carry the whole icon library. */
object ReaderIcons {
  private fun icon(path: String) = ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    .addPath(addPathNodes(path), fill = SolidColor(Color.White)).build()

  val Back by lazy { icon("M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z") }
  val Browser by lazy { icon("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z") }
  val Settings by lazy { icon("M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z") }
  val Chapters by lazy { icon("M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z") }
  val Bookmarked by lazy { icon("M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z") }
  val Bookmark by lazy { icon("M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15l-5-2.18L7 18V5h10v13z") }
  val Previous by lazy { icon("M6 6h2v12H6zm3.5 6l8.5 6V6z") }
  val Next by lazy { icon("M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z") }
}

@Composable
internal fun IconAction(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
  IconButton(onClick, enabled = enabled) { Icon(icon, label, tint = Color.White.copy(alpha = if (enabled) 1f else 0.35f)) }
}

/** How far a sheet is dragged down, and its height, in px. */
private class SheetDrag {
  var by by mutableFloatStateOf(0f)
  var height = 0
}

/**
 * A panel over the reader: a tap outside it or Back closes it. It's docked: flush with the bottom,
 * or with the left side (`side`), running on behind the system bars, and slides in from there. The
 * bottom ones have a handle and can be dragged down to close.
 */
@Composable
private fun Panel(onClose: () -> Unit, size: Modifier, side: Boolean = false, shade: Color = Color(0x99000000), content: @Composable ColumnScope.() -> Unit) {
  BackHandler(onBack = onClose)
  val shown = remember { Animatable(0f) }
  LaunchedEffect(Unit) { shown.animateTo(1f, tween(200)) }
  val scope = rememberCoroutineScope()
  val drag = remember { SheetDrag() }
  suspend fun letGo(speed: Float) {
    if (drag.by <= 0f) return
    val close = speed > 1500f || (speed > -300f && drag.by > drag.height / 4f)
    animate(drag.by, if (close) drag.height.toFloat() else 0f, speed) { v, _ -> drag.by = maxOf(0f, v) }
    if (close) onClose()
  }
  val onDrag = rememberDraggableState { drag.by = maxOf(0f, drag.by + it) }
  // What the sheet's own scrolling leaves over at its top drags the sheet.
  val scrolled = remember {
    object : NestedScrollConnection {
      override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        if (side || drag.by <= 0f || available.y >= 0) return Offset.Zero
        val used = maxOf(available.y, -drag.by)
        drag.by += used
        return Offset(0f, used)
      }

      override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (side || source != NestedScrollSource.UserInput || available.y <= 0) return Offset.Zero
        drag.by += available.y
        return Offset(0f, available.y)
      }

      override suspend fun onPreFling(available: Velocity): Velocity {
        if (drag.by <= 0f) return Velocity.Zero
        letGo(available.y)
        return available
      }
    }
  }
  Box(Modifier.fillMaxSize().drawBehind { drawRect(shade, alpha = shown.value) }.pointerInput(Unit) { detectTapGestures { onClose() } }
    .draggable(onDrag, Orientation.Vertical, enabled = !side, onDragStopped = { speed -> scope.launch { letGo(speed) } })) {
    Column(
      size.align(if (side) Alignment.CenterStart else Alignment.BottomCenter)
        .graphicsLayer {
          val away = 1 - shown.value
          if (side) translationX = -this.size.width * away else translationY = this.size.height * away + drag.by
        }
        .onSizeChanged { drag.height = it.height }
        .nestedScroll(scrolled)
        .background(PanelColour, if (side) RectangleShape else RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
        .pointerInput(Unit) { detectTapGestures { } }
        .windowInsetsPadding(WindowInsets.safeDrawing.only(if (side) WindowInsetsSides.Vertical + WindowInsetsSides.Start else WindowInsetsSides.Bottom)),
    ) {
      // The same handle as the app's other sheets (Dialog.svelte).
      if (!side) Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 12.dp, bottom = 4.dp).size(32.dp, 4.dp).background(Color.White.copy(alpha = 0.4f), CircleShape))
      content()
    }
  }
}

// ---- long-press: the page menu -----------------------------------------------------------------
@Composable
fun PageMenu(c: ReaderController, session: ReaderSession, ch: LoadedChapter, page: ReaderPage, onClose: () -> Unit) {
  val context = LocalContext.current
  fun run(action: String) {
    onClose()
    c.doWithPage(ch, page, action, session.title) { if (it.isNotEmpty()) Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
  }
  Panel(onClose, Modifier.widthIn(max = 480.dp).fillMaxWidth()) {
    Text("Page ${page.index + 1}", color = Faint, modifier = Modifier.padding(start = 24.dp, top = 16.dp, bottom = 8.dp))
    for ((action, label) in listOf("save" to "Save page", "share" to "Share page", "cover" to "Set as cover")) {
      Text(label, color = Color.White, fontSize = 16.sp, modifier = Modifier.fillMaxWidth().clickable { run(action) }.padding(horizontal = 24.dp, vertical = 16.dp))
    }
  }
}

// ---- chapter list ------------------------------------------------------------------------------
@Composable
fun ChapterList(session: ReaderSession, currentId: Long, onPick: (Long) -> Unit, onClose: () -> Unit) {
  val at = session.all.indexOfFirst { it.id == currentId }.coerceAtLeast(0)
  val list = rememberLazyListState((at - 4).coerceAtLeast(0))
  val scope = rememberCoroutineScope()
  Panel(onClose, Modifier.widthIn(max = 440.dp).fillMaxWidth(0.86f).fillMaxHeight(), side = true) {
    Row(Modifier.padding(horizontal = 20.dp, vertical = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
      Text("Chapters", color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Medium)
      Text("${session.all.size}", color = Faint, fontSize = 13.sp)
    }
    LazyColumn(Modifier.weight(1f), list) {
      items(session.all, key = { it.id }) { item ->
        val here = item.id == currentId
        Row(
          Modifier.fillMaxWidth().background(if (here) Color(0x33FFFFFF) else Color.Transparent)
            .clickable { if (here) onClose() else onPick(item.id) }.heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 10.dp),
          Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
          val ink = if (item.read && !here) Color.White.copy(alpha = 0.45f) else Color.White
          Text(
            if (item.locked) "${item.name} (locked)" else item.name, color = ink, fontSize = 14.sp,
            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
          )
          if (item.bookmark) Icon(ReaderIcons.Bookmarked, "Bookmarked", Modifier.size(16.dp), tint = ink)
          if (item.date.isNotEmpty()) Text(item.date, color = Faint, fontSize = 12.sp)
        }
      }
    }
    Row(Modifier.fillMaxWidth().padding(4.dp), Arrangement.SpaceBetween) {
      TextButton(onClick = { scope.launch { list.scrollToItem(0) } }) { Text("Scroll to top") }
      TextButton(onClick = { scope.launch { list.scrollToItem((at - 4).coerceAtLeast(0)) } }) { Text("Current chapter") }
    }
  }
}

// ---- settings ----------------------------------------------------------------------------------
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Choice(label: String, value: String, options: List<Pair<String, String>>, onPick: (String) -> Unit) {
  Column(Modifier.padding(vertical = 4.dp)) {
    Text(label, color = Color.White, fontSize = 14.sp)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      for ((v, text) in options) FilterChip(v == value, { if (v != value) onPick(v) }, { Text(text) })
    }
  }
}

@Composable
private fun Toggle(label: String, on: Boolean, onChange: (Boolean) -> Unit) {
  Row(Modifier.fillMaxWidth().clickable { onChange(!on) }.heightIn(min = 48.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Text(label, color = Color.White, fontSize = 14.sp, modifier = Modifier.weight(1f))
    Switch(on, onChange)
  }
}

/** A slider that moves in steps of `by`. */
@Composable
private fun Amount(label: String, value: Int, range: IntRange, by: Int, unit: String, onChange: (Int) -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Text(label, color = Color.White, fontSize = 14.sp)
    Slider(
      value.toFloat(), { v -> ((v / by).roundToInt() * by).coerceIn(range).let { if (it != value) onChange(it) } },
      Modifier.weight(1f).semantics { contentDescription = label }, valueRange = range.first.toFloat()..range.last.toFloat(),
    )
    Text("$value$unit", color = Faint, fontSize = 13.sp)
  }
}

private val FILTER_COLOURS = listOf("#ff9800", "#ffeb3b", "#f44336", "#4caf50", "#2196f3", "#000000")

internal fun colour(hex: String): Color = try {
  Color(android.graphics.Color.parseColor(hex))
} catch (_: IllegalArgumentException) {
  Color.Black
}

/** The web reader's settings sheet. `onReopen`: a change to which chapters are skipped. */
@Composable
fun SettingsSheet(c: ReaderController, s: ReaderSession, onReopen: () -> Unit, onClose: () -> Unit) {
  val tall = LocalConfiguration.current.screenHeightDp * 0.6f // the page stays in view, to see what a change does
  Panel(onClose, Modifier.widthIn(max = 520.dp).fillMaxWidth().heightIn(max = tall.dp), shade = Color.Transparent) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp)) {
      Choice(
        "Reading mode for this series", s.mode,
        listOf("webtoon" to "Webtoon", "paged-ltr" to "Paged (L→R)", "paged-rtl" to "Paged (R→L)", "paged-vertical" to "Paged (↓)"), c::setMode,
      )
      if (s.text("mangaReaderMode", "webtoon") != s.mode) TextButton(onClick = { c.set("mangaReaderMode", s.mode) }) { Text("Use for all series") }
      if (s.paged) {
        Choice(
          "Fit", s.fit,
          listOf("screen" to "Screen", "smart" to "Smart", "width" to "Width", "height" to "Height", "original" to "Original size", "stretch" to "Stretch"),
        ) { c.set("mangaFit", it) }
        val wide = s.text("mangaWidePages", "normal").let { if (s.vertical && it == "split") "normal" else it }
        Choice("Wide pages", wide, listOfNotNull("normal" to "Normal", if (s.vertical) null else "split" to "Split into two", "rotate" to "Rotate to fit")) { c.set("mangaWidePages", it) }
        if (!s.vertical && wide == "normal") {
          Choice("Wide pages start at", s.text("mangaZoomStart", "auto"), listOf("auto" to "Automatic", "left" to "Left", "right" to "Right", "center" to "Centre")) { c.set("mangaZoomStart", it) }
        }
        Toggle("Crop borders", s.on("mangaCropBorders")) { c.set("mangaCropBorders", it) }
      } else {
        Choice("Fit", s.fit, listOf("width" to "Width", "height" to "Height", "original" to "Original")) { c.set("mangaFit", it) }
        if (s.fit == "width") Amount("Strip width", s.maxWidth, 400..2400, 100, "") { c.set("mangaMaxWidth", it) }
        Toggle("Gap between pages", s.pageGap) { c.set("mangaPageGap", it) }
      }
      Choice("Background", s.background, listOf("black" to "Black", "gray" to "Gray", "white" to "White")) { c.set("mangaBackground", it) }
      Amount("Dim", s.number("mangaDim", 0), 0..80, 5, "%") { c.set("mangaDim", it) }
      Toggle("Grayscale", s.on("mangaGrayscale")) { c.set("mangaGrayscale", it) }
      Toggle("Invert colours", s.on("mangaInvert")) { c.set("mangaInvert", it) }
      if (s.paged) {
        Choice("Flash on page turn (e-ink)", s.text("mangaFlash", "off"), listOf("off" to "Off", "black" to "Black", "white" to "White", "whiteblack" to "White, black")) { c.set("mangaFlash", it) }
      }
      Toggle("Colour filter", s.on("mangaColorFilter")) { c.set("mangaColorFilter", it) }
      if (s.on("mangaColorFilter")) {
        val picked = s.text("mangaFilterColor", "#ff9800")
        Row(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
          for (hex in (FILTER_COLOURS + picked).distinct()) {
            val on = hex == picked
            Box(
              Modifier.size(36.dp).clip(CircleShape).background(colour(hex)).border(if (on) 3.dp else 1.dp, if (on) Color.White else Faint, CircleShape)
                .clickable { c.set("mangaFilterColor", hex) }.semantics { contentDescription = "Filter colour $hex" },
            )
          }
        }
        Amount("Strength", s.number("mangaFilterAlpha", 30), 5..100, 5, "%") { c.set("mangaFilterAlpha", it) }
        Choice(
          "Blend", s.text("mangaFilterBlend", "normal"),
          listOf("normal" to "Default", "multiply" to "Multiply", "screen" to "Screen", "overlay" to "Overlay", "lighten" to "Lighten", "darken" to "Darken"),
        ) { c.set("mangaFilterBlend", it) }
      }
      Choice("Tap zones", s.tapLayout, listOf("rightLeft" to "Left and right", "lshaped" to "L-shaped", "kindle" to "Kindle-ish", "edge" to "Edge", "off" to "Off")) { c.set(s.tapKey, it) }
      if (s.tapLayout != "off") {
        Choice("Invert tap zones", s.tapInvert, listOf("none" to "None", "horizontal" to "Left ↔ right", "vertical" to "Top ↔ bottom", "both" to "Both")) { c.set("mangaTapInvert", it) }
      }
      Choice("Orientation", s.orientation, listOf("free" to "Free", "portrait" to "Portrait", "landscape" to "Landscape")) { c.set("mangaOrientation", it) }
      Toggle("Volume keys turn pages", s.volumeKeys) { c.set("volumeKeys", it) }
      if (s.volumeKeys) Toggle("Invert volume keys", s.volumeKeysInverted) { c.set("volumeKeysInverted", it) }
      for ((key, label) in listOf("readerSkipRead" to "Skip read chapters", "readerSkipFiltered" to "Skip filtered chapters", "readerSkipDuplicates" to "Skip duplicate chapters")) {
        Toggle(label, s.on(key)) {
          c.set(key, it)
          onReopen()
        }
      }
    }
  }
}

internal fun openInBrowser(context: Context, url: String) {
  try {
    if (!url.startsWith("http")) throw IllegalArgumentException(url)
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
  } catch (_: Exception) {
    Toast.makeText(context, "Couldn't open this chapter's web page", Toast.LENGTH_SHORT).show()
  }
}
