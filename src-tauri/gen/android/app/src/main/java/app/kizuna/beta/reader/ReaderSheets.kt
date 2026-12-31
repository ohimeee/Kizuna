package app.kizuna.beta.reader

import android.content.Context
import android.widget.Toast
import app.kizuna.browser.WebActivity
import app.kizuna.browser.WebLook
import androidx.compose.ui.graphics.toArgb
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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt


/** Material icons (Apache 2.0), drawn here so the app doesn't carry the whole icon library. */
object ReaderIcons {
  private fun icon(path: String) = ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    .addPath(addPathNodes(path), fill = SolidColor(Color.White)).build()

  /** A Material Symbol as the web side uses them (viewBox "0 -960 960 960"). */
  private fun symbol(path: String) = ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 960f, viewportHeight = 960f)
    .addGroup(translationY = 960f).addPath(addPathNodes(path), fill = SolidColor(Color.White)).clearGroup().build()

  val Back by lazy { icon("M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z") }
  val Browser by lazy { icon("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z") }
  val Settings by lazy { icon("M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z") }
  val Chapters by lazy { icon("M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z") }
  val Bookmarked by lazy { icon("M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z") }
  val Bookmark by lazy { icon("M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15l-5-2.18L7 18V5h10v13z") }
  val Previous by lazy { icon("M6 6h2v12H6zm3.5 6l8.5 6V6z") }
  val Next by lazy { icon("M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z") }
  val ToTop by lazy { symbol("M190-780q-13 0-21.5-8.5T160-810q0-13 8.5-21.5T190-840h580q13 0 21.5 8.5T800-810q0 13-8.5 21.5T770-780H190Zm268.5 651.5Q450-137 450-150v-454L350-504q-9 9-21.5 9t-21.5-9q-9-9-9-21.5t9-21.5l152-152q5-5 10-7t11-2q6 0 11 2t10 7l147 147q9 9 9 21.5t-9 21.5q-9 9-21 9.5t-21-8.5l-96-96v454q0 13-8.5 21.5T480-120q-13 0-21.5-8.5Z") }
  val Translate by lazy { symbol("m584-197-38 98q-3 8-10.5 13.5T519-80q-16 0-25-13t-3-28l160-415q4-11 13.5-17.5T685-560h29q11 0 20.5 6.5T748-536l160 415q6 15-3 28t-25 13q-10 0-17.5-5.5T852-100l-38-97H584ZM363-401 183-222q-9 8-21 8.5t-21-8.5q-9-9-9-21t9-21l180-180q-51-53-85.5-107.5T183-660h65q16 43 43.5 85t72.5 88q46-48 85-117.5T505-740H70q-13 0-21.5-8.5T40-770q0-13 8.5-21.5T70-800h260v-50q0-13 8.5-21.5T360-880q13 0 21.5 8.5T390-850v50h260q13 0 21.5 8.5T680-770q0 13-8.5 21.5T650-740h-83q-17 78-61.5 159.5T406-443l102 104-24 63-121-125Zm242 149h188l-94-248-94 248Z") }
  val Delete by lazy { symbol("M261-120q-24.75 0-42.37-17.63Q201-155.25 201-180v-570h-11q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h158q0-13 8.63-21.5 8.62-8.5 21.37-8.5h204q12.75 0 21.38 8.62Q612-822.75 612-810h158q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5h-11v570q0 24.75-17.62 42.37Q723.75-120 699-120H261Zm438-630H261v570h438v-570ZM418.5-274.63q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm166 0q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63ZM261-750v570-570Z") }
  val Done by lazy { symbol("m421-389-98-98q-9-9-22-9t-23 10q-9 9-9 22t9 22l122 123q9 9 21 9t21-9l239-239q10-10 10-23t-10-23q-10-9-23.5-8.5T635-603L421-389Zm59 309q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Z") }
  val Download by lazy { symbol("M469-327q-5-2-10-7L308-485q-9-9.27-8.5-21.64.5-12.36 9.11-21.36 9.39-9 21.89-9t21.5 9l98 99v-341q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v341l99-99q8.8-9 20.9-8.5 12.1.5 21.49 9.5 8.61 9 8.61 21.5t-9 21.5L501-334q-5 5-10.13 7-5.14 2-11 2-5.87 0-10.87-2ZM220-160q-24 0-42-18t-18-42v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113h520v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113q0 24-18 42t-42 18H220Z") }
  val Info by lazy { symbol("M504.5-288.63q8.5-8.62 8.5-21.37v-180q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v180q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm-1-314.57q9.5-9.2 9.5-22.8 0-14.45-9.48-24.22-9.48-9.78-23.5-9.78t-23.52 9.78Q447-640.45 447-626q0 13.6 9.48 22.8 9.48 9.2 23.5 9.2t23.52-9.2ZM480.27-80q-82.74 0-155.5-31.5Q252-143 197.5-197.5t-86-127.34Q80-397.68 80-480.5t31.5-155.66Q143-709 197.5-763t127.34-85.5Q397.68-880 480.5-880t155.66 31.5Q709-817 763-763t85.5 127Q880-563 880-480.27q0 82.74-31.5 155.5Q817-252 763-197.68q-54 54.31-127 86Q563-80 480.27-80Zm.23-60Q622-140 721-239.5t99-241Q820-622 721.19-721T480-820q-141 0-240.5 98.81T140-480q0 141 99.5 240.5t241 99.5Zm-.5-340Z") }
  val Close by lazy { symbol("M480-438 270-228q-9 9-21 9t-21-9q-9-9-9-21t9-21l210-210-210-210q-9-9-9-21t9-21q9-9 21-9t21 9l210 210 210-210q9-9 21-9t21 9q9 9 9 21t-9 21L522-480l210 210q9 9 9 21t-9 21q-9 9-21 9t-21-9L480-438Z") }
  val Here by lazy { symbol("M450-72v-45q-137-14-228-105T117-450H72q-13 0-21.5-8.5T42-480q0-13 8.5-21.5T72-510h45q14-137 105-228t228-105v-45q0-13 8.5-21.5T480-918q13 0 21.5 8.5T510-888v45q137 14 228 105t105 228h45q13 0 21.5 8.5T918-480q0 13-8.5 21.5T888-450h-45q-14 137-105 228T510-117v45q0 13-8.5 21.5T480-42q-13 0-21.5-8.5T450-72Zm244.5-193.5Q784-355 784-480t-89.5-214.5Q605-784 480-784t-214.5 89.5Q176-605 176-480t89.5 214.5Q355-176 480-176t214.5-89.5Zm-321-108Q330-417 330-480t43.5-106.5Q417-630 480-630t106.5 43.5Q630-543 630-480t-43.5 106.5Q543-330 480-330t-106.5-43.5ZM544-416q26-26 26-64t-26-64q-26-26-64-26t-64 26q-26 26-26 64t26 64q26 26 64 26t64-26Zm-64-64Z") }
}

@Composable
internal fun IconAction(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
  IconButton(onClick, enabled = enabled) { Icon(icon, label, tint = Ink.copy(alpha = if (enabled) 1f else 0.35f)) }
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
internal fun Panel(onClose: () -> Unit, size: Modifier, side: Boolean = false, shade: Color = Color(0x99000000), content: @Composable ColumnScope.() -> Unit) {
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
        .background(MaterialTheme.colorScheme.surfaceContainerHigh, if (side) RectangleShape else RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
        .pointerInput(Unit) { detectTapGestures { } }
        .windowInsetsPadding(WindowInsets.safeDrawing.only(if (side) WindowInsetsSides.Vertical + WindowInsetsSides.Start else WindowInsetsSides.Bottom)),
    ) {
      // The same handle as the app's other sheets (Dialog.svelte).
      if (!side) Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 12.dp, bottom = 4.dp).size(32.dp, 4.dp).background(Faint.copy(alpha = 0.4f), CircleShape))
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
      Text(label, color = Ink, fontSize = 16.sp, modifier = Modifier.fillMaxWidth().clickable { run(action) }.padding(horizontal = 24.dp, vertical = 16.dp))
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
      Text("Chapters", color = Ink, fontSize = 17.sp, fontWeight = FontWeight.Medium)
      Text("${session.all.size}", color = Faint, fontSize = 13.sp)
    }
    LazyColumn(Modifier.weight(1f), list) {
      items(session.all, key = { it.id }) { item ->
        val here = item.id == currentId
        Row(
          Modifier.fillMaxWidth().background(if (here) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
            .clickable { if (here) onClose() else onPick(item.id) }.heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 10.dp),
          Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
          val ink = if (here) MaterialTheme.colorScheme.onSecondaryContainer else if (item.read) Ink.copy(alpha = 0.45f) else Ink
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
      TextButton(onClick = { scope.launch { list.scrollToItem(0) } }) { IconLabel(ReaderIcons.ToTop, "Scroll to top") }
      TextButton(onClick = { scope.launch { list.scrollToItem((at - 4).coerceAtLeast(0)) } }) { IconLabel(ReaderIcons.Here, "Current chapter") }
    }
  }
}

@Composable
private fun IconLabel(icon: ImageVector, label: String) {
  Icon(icon, null, Modifier.size(18.dp))
  Spacer(Modifier.width(8.dp))
  Text(label)
}

// ---- settings ----------------------------------------------------------------------------------
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Choice(label: String, value: String, options: List<Pair<String, String>>, onPick: (String) -> Unit) {
  Column(Modifier.padding(vertical = 4.dp)) {
    Text(label, color = Ink, fontSize = 14.sp)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      for ((v, text) in options) FilterChip(v == value, { if (v != value) onPick(v) }, { Text(text) })
    }
  }
}

@Composable
private fun Toggle(label: String, on: Boolean, onChange: (Boolean) -> Unit) {
  Row(Modifier.fillMaxWidth().clickable { onChange(!on) }.heightIn(min = 48.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Text(label, color = Ink, fontSize = 14.sp, modifier = Modifier.weight(1f))
    Switch(on, onChange)
  }
}

/** A slider that moves in steps of `by`. */
@Composable
private fun Amount(label: String, value: Int, range: IntRange, by: Int, unit: String, onChange: (Int) -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Text(label, color = Ink, fontSize = 14.sp)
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

private val RAINBOW = listOf(0xFFFF0000, 0xFFFFFF00, 0xFF00FF00, 0xFF00FFFF, 0xFF0000FF, 0xFFFF00FF, 0xFFFF0000).map { Color(it) }

/**
 * The filter's colour: the ready-made ones, or your own from three sliders. `onTry` shows a colour
 * while a slider moves, `onPick` saves it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterColour(picked: String, onTry: (String) -> Unit, onPick: (String) -> Unit) {
  var custom by remember { mutableStateOf(picked !in FILTER_COLOURS) }
  // Kept here and not worked out from `picked`: black and grays have no hue to go back to.
  var hsv by remember { mutableStateOf(hsvOf(picked)) }
  FlowRow(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Arrangement.spacedBy(8.dp)) {
    for (hex in FILTER_COLOURS) {
      Swatch(SolidColor(colour(hex)), !custom && hex == picked, "Filter colour $hex") {
        custom = false
        onPick(hex)
      }
    }
    Swatch(Brush.sweepGradient(RAINBOW), custom, "Custom filter colour") {
      if (!custom) hsv = hsvOf(picked)
      custom = true
    }
  }
  if (!custom) return
  val (h, sat, v) = hsv
  val part = @Composable { label: String, value: Float, max: Float, track: List<Color>, change: (Float) -> FloatArray ->
    ColourSlider(label, value, max, track, { hsv = change(it); onTry(hexOf(hsv)) }) { onPick(hexOf(hsv)) }
  }
  part("Hue", h, 360f, RAINBOW) { floatArrayOf(it, hsv[1], hsv[2]) }
  part("Saturation", sat, 1f, listOf(Color.hsv(h, 0f, v), Color.hsv(h, 1f, v))) { floatArrayOf(hsv[0], it, hsv[2]) }
  part("Brightness", v, 1f, listOf(Color.Black, Color.hsv(h, sat, 1f))) { floatArrayOf(hsv[0], hsv[1], it) }
}

private fun hsvOf(hex: String) = FloatArray(3).also { android.graphics.Color.colorToHSV(colour(hex).toArgb(), it) }

/** "#rrggbb", the only form the web reader's colour field takes. */
private fun hexOf(hsv: FloatArray) = "#" + (android.graphics.Color.HSVToColor(hsv) and 0xFFFFFF).toString(16).padStart(6, '0')

@Composable
private fun Swatch(fill: Brush, on: Boolean, label: String, onClick: () -> Unit) {
  Box(
    Modifier.size(36.dp).clip(CircleShape).background(fill).border(if (on) 3.dp else 1.dp, if (on) Ink else Faint, CircleShape)
      .clickable(onClick = onClick).semantics { contentDescription = label },
  )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ColourSlider(label: String, value: Float, max: Float, track: List<Color>, onChange: (Float) -> Unit, onDone: () -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically) {
    Text(label, color = Ink, fontSize = 14.sp, modifier = Modifier.width(88.dp))
    Slider(
      value, onChange, Modifier.weight(1f).semantics { contentDescription = label }, onValueChangeFinished = onDone, valueRange = 0f..max,
      track = { Box(Modifier.fillMaxWidth().height(12.dp).background(Brush.horizontalGradient(track), CircleShape).border(1.dp, Faint, CircleShape)) },
    )
  }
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
      Choice("Panel background", if (s.darkPanels) "dark" else "light", listOf("light" to "Light", "dark" to "Dark")) { c.set("mangaPanels", it) }
      Amount("Dim", s.number("mangaDim", 0), 0..80, 5, "%") { c.set("mangaDim", it) }
      Toggle("Grayscale", s.on("mangaGrayscale")) { c.set("mangaGrayscale", it) }
      Toggle("Invert colours", s.on("mangaInvert")) { c.set("mangaInvert", it) }
      if (s.paged) {
        Choice("Flash on page turn (e-ink)", s.text("mangaFlash", "off"), listOf("off" to "Off", "black" to "Black", "white" to "White", "whiteblack" to "White, black")) { c.set("mangaFlash", it) }
      }
      Toggle("Colour filter", s.on("mangaColorFilter")) { c.set("mangaColorFilter", it) }
      if (s.on("mangaColorFilter")) {
        FilterColour(s.text("mangaFilterColor", "#ff9800"), { s.put("mangaFilterColor", it) }) { c.set("mangaFilterColor", it) }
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

/** The chapter's page on its site, inside the app. */
internal suspend fun openWebPage(context: Context, id: Long, session: ReaderSession) {
  val page = withContext(Dispatchers.IO) { runCatching { ReaderNative.webPage(id) }.getOrDefault("") }
  val url = page.ifEmpty { session.item(id)?.url.orEmpty() }
  val t = readerColours(session.dark, session.theme)
  val colours = intArrayOf(t.surfaceContainer.toArgb(), t.onSurface.toArgb(), t.onSurfaceVariant.toArgb(), t.primary.toArgb())
  if (!WebActivity.open(context, url, WebLook(session.dark, colours, session.secure, session.lockAfterMinutes))) {
    Toast.makeText(context, "This chapter doesn't have a web page", Toast.LENGTH_SHORT).show()
  }
}
