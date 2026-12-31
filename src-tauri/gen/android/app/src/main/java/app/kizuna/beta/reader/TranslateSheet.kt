package app.kizuna.beta.reader

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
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
  var highOffered by remember { mutableStateOf(false) }
  var info by remember { mutableStateOf(false) }

  LaunchedEffect(fastFirst) {
    try {
      val reply = withContext(Dispatchers.IO) { ReaderNative.translateLanguages(from, false) }
      highOffered = reply.highOffered
      if (!reply.highOffered) high = false
      if (reply.highOffered) allHigh = withContext(Dispatchers.IO) { ReaderNative.translateLanguages(from, true, fastFirst) }.all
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
      withContext(Dispatchers.IO) { ReaderNative.translateDownload(from, to, high, fastFirst) }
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
        About(highOffered)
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
      if (highOffered) Row(
        Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(28.dp)).border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(28.dp)),
      ) {
        for ((value, label) in listOf(false to "Fast", true to "High quality")) {
          val here = value == high
          val ink = if (here) MaterialTheme.colorScheme.onSecondaryContainer else Faint
          val its = (if (value) allHigh else allFast)?.find { it.code == to }
          Column(
            Modifier.weight(1f).background(if (here) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
              .clickable(enabled = !downloading) { high = value; error = null }.padding(vertical = 9.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            Text(label, color = ink, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            if (its != null) Text(if (its.here) "✓ On phone" else sizeOf(its.size), color = ink.copy(alpha = 0.8f), fontSize = 12.sp)
          }
        }
      }
      if (high && highOffered) Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text("Show Fast first", color = Ink, fontSize = 16.sp)
        Switch(fastFirst, { fastFirst = it; c.set("translateFastFirst", it) }, enabled = !downloading)
      }
      val wide = Modifier.fillMaxWidth().height(48.dp)
      if (on && to == session.translateTo && high == session.translateHigh && picked?.here != false) {
        FilledTonalButton({ c.showIn(""); onClose() }, wide) { Text("Show original") }
      } else {
        Button({
          error = null
          percent = 0
          if (picked?.here == true) {
            c.showIn(to, high)
            onClose()
          } else downloading = true
        }, wide, enabled = picked != null && !downloading) { Text(if (downloading) "Downloading… $percent%" else if (picked != null && !picked.here) "Download ${if (high) "High quality" else "Fast ${nameOf(to)}"} · ${sizeOf(picked.size)}" else if (high) "Translate with High quality" else "Translate with Fast") }
      }
      error?.let { Text(it, Modifier.fillMaxWidth().padding(top = 12.dp), color = MaterialTheme.colorScheme.error, fontSize = 13.sp, textAlign = TextAlign.Center) }
    }
  }
}

@Composable
private fun About(high: Boolean) {
  val lines = listOfNotNull(
    "Fast" to "A page in seconds. Mozilla's translator, about 25 MB per language, plus about 24 MB once to read pages.",
    if (high) "High quality" to "More accurate, but slower, and it uses more battery. Tencent's Hy-MT3, 1.3 GB once for every language." else null,
    if (high) "Show Fast first" to "Pages appear in the fast translation, then in the better one before you reach them. Off: you see the original page until High quality is ready." else null,
    "What stays as it is" to "Sound effects and lettering that's part of the art, the title's logo and credits.",
    "Downloads" to "See and delete them in More, Data and storage, Translation downloads.",
    "Private and offline" to "Everything is read and translated on your phone. Names and jokes can come out wrong.",
  )
  Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(14.dp)) {
    for ((title, text) in lines) Column {
      Text(title, color = Ink, fontSize = 14.sp, fontWeight = FontWeight.Medium)
      Text(text, color = Faint, fontSize = 14.sp)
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
