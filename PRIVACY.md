# Privacy Policy

Last updated: 2026-12-31

Kizuna has no account and no analytics, and it does not collect personal data. This page describes
what happens on your device and which outside services the app talks to.

## What stays on your device

- Your library, reading history, reading statistics, downloaded chapters and settings are stored in
  the app's own storage. Kizuna never sends them anywhere.
- Backups you create are saved where you choose with Android's file picker. Kizuna doesn't know what
  happens to that file afterwards.

## Sources and extensions

Kizuna is a reader and hosts no content. When you browse or read, your device talks directly to that
source's website or API, under the source's own terms. Websites opened in the app's browser window
(for example to pass a site's check) work like any browser page and may set their own cookies.

## Translation

Novels and manga pages are read and translated on your phone: no text or picture is sent anywhere. What
the translators need is downloaded once, when you pick it: languages for Fast from Mozilla, High quality
and the manga page reader from Hugging Face. They see that download like any other visit.

## Updates

To check for app updates, Kizuna asks GitHub's public API for the latest release of this
repository and downloads the APK from there. The source and extension lists are also downloaded from
GitHub. GitHub sees these requests like any other visit.

## Reports

If you send a report from the app (More → Report a problem), the text you type, plus the app version
and platform, goes through a small relay (a Cloudflare Worker) that posts it as a **public** GitHub
issue. The relay uses your IP address only to limit how many reports can be sent per minute and
doesn't store it. Nothing is sent unless you press Send.

## Permissions

- Notifications: library updates, downloads and backups.
- Install apps: only when you install an update or a manga extension you chose.
- Folders: only the folders you pick (local source, backups, moving downloads from the old app).
- Biometrics: only if you turn on App lock.

## Contact

Open an issue on this repository.
