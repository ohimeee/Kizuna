<div align="center">

<img src="./src-tauri/icons/ios/AppIcon-512@2x.png" alt="Kizuna logo" width="96"/>

# Kizuna for iOS

### Your light novels, on iPhone and iPad.

Free and open source. No ads, no account. The iOS member of the Kizuna family:
[Kizuna](https://github.com/ohimeee/Kizuna) for Android and [Kizuna Desktop](https://github.com/ohimeee/Kizuna-Desktop) for Windows.

[![Latest release](https://img.shields.io/github/v/release/ohimeee/Kizuna-iOS?label=release&color=ef98a6&labelColor=3b2a2e)](https://github.com/ohimeee/Kizuna-iOS/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache%202.0-ef98a6?labelColor=3b2a2e)](/LICENSE)
[![iOS 15+](https://img.shields.io/badge/iOS-15%2B-ef98a6?labelColor=3b2a2e)](https://github.com/ohimeee/Kizuna-iOS/releases/latest)

</div>

> **Early preview.** Kizuna for iOS is in active development. Novel sources work; sites behind
> Cloudflare and manga are not supported yet. See [the roadmap](docs/ios-port-todo.md).

## Install with SideStore

Kizuna isn't on the App Store. You install it with [SideStore](https://sidestore.io), which signs
apps with your own free Apple account.

1. **Set up SideStore** on your iPhone by following the [official guide](https://docs.sidestore.io).
   You need a computer once for this.
2. **Add the Kizuna source** in SideStore → Sources → **+**, and paste:
   ```
   https://github.com/ohimeee/Kizuna-iOS/releases/latest/download/source.json
   ```
3. **Install Kizuna** from that source. Updates then show up in SideStore.

Or download `Kizuna.ipa` from the [latest release](https://github.com/ohimeee/Kizuna-iOS/releases/latest)
and open it in SideStore (My Apps → **+**).

**Good to know**

- With a free Apple account, sideloaded apps expire after **7 days**. Open SideStore at least once a
  week (with its VPN app connected) and it refreshes them for you.
- A free account can have **3 sideloaded apps** at a time, SideStore included.
- Downloads run while Kizuna is open; iOS pauses them in the background and they resume when you
  come back.

## Features

- The same novel source plugins as Kizuna on Android and Windows
- Library with categories, updates and reading history
- A customizable reader: themes, fonts, text size, spacing
- Offline chapter downloads
- Import your library, progress and history from an Android backup
- Swipe back, long-press to select chapters, haptics, and support for Reduce Motion

## Building

Kizuna for iOS is a [Tauri 2](https://tauri.app) app: a Rust core with a Svelte 5 UI, sharing its
code with Kizuna Desktop.

- **iOS builds** run on GitHub Actions ([`.github/workflows/ios.yml`](.github/workflows/ios.yml)):
  an unsigned IPA plus a Simulator build, smoke-tested in the iPhone Simulator. Pushing a `v*` tag
  that matches `src-tauri/tauri.ios.conf.json` publishes a release with the IPA and the SideStore
  source.
- **On a Mac:** `npm ci`, `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`, then
  `npx tauri ios init` and `npx tauri ios dev`.
- **On Windows (UI only):** `node scripts/preview-ios.mjs --live` opens the UI in WebKit at
  iPhone size with a fake backend (needs Playwright with WebKit).

## License

Apache-2.0. See [LICENSE](LICENSE).
