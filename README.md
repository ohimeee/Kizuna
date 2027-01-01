<div align="center">

<img src="./docs/art/print.gif" width="100%" alt="A woodblock print being pulled: two books tied with a red cord to a phone, under a full moon"/>

<img src="./assets/icon.png" width="104" alt="Kizuna icon"/>

# Kizuna

### Light novels and manga, bound together in one Android app.

Free and open source. No ads, no account. Rebuilt from the ground up in Rust, alongside
[Kizuna Desktop](https://github.com/ohimeee/Kizuna-Desktop) for Windows and
[Kizuna for iOS](https://github.com/ohimeee/Kizuna-iOS).

<a href="https://github.com/ohimeee/Kizuna/releases/latest"><img src="https://img.shields.io/badge/Download-APK-b8322a?style=for-the-badge&logo=android&logoColor=efe6d1&labelColor=2c4a78" alt="Download the APK"/></a>

[![Latest release](https://img.shields.io/github/v/release/ohimeee/Kizuna?label=release&labelColor=2c4a78&color=b8322a)](https://github.com/ohimeee/Kizuna/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/ohimeee/Kizuna/total?labelColor=2c4a78&color=b8322a)](https://github.com/ohimeee/Kizuna/releases)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache%202.0-b8322a?labelColor=2c4a78)](/LICENSE)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-b8322a?labelColor=2c4a78)](https://github.com/ohimeee/Kizuna/releases/latest)
[![Rust + Tauri 2 + Svelte 5](https://img.shields.io/badge/Rust_·_Tauri_2_·_Svelte_5-efe6d1?labelColor=2c4a78&logo=rust&logoColor=efe6d1)](#building-from-source)

**[Download](#download)** · **[Features](#what-it-does)** · **[Translation](#translation)** · **[Coming from Mihon?](#coming-from-mihon)** · **[Build from source](#building-from-source)**

</div>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

<p align="center"><img src="./docs/art/plate-novels.jpg" width="100%" alt="Four screens: the library, a novel's details, the novel reader in sepia, and browsing Royal Road"/></p>

## Why Kizuna?

Kizuna (絆) means *bond*. Most readers keep two apps: one for web novels, one for manga. Kizuna ties
them together: one library, one set of categories, one history, one update check.

* **One app for everything you read.** Novels and manga share the library, unread badges, updates and
  history.
* **A novel reader made for long sessions.** Fonts, size, spacing, reading colours, bionic reading and
  auto-scroll, with a battery, clock and progress strip so you never have to leave it.
* **Manga the way you already read it.** Add the Mihon extension repos you use and install extensions in
  the app. Read paged or as a long strip.
* **Read it in your language.** Novels, manga, manhwa and manhua are translated on your phone, offline.
* **Your own files too.** Point it at a folder of `.cbz`, `.zip`, `.epub` or image folders.
* **Light on your phone.** A Rust core does the fetching, caching, downloads and backups, so the
  interface stays small and quick.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

<p align="center"><img src="./docs/art/plate-manga.jpg" width="100%" alt="Four screens: the local source with six series, a manga's details, the long-strip reader, and the theme picker"/></p>

## What it does

<table>
<tr>
<td width="34%"><img src="./docs/art/vignette-reading.png" width="100%" alt=""/></td>
<td>

### Reading

* **Novel reader:** font family and size (or your own font files), line height, padding, alignment,
  reading colours or your own, bionic reading, auto-scroll, keep-screen-on and a seek bar.
  The next chapter is fetched while you read, so moving on is instant.
* **Manga reader:** built natively for Android. Left to right, right to left, vertical or long strip, with
  zoom, border cropping and colour filters. Pages load ahead of you, and the next chapter's first pages
  are ready before you get there.
* **Dark panels:** the white space between panels can turn dark for reading at night, while the art and the
  speech bubbles stay as drawn. It works best on pages with clear frames; bubbles and skies without an
  outline can turn dark with it, so it's a switch in the reader.
* Pull up at the end of a chapter for the next one; pull down at the top for the previous one.
* Incognito mode keeps what you read out of your history.

</td>
</tr>
<tr>
<td>

### Library

* Categories, sorting, unread and downloaded badges.
* Long-press to select titles or chapters: select all, or a range.
* Background updates with new-chapter notifications.
* Offline downloads for novels and manga that keep going in the background, and a "downloaded only"
  mode for when you're offline.
* A download queue grouped by title: drag to change what comes first.
* History, updates and reading statistics.

</td>
<td width="34%"><img src="./docs/art/vignette-library.png" width="100%" alt=""/></td>
</tr>
<tr>
<td width="34%"><img src="./docs/art/vignette-sources.png" width="100%" alt=""/></td>
<td>

### Sources

* Novel sources from the Kizuna plugin list, plus Kizuna's own manga sources.
* Manga from any Mihon extension repo you add. No repos are built in.
* A **local source** for manga files on your phone, pinned at the top of Browse.
* Global search across every source at once.
* Each source's own filters: genres and tags to include or exclude, status, rating, length and sort order.
* Open any title or chapter on its site, inside the app or in your browser.
* Sites behind a Cloudflare check open in a browser view where you solve it yourself. The app never
  tries to get around it.

</td>
</tr>
<tr>
<td>

### Your data

* Backups you make and restore yourself, plus automatic backups.
* Sync with [Kizuna for Windows](https://github.com/ohimeee/Kizuna-Desktop) through your own Google Drive:
  library, progress and history, kept in a hidden app folder. Kizuna can't see your other files.
* App lock with your phone's screen lock, and a secure screen that hides the app in Recents.
* The app updates itself from this repo's releases.
* 15 themes, each in light, dark and pure black.

</td>
<td width="34%"><img src="./docs/art/vignette-data.png" width="100%" alt=""/></td>
</tr>
</table>

<p align="center"><img src="./docs/art/plate-themes.jpg" width="100%" alt="The library in four themes: Kizuna, Kizuna dark, Catppuccin and Green Apple"/></p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

<p align="center"><img src="./docs/art/plate-translate.jpg" width="100%" alt="Four screens of the same comic: as published on white, with dark space between the panels, translated into French, and the Translate sheet"/></p>

<p align="center"><sub>Comic: <a href="https://www.peppercarrot.com">Pepper&amp;Carrot</a> by David Revoy, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. The French was made by Kizuna.</sub></p>

## Translation

Tap the translate icon in the reader, pick a language, and keep reading. Everything happens on your
phone: no account, no key, no limit, and no page or chapter is sent anywhere.

| | Fast | High quality |
| --- | --- | --- |
| **Made for** | Reading right away | The most natural sentences |
| **Speed** | A chapter or a page in seconds | A page in several seconds, a chapter in minutes |
| **Download** | About 25 MB per language | 1.3 GB once, for every language |
| **Phone** | Any | 64-bit, 8 GB of memory or more |
| **Translator** | Mozilla's, the one in Firefox | Tencent's Hy-MT3 1.8B |

* **Both together.** With High quality, the fast translation is there first and the better one takes its
  place where you aren't looking. Prefer to wait? Switch that off.
* **Manga pages too.** Kizuna finds the speech bubbles, reads them, and letters the translation back
  inside, following the size, colour, slant and glow of the original where it can. Pages can be in
  Latin letters, Korean, Japanese or Chinese. This needs another 24 MB or so, once.
* **Ready before you are.** While you read manga, the rest of the chapter and the next ones are translated
  too, as many as you choose. Or hold chapters in a title's list and translate them for later: they're
  downloaded, worked through in a queue while you use other apps, and open translated without internet.
* **New chapters by themselves,** if you like: downloaded and translated for the titles you read translated.
* **Left as drawn.** Sound effects, title logos and credits stay the way the artist made them.
* **You decide what stays.** Each translator's downloads are listed with their size under
  **More → Data and storage**, to delete one by one or all at once.

High quality is hard work for a phone: a chapter with a lot of text can take several minutes, and the
phone gets warm. Long queues are best left to run while it charges.

It's a machine translation: names and jokes can come out wrong. When there's an official release in
your language, that's the better read.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

## Coming from Mihon?

<p align="center"><img src="./docs/art/mihon-steps.jpg" width="100%" alt="1. Back up in Mihon, a fork, or the old Kizuna. 2. Restore: More, Data, Restore backup. 3. Keep reading: library, history and repos come along."/></p>

Kizuna reads Mihon's `.tachibk` backups. Make a backup in the app you use now (Mihon, a Mihon fork or
the earlier Kizuna), then in Kizuna open **More → Data → Restore backup**. Your library, categories,
read chapters, history and extension repos come across, and restoring again never loses progress.

Already keep a Mihon `local` folder? Open **Browse → Manga → Local source** and choose it. The layout is
the same: one folder per series, with `cover.jpg` and `details.json` if you have them.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

## Download

<div align="center">

<a href="https://github.com/ohimeee/Kizuna/releases/latest"><img src="https://img.shields.io/badge/Download-APK-b8322a?style=for-the-badge&logo=android&logoColor=efe6d1&labelColor=2c4a78" alt="Download the APK"/></a>

</div>

On the [latest release](https://github.com/ohimeee/Kizuna/releases/latest), download the `.apk` for your
phone and open it. Android asks once to allow installs from your browser or file manager; allow it, then tap
**Install**. Needs Android 8.0 or later.

| File | For |
| --- | --- |
| `arm64-v8a` | Almost every phone. Start with this one. |
| `armeabi-v7a` | Older 32-bit phones, when Android says the first one isn't compatible. |
| `x86_64` | Emulators and some Chromebooks. |

After that, Kizuna tells you when there's an update and installs it for you.

## Support

<table>
<tr>
<td width="34%"><img src="./docs/art/vignette-settle.png" width="100%" alt=""/></td>
<td>

Kizuna is free and always will be. If it makes your reading better, you can buy the developer a tea on
Ko-fi. Nothing in the app changes or unlocks.

[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-Support_Kizuna-b8322a?logo=ko-fi&logoColor=efe6d1&labelColor=2c4a78)](https://ko-fi.com/kizunaorg)

A ⭐ on GitHub helps too: it's how other readers find the app.

</td>
</tr>
</table>

## Questions or suggestions?

Everything goes through GitHub (a free account is all you need), or the in-app report form under
**More → Help**.

| You want to… | Do this |
| --- | --- |
| Report something broken | [Open a bug report](https://github.com/ohimeee/Kizuna/issues/new?labels=bug&title=Bug%3A+): what you did, what happened, and your app version (More → About). |
| Suggest a feature or a source | [Share your idea](https://github.com/ohimeee/Kizuna/issues/new?labels=enhancement&title=Idea%3A+). |
| Ask a question | [Ask here](https://github.com/ohimeee/Kizuna/issues/new?labels=question&title=Question%3A+), after a look through the [existing ones](https://github.com/ohimeee/Kizuna/issues?q=is%3Aissue). |
| Something in the Windows app | Use the [Kizuna Desktop issues](https://github.com/ohimeee/Kizuna-Desktop/issues). |

## Building from source

<details>
<summary>Requirements and commands</summary>

You need Node.js 20 or later, Rust (stable) with the `aarch64-linux-android`,
`armv7-linux-androideabi` and `x86_64-linux-android` targets, the Android SDK and NDK, and JDK 17 or later.

```sh
npm install
bash scripts/android-build.sh release x86_64 --install   # debug build on an emulator
bash scripts/android-build.sh ship aarch64               # release APK for a phone (armv7 for 32-bit ones)
npm test                                                 # frontend tests (in src-tauri/: cargo test --lib)
```

Mihon extensions run inside the app through `src-tauri/plugins/kizuna-mihon` (Kotlin).

</details>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/art/divider-dark.png"><img src="./docs/art/divider.png" width="560" alt=""></picture></p>

### Credits

Kizuna's manga side runs [Mihon](https://github.com/mihonapp/mihon) extensions and follows Mihon's
source API and backup format; its novel side follows patterns from
[LNReader](https://github.com/LNReader/lnreader). Thank you to everyone who works on them.

Translation is the work of [Mozilla's translator](https://github.com/browsermt/bergamot-translator) and
models, Tencent's [Hy-MT3](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF) running on
[llama.cpp](https://github.com/ggml-org/llama.cpp), and
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) and ogkalu's
[bubble detector](https://huggingface.co/ogkalu/comic-text-and-bubble-detector) for reading manga pages, which
run on Microsoft's [ONNX Runtime](https://github.com/microsoft/onnxruntime).

The woodblock art in this README was drawn in code for Kizuna and is under the same license as the app.

### Disclaimer

* **Kizuna hosts no content.** It is a reader: it shows what websites already publish, the way a web
  browser does. No novels, manga, chapters or images are stored on or served by this project.
* **No affiliation with any site.** The developers are not affiliated with, endorsed by or connected to
  any website or content provider that sources and extensions load from. All names, logos and
  trademarks belong to their owners.
* **Sources and extensions are third-party.** Novel plugins and manga extensions are made by other
  people. You choose which ones to add, and you are responsible for how you use them and for following
  the laws where you live.
* **Copyright questions go to the site.** Kizuna hosts nothing, so it can't remove content. Please
  contact the website that publishes it.
* **Support the creators.** If you enjoy a series, read it on official platforms and buy the books when
  you can.

### License

<pre>
Copyright © 2026 Kizuna Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
</pre>

The bundled reading and lettering fonts are under the SIL Open Font License, and Permanent Marker under the
Apache License. See [docs/third-party-licenses/fonts](./docs/third-party-licenses/fonts).
