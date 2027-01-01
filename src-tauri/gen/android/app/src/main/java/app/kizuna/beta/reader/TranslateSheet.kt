package app.kizuna.beta.reader

import androidx.activity.compose.BackHandler
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Box
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.TextButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

private fun nameOf(code: String): String = Locale.forLanguageTag(if (code == "tl") "fil" else code).getDisplayName(Locale.ENGLISH).ifEmpty { code }

/** What the button downloads, by name. */
private fun missing(size: Long, reader: Long, high: Boolean, highHere: Boolean, language: String) = when {
  high && !highHere -> "High quality"
  size > reader -> "Fast $language"
  else -> "page reader"
}

private fun sizeOf(bytes: Long) = if (bytes >= 1_000_000_000) "%.1f GB".format(bytes / 1e9) else "${(bytes + 500_000) / 1_000_000} MB"

/** The phone's language, as the models name it (language.ts baseLanguage). */
private fun phoneLanguage(): String {
  val l = Locale.getDefault()
  return when (l.language) {
    "zh" -> if (l.script == "Hant" || l.country in setOf("TW", "HK", "MO")) "zh-Hant" else "zh-Hans"
    "fil" -> "tl"
    "no" -> "nb"
    "in" -> "id"
    "iw" -> "he"
    else -> l.language
  }
}

/** The manga reader's Translate, as the novel reader's (TranslateSheet.svelte): pick a language, download
 *  it once, and this title's pages are shown translated until it's turned off here. */
@Composable
internal fun TranslateSheet(c: ReaderController, session: ReaderSession, onClose: () -> Unit) {
  val from = session.sourceLanguage
  val on = session.translateTo.isNotEmpty()
  var allFast by remember { mutableStateOf<List<ReaderNative.Language>?>(null) }
  var allHigh by remember { mutableStateOf<List<ReaderNative.Language>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var to by remember { mutableStateOf(session.text("translateTo", "")) }
  var picking by remember { mutableStateOf(false) }
  var downloading by remember { mutableStateOf(false) }
  var percent by remember { mutableIntStateOf(0) }
  var high by remember { mutableStateOf(session.translateHigh) }
  var fastFirst by remember { mutableStateOf(session.translateFastFirst) }
  var several by remember { mutableStateOf(session.translateSeveral) }
  var ahead by remember { mutableIntStateOf(session.translateChaptersAhead) }
  var highOffered by remember { mutableStateOf(false) }
  var highHere by remember { mutableStateOf(false) }
  var reader by remember { mutableStateOf(0L) }
  /** Raised to ask again what's on the phone. */
  var asked by remember { mutableIntStateOf(0) }
  var info by remember { mutableStateOf(false) }

  LaunchedEffect(asked) {
    try {
      val reply = withContext(Dispatchers.IO) { ReaderNative.translateLanguages(from, false) }
      highOffered = reply.highOffered
      highHere = reply.highHere
      reader = reply.reader
      if (!reply.highOffered) high = false
      if (reply.highOffered) allHigh = withContext(Dispatchers.IO) { ReaderNative.translateLanguages(from, true) }.all
      allFast = reply.all
      if (reply.all.none { it.code == to }) to = phoneLanguage().takeIf { p -> reply.all.any { it.code == p } } ?: ""
    } catch (e: ReaderException) {
      error = e.message
    }
  }
  // Here and not in a scope of the button: closing the sheet ends the wait, not the download.
  LaunchedEffect(downloading) {
    if (!downloading) return@LaunchedEffect
    val watch = launch {
      while (true) {
        percent = withContext(Dispatchers.IO) { ReaderNative.translateProgress() }
        delay(300)
      }
    }
    try {
      withContext(Dispatchers.IO) { ReaderNative.translateDownload(from, to, high) }
      c.showIn(to, high)
      onClose()
    } catch (e: CancellationException) {
      throw e
    } catch (e: ReaderException) {
      error = "Couldn't download ${nameOf(to)}: ${e.message}"
    } finally {
      watch.cancel()
      downloading = false
    }
  }

  val all = if (high) allHigh else allFast
  val picked = all?.find { it.code == to }
  Panel(onClose, Modifier.widthIn(max = 520.dp).fillMaxWidth().then(if (picking) Modifier.fillMaxHeight(0.75f) else Modifier)) {
    if (picking) {
      BackHandler { picking = false }
      Languages(all.orEmpty(), to) {
        to = it
        picking = false
        error = null
        if (on && all?.find { l -> l.code == it }?.here == true) c.showIn(it, high)
      }
      return@Panel
    }
    Column(Modifier.padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 24.dp)) {
      Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(if (info) "About translation" else "Translate", color = Ink, fontSize = 22.sp)
        IconButton({ info = !info }) { Icon(if (info) ReaderIcons.Close else ReaderIcons.Info, if (info) "Back" else "About translation", tint = Faint) }
      }
      if (info) {
        BackHandler { info = false }
        Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState())) {
          About(highOffered)
          Downloads { gone ->
            // What's on the screen may just have lost its translator.
            if (on && (gone.kind == "pages" || gone.kind == "high" && session.translateHigh || gone.kind == "fast" && gone.name.endsWith("_$to"))) c.showIn("")
            asked++
          }
        }
        return@Column
      }
      Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        val box = Modifier.weight(1f).height(68.dp).clip(RoundedCornerShape(12.dp))
        Side("From", nameOf(from), false, box.border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)))
        Text("›", color = Faint, fontSize = 22.sp)
        Side(
          "To", if (to.isEmpty()) "Choose" else nameOf(to), true,
          box.background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable(enabled = all != null && !downloading) { picking = true },
        )
      }
      if (highOffered) Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
        for (value in listOf(false, true)) {
          // The translator alone; what reads the pages is named on the button.
          val its = (if (value) allHigh else allFast)?.find { it.code == to }
          val left = if (value && highHere) 0 else (its?.size ?: 0) - reader
          Quality(
            if (value) "High quality" else "Fast", if (value) "More accurate" else "A page in seconds", value == high,
            if (its == null) null else maxOf(0, left), Modifier.weight(1f), !downloading,
          ) { high = value; error = null }
        }
      }
      if (high && highOffered) Column(Modifier.padding(bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
          Text("Show Fast first", color = Ink, fontSize = 16.sp)
          Switch(fastFirst, { fastFirst = it; c.set("translateFastFirst", it) }, enabled = !downloading)
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
          Column(Modifier.weight(1f)) {
            Text("Several at once", color = Ink, fontSize = 16.sp)
            Text("Faster, but can slow down or heat up weaker phones", color = Faint, fontSize = 13.sp)
          }
          Switch(several, { several = it; c.set("translateSeveral", it) }, enabled = !downloading)
        }
      }
      Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        Text("Chapters ahead", color = Ink, fontSize = 16.sp)
        Text(
          if (ahead > 1) "Your phone can get hot, and it uses a lot more battery" else "Translated while you read, so they're ready when you get there",
          color = if (ahead > 1) MaterialTheme.colorScheme.error else Faint, fontSize = 13.sp,
        )
        Row(Modifier.padding(top = 4.dp), Arrangement.spacedBy(8.dp)) {
          for (n in listOf(0, 1, 2, 3, 5)) FilterChip(n == ahead, { ahead = n; c.set("translateChaptersAhead", n) }, { Text(if (n == 0) "None" else "$n") })
        }
      }
      val wide = Modifier.fillMaxWidth().height(48.dp)
      if (on && to == session.translateTo && high == session.translateHigh && picked?.here != false) {
        FilledTonalButton({ c.showIn(""); onClose() }, wide) { Text("Show original") }
      } else if (downloading) {
        Filling("Downloading… $percent%", percent, wide)
      } else {
        Button({
          error = null
          percent = 0
          when {
            picked == null -> picking = true
            picked.here -> { c.showIn(to, high); onClose() }
            else -> downloading = true
          }
        }, wide, enabled = all != null) {
          Text(
            if (picked == null) "Choose a language"
            else if (!picked.here) "Download ${missing(picked.size, reader, high, highHere, nameOf(to))} · ${sizeOf(picked.size)}"
            else if (high) "Translate with High quality" else "Translate with Fast",
          )
        }
      }
      error?.let { Text(it, Modifier.fillMaxWidth().padding(top = 12.dp), color = MaterialTheme.colorScheme.error, fontSize = 13.sp, textAlign = TextAlign.Center) }
    }
  }
}

/** A button's shape that fills up from the left; the words change colour where it has. */
@Composable
private fun Filling(text: String, percent: Int, modifier: Modifier) {
  val scheme = MaterialTheme.colorScheme
  val done by animateFloatAsState(percent / 100f, tween(600, easing = LinearEasing), label = "download")
  Box(modifier.clip(CircleShape).background(scheme.surfaceContainerHighest).semantics { progressBarRangeInfo = ProgressBarRangeInfo(percent / 100f, 0f..1f) }, Alignment.Center) {
    Text(text, color = Ink, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    Box(Modifier.matchParentSize().drawWithContent { clipRect(right = size.width * done) { this@drawWithContent.drawContent() } }.background(scheme.primary).clearAndSetSemantics {}, Alignment.Center) {
      Text(text, color = scheme.onPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
  }
}

@Composable
private fun About(high: Boolean) {
  val lines = listOfNotNull(
    "Fast" to "A page in seconds. Mozilla's translator, about 25 MB per language, plus about 24 MB once to read pages.",
    if (high) "High quality" to "More accurate, but slower, and it uses more battery. Tencent's Hy-MT3, 1.3 GB once for every language." else null,
    if (high) "Show Fast first" to "Pages appear in the fast translation, then in the better one before you reach them. Off: you see the original page until High quality is ready." else null,
    if (high) "Several at once" to "High quality works on four pages together, up to twice as fast in all. It takes more memory and battery: turn it off if your phone gets hot or slow." else null,
    "Chapters ahead" to "Once this chapter is done, the next ones are translated too. It waits while you're in another app or the phone is too hot. Every chapter more takes battery and makes the phone warmer.",
    "What stays as it is" to "Sound effects and lettering that's part of the art, the title's logo and credits.",
    "Private and offline" to "Everything is read and translated on your phone. Names and jokes can come out wrong.",
  )
  Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(14.dp)) {
    for ((title, text) in lines) Column {
      Text(title, color = Ink, fontSize = 14.sp, fontWeight = FontWeight.Medium)
      Text(text, color = Faint, fontSize = 14.sp)
    }
  }
}

/** What's on the phone, by translator, each with its delete button. */
@Composable
private fun Downloads(onDeleted: (ReaderNative.Stored) -> Unit) {
  var all by remember { mutableStateOf<List<ReaderNative.Stored>>(emptyList()) }
  var asked by remember { mutableIntStateOf(0) }
  var why by remember { mutableStateOf(false) }
  val scope = rememberCoroutineScope()
  LaunchedEffect(asked) { all = withContext(Dispatchers.IO) { runCatching { ReaderNative.translateStored() }.getOrDefault(emptyList()) } }
  if (all.isEmpty()) return
  Text("Downloads", Modifier.padding(top = 24.dp), color = Ink, fontSize = 18.sp)
  for ((kind, title) in listOf("high" to "High quality", "fast" to "Fast", "pages" to "Manga pages", "part" to "Unfinished")) {
    val some = all.filter { it.kind == kind }
    if (some.isEmpty()) continue
    Text(title, Modifier.padding(top = 14.dp), color = MaterialTheme.colorScheme.primary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    for (it in some) {
      val name = when (kind) {
        "high" -> "Every language"
        "fast" -> nameOf(it.name.substringAfter('_')) + it.name.substringBefore('_').let { from -> if (from == "en") "" else " from ${nameOf(from)}" }
        "pages" -> "Page reader"
        else -> "Stopped download"
      }
      Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name, color = Ink, fontSize = 16.sp)
            if (kind == "pages") IconButton({ why = !why }, Modifier.size(36.dp)) { Icon(ReaderIcons.Info, "What is the page reader?", Modifier.size(18.dp), tint = if (why) MaterialTheme.colorScheme.primary else Faint) }
          }
          Text(sizeOf(it.size), color = Faint, fontSize = 13.sp)
        }
        IconButton({
          scope.launch {
            withContext(Dispatchers.IO) { runCatching { ReaderNative.translateDelete(it.name) } }
            asked++
            onDeleted(it)
          }
        }) { Icon(ReaderIcons.Delete, "Delete $name", tint = Faint) }
      }
      if (kind == "pages" && why) Text(
        "Finds the speech bubbles on a manga page and reads the words in them. Fast and High quality both need it for manga; novels don't. If you delete it, it's downloaded again the next time you translate manga.",
        Modifier.fillMaxWidth().padding(top = 4.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(14.dp, 10.dp),
        color = Ink, fontSize = 14.sp,
      )
    }
  }
  DeleteAll(all.sumOf { it.size }) {
    val gone = all
    scope.launch {
      withContext(Dispatchers.IO) { for (it in gone) runCatching { ReaderNative.translateDelete(it.name) } }
      asked++
      gone.forEach(onDeleted)
    }
  }
}

/** One of the two translators to choose from. `left`: bytes to download, 0 = on the phone. */
@Composable
private fun Quality(name: String, note: String, on: Boolean, left: Long?, modifier: Modifier, enabled: Boolean, onPick: () -> Unit) {
  val scheme = MaterialTheme.colorScheme
  val shape = RoundedCornerShape(12.dp)
  val ink = if (on) scheme.onSecondaryContainer else Ink
  Column(
    modifier.clip(shape).background(if (on) scheme.secondaryContainer else scheme.surfaceContainerHighest)
      .then(if (on) Modifier.border(2.dp, scheme.primary, shape) else Modifier)
      .clickable(enabled = enabled, onClick = onPick).heightIn(min = 68.dp).padding(start = 16.dp, end = 12.dp, top = 11.dp, bottom = 11.dp),
    Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
  ) {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
      Text(name, color = ink, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1)
      if (left == 0L) Icon(ReaderIcons.Done, "On this phone", Modifier.size(18.dp), tint = scheme.primary)
      else if (left != null) Row(verticalAlignment = Alignment.CenterVertically) {
        Text(sizeOf(left), color = ink.copy(alpha = 0.75f), fontSize = 12.sp)
        Icon(ReaderIcons.Download, null, Modifier.padding(start = 3.dp).size(16.dp), tint = ink.copy(alpha = 0.75f))
      }
    }
    Text(note, color = ink.copy(alpha = 0.75f), fontSize = 12.sp)
  }
}

/** "Delete all", which asks before it does. */
@Composable
private fun DeleteAll(size: Long, onDelete: () -> Unit) {
  var sure by remember { mutableStateOf(false) }
  val error = MaterialTheme.colorScheme.error
  if (!sure) {
    TextButton({ sure = true }, Modifier.fillMaxWidth().padding(top = 8.dp)) { Text("Delete all · ${sizeOf(size)}", color = error) }
    return
  }
  Column(Modifier.fillMaxWidth().padding(top = 12.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(16.dp, 12.dp)) {
    Text("Delete Fast, High quality and everything else here? You can download it again.", color = Ink, fontSize = 14.sp)
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), Arrangement.spacedBy(8.dp, Alignment.End)) {
      TextButton({ sure = false }) { Text("Cancel") }
      Button({ sure = false; onDelete() }, colors = ButtonDefaults.buttonColors(containerColor = error, contentColor = MaterialTheme.colorScheme.onError)) { Text("Delete all") }
    }
  }
}

@Composable
private fun Side(label: String, name: String, open: Boolean, modifier: Modifier) {
  Row(modifier.padding(horizontal = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) {
      Text(label, color = Faint, fontSize = 12.sp)
      Text(name, color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    if (open) Text("▾", color = Faint, fontSize = 16.sp)
  }
}

@Composable
private fun Languages(all: List<ReaderNative.Language>, picked: String, onPick: (String) -> Unit) {
  var find by remember { mutableStateOf("") }
  Text("Translate to", Modifier.padding(start = 24.dp, top = 12.dp, bottom = 8.dp), color = Ink, fontSize = 22.sp)
  OutlinedTextField(find, { find = it }, Modifier.fillMaxWidth().padding(horizontal = 24.dp), placeholder = { Text("Find a language") }, singleLine = true, shape = RoundedCornerShape(12.dp))
  val found = all.map { it to nameOf(it.code) }.filter { it.second.contains(find.trim(), ignoreCase = true) }.sortedBy { it.second }
  LazyColumn(Modifier.padding(top = 8.dp)) {
    for ((title, here) in listOf("On this phone" to true, "To download" to false)) {
      val list = found.filter { it.first.here == here }
      if (list.isEmpty()) continue
      item(key = title) { Text(title, Modifier.padding(start = 24.dp, top = 16.dp, bottom = 4.dp), color = MaterialTheme.colorScheme.primary, fontSize = 14.sp, fontWeight = FontWeight.Medium) }
      items(list, key = { it.first.code }) { (l, name) ->
        val on = l.code == picked
        val ink = if (on) MaterialTheme.colorScheme.onSecondaryContainer else Ink
        Row(
          Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (on) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
            .clickable { onPick(l.code) }.heightIn(min = 48.dp).padding(horizontal = 12.dp),
          Arrangement.SpaceBetween, Alignment.CenterVertically,
        ) {
          Text(name, color = ink, fontSize = 16.sp)
          if (!l.here) Text(sizeOf(l.size), color = Faint, fontSize = 13.sp)
        }
      }
    }
  }
}
