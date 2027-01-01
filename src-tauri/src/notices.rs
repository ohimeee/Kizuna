//! Android's notifications about what the app itself does (WorkService.kt): a library update, a
//! translator being downloaded, finished chapter downloads, and updates of Kizuna and its extensions.
//! On the other systems nothing is shown.
use crate::commands::AppState;
use crate::manga::{InstalledExtension, RepoExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const DOWNLOADS_ID: i32 = 22;
const MODEL_ID: i32 = 23;
const APP_ID: i32 = 24;
const EXTENSIONS_ID: i32 = 25;
const TRANSLATED_ID: i32 = 26;
const CHECK_EVERY_MS: i64 = 12 * 3_600_000;
const CHECKED_KEY: &str = "updateNoticesAt";
/// The extension updates already told about ("package version"), so each is told once.
const TOLD_KEY: &str = "updateNoticesExtensions";

fn send(ask: Value) {
    #[cfg(target_os = "android")]
    crate::android_bg::notice(&ask.to_string());
    #[cfg(not(target_os = "android"))]
    let _ = ask;
}

/// Work with a progress bar above. It goes away when this is dropped.
struct Work {
    key: &'static str,
    next: Arc<Mutex<Next>>,
}

#[derive(Default)]
struct Next {
    ask: Option<Value>,
    over: bool,
}

impl Work {
    fn new(key: &'static str) -> Self {
        let next = Arc::new(Mutex::new(Next::default()));
        let theirs = Arc::clone(&next);
        // Android drops updates that come faster than a few a second: twice a second, the newest one.
        std::thread::spawn(move || {
            loop {
                {
                    let mut n = theirs.lock().unwrap_or_else(|e| e.into_inner());
                    if n.over {
                        return;
                    }
                    if let Some(ask) = n.ask.take() {
                        send(ask);
                    }
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        });
        Work { key, next }
    }

    fn show(&self, title: &str, text: &str, done: u64, total: u64, route: &str) {
        let ask = json!({ "do": "progress", "key": self.key, "channel": self.key, "title": title, "text": text, "done": done, "total": total, "route": route });
        self.next.lock().unwrap_or_else(|e| e.into_inner()).ask = Some(ask);
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        // Under the lock, so no progress is sent after it.
        let mut n = self.next.lock().unwrap_or_else(|e| e.into_inner());
        n.over = true;
        send(json!({ "do": "done", "key": self.key }));
    }
}

/// A library update the user started: progress, then the new chapters.
pub fn library_update(
    s: &AppState,
    category: Option<i64>,
) -> anyhow::Result<crate::commands::LibraryUpdateResult> {
    let work = Work::new("library");
    let res = crate::commands::update_library(s, category, |done, total, title| {
        if done >= total {
            return; // the end
        }
        work.show(&format!("Checking for new chapters ({}/{total})", done + 1), title, done as u64, total as u64, "/library");
    });
    drop(work);
    if let Ok(r) = &res
        && !r.updated.is_empty()
    {
        send(json!({ "do": "chapters", "updated": r.updated, "hideContent": r.hide_content }));
        crate::translate::queue_new(s, r)?;
    }
    res
}

/// Downloads a translator with a notification; `download` gets what to call with the bytes so far.
pub fn translator<T>(high: bool, download: impl FnOnce(&dyn Fn(u64, u64)) -> anyhow::Result<T>) -> anyhow::Result<T> {
    let name = if high { "High quality" } else { "Fast" };
    let work = Work::new("models");
    let res = download(&|done, total| {
        let percent = done * 100 / total.max(1);
        work.show(&format!("Downloading {name} translation ({percent}%)"), &format!("{} of {}", size(done), size(total)), percent, 100, "");
    });
    drop(work);
    let (title, text) = match &res {
        Ok(_) => (format!("{name} translation is ready"), "Open a chapter and tap the translate icon.".to_string()),
        Err(e) => (format!("{name} translation wasn't downloaded"), crate::errors::user_text(e)),
    };
    send(json!({ "do": "post", "id": MODEL_ID, "channel": "models", "title": title, "text": text, "route": if res.is_ok() { "" } else { "/more?section=data" } }));
    res
}

static TRANSLATING: Mutex<Option<Work>> = Mutex::new(None);

/// The translation queue (translations.svelte.ts) at work; an empty title ends it.
pub fn translating(title: &str, text: &str, percent: u64) {
    let mut work = TRANSLATING.lock().unwrap_or_else(|e| e.into_inner());
    if title.is_empty() {
        *work = None;
    } else {
        work.get_or_insert_with(|| Work::new("translating")).show(title, text, percent, 100, "");
    }
}

pub fn translated(title: &str, text: &str) {
    translating("", "", 0);
    send(json!({ "do": "post", "id": TRANSLATED_ID, "channel": "translating", "title": title, "text": text, "route": "" }));
}

fn size(bytes: u64) -> String {
    let mb = bytes as f64 / 1e6;
    if mb >= 1000.0 { format!("{:.1} GB", mb / 1000.0) } else { format!("{mb:.0} MB") }
}

/// What the chapter download queue did since it was last empty.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Finished {
    pub done: usize,
    pub failed: usize,
    /// Titles and the last chapter, for the notification's text.
    pub titles: Vec<String>,
    pub chapter: String,
}

impl Finished {
    pub fn add(&mut self, title: &str, chapter: &str, ok: bool) {
        if ok { self.done += 1 } else { self.failed += 1 }
        if !self.titles.iter().any(|t| t == title) {
            self.titles.push(title.to_string());
        }
        self.chapter = chapter.to_string();
    }

    /// Adds what an earlier notification said.
    fn after(mut self, before: Finished) -> Self {
        self.done += before.done;
        self.failed += before.failed;
        for t in before.titles {
            if !self.titles.contains(&t) {
                self.titles.push(t);
            }
        }
        self
    }

    /// Title and text; nothing when nothing was downloaded. `hide`: the "Hide notification content" setting.
    fn words(&self, hide: bool) -> Option<(String, String)> {
        let chapters = |n: usize| if n == 1 { "1 chapter".to_string() } else { format!("{n} chapters") };
        let title = match (self.done, self.failed) {
            (0, 0) => return None,
            (d, 0) => format!("{} downloaded", chapters(d)),
            (0, f) => format!("{} couldn't be downloaded", chapters(f)),
            (d, f) => format!("{} downloaded, {f} failed", chapters(d)),
        };
        let text = match &self.titles[..] {
            _ if hide => String::new(),
            [one] if self.done + self.failed == 1 => format!("{one} · {}", self.chapter),
            titles => titles.join(", "),
        };
        Some((title, text))
    }
}

/// Takes the place of the last one and, if that is still there, counts on from it.
pub fn downloads_finished(f: Finished, hide: bool) {
    // Chapters downloaded one by one for the translation queue: its own notification is enough.
    if f.failed == 0 && TRANSLATING.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
        return;
    }
    #[cfg(target_os = "android")]
    let f = match serde_json::from_str(&crate::android_bg::notice_counted(DOWNLOADS_ID)) {
        Ok(before) => f.after(before),
        Err(_) => f,
    };
    if let Some((title, text)) = f.words(hide) {
        send(json!({ "do": "post", "state": f, "id": DOWNLOADS_ID, "channel": "downloads", "title": title, "text": text, "route": "/more/downloads" }));
    }
}

/// Looks for a newer Kizuna and newer extensions, at most every 12 hours: after a background library
/// update and while the app runs (`watch`).
pub fn check_updates(s: &AppState) -> anyhow::Result<()> {
    let settings = s.db.settings()?;
    let now = crate::db::now_ms();
    if settings.get(CHECKED_KEY).and_then(Value::as_i64).is_some_and(|at| (0..CHECK_EVERY_MS).contains(&(now - at))) {
        return Ok(());
    }
    s.db.set_setting(CHECKED_KEY, &json!(now))?;
    if let Err(e) = app_update() {
        crate::log_info!("update", "looking for a newer Kizuna: {e:#}");
    }
    let repos: Vec<String> = settings.get("mangaRepos").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    let offered: Vec<RepoExtension> = repos.iter().filter_map(|r| crate::manga::fetch_repo(r).ok()).flatten().collect();
    if offered.is_empty() {
        return Ok(());
    }
    let found = newer_extensions(&crate::manga::extensions(&s.manga)?, &offered);
    let told: Vec<String> = settings.get(TOLD_KEY).and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    if found.iter().any(|(key, _)| !told.contains(key)) {
        let names: Vec<&str> = found.iter().map(|(_, name)| name.as_str()).collect();
        let title = if names.len() == 1 { "1 extension has an update".to_string() } else { format!("{} extensions have updates", names.len()) };
        send(json!({ "do": "post", "id": EXTENSIONS_ID, "channel": "updates", "title": title, "text": names.join(", "), "route": "/browse?kind=manga&tab=extensions" }));
    }
    let keys: Vec<&String> = found.iter().map(|(key, _)| key).collect();
    s.db.set_setting(TOLD_KEY, &json!(keys))?;
    Ok(())
}

/// The latest release's version; WorkService compares it with the app's own.
fn app_update() -> anyhow::Result<()> {
    let client = reqwest::blocking::Client::builder().user_agent("Kizuna").timeout(Duration::from_secs(20)).build()?;
    let text = client.get("https://api.github.com/repos/ohimeee/Kizuna/releases/latest").send()?.error_for_status()?.text()?;
    let release: Value = serde_json::from_str(&text)?;
    let version = release["tag_name"].as_str().unwrap_or("").trim_start_matches('v');
    if !version.is_empty() {
        send(json!({ "do": "app", "id": APP_ID, "channel": "updates", "version": version, "title": format!("Kizuna {version} is available"), "text": "Tap to see what's new and update.", "route": "/more?section=about&update=1" }));
    }
    Ok(())
}

/// Installed extensions a repo has a newer version of: ("package version", name), by name.
fn newer_extensions(installed: &[InstalledExtension], offered: &[RepoExtension]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = installed
        .iter()
        .filter_map(|i| {
            let best = offered.iter().filter(|o| o.pkg == i.pkg_name).max_by_key(|o| o.code)?;
            newer(&best.version, &i.version_name).then(|| (format!("{} {}", best.pkg, best.version), i.name.clone()))
        })
        .collect();
    out.sort_by(|a, b| a.1.cmp(&b.1));
    out
}

/// As `newerVersion` in manga.ts, which decides whether Browse shows an Update button.
fn newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| v.split('.').map(|p| p.parse().unwrap_or(0)).collect::<Vec<u64>>();
    let (mut a, mut b) = (parts(a), parts(b));
    let len = a.len().max(b.len());
    a.resize(len, 0);
    b.resize(len, 0);
    a > b
}

/// While the app runs: a look a minute after the start, then every hour whether one is due.
#[cfg(target_os = "android")]
pub fn watch(state: std::sync::Arc<AppState>) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(60));
        loop {
            if let Err(e) = check_updates(&state) {
                crate::log_info!("update", "looking for updates: {e:#}");
            }
            std::thread::sleep(Duration::from_secs(3600));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_the_queue_did() {
        let mut f = Finished::default();
        assert_eq!(f.words(false), None);
        f.add("Alice", "Chapter 7", true);
        assert_eq!(f.words(false), Some(("1 chapter downloaded".into(), "Alice · Chapter 7".into())));
        assert_eq!(f.words(true), Some(("1 chapter downloaded".into(), String::new())));
        f.add("Alice", "Chapter 8", true);
        f.add("Peter", "Chapter 1", false);
        assert_eq!(f.words(false), Some(("2 chapters downloaded, 1 failed".into(), "Alice, Peter".into())));
        let mut next = Finished::default();
        next.add("Emma", "Chapter 2", true);
        let both = next.after(serde_json::from_str(&serde_json::to_string(&f).unwrap()).unwrap());
        assert_eq!(both.words(false), Some(("3 chapters downloaded, 1 failed".into(), "Emma, Alice, Peter".into())));
    }

    #[test]
    fn finds_extensions_with_a_newer_version() {
        let here: Vec<InstalledExtension> = serde_json::from_value(json!([
            { "pkgName": "a", "name": "Aqua", "versionName": "1.4.9", "versionCode": 9, "lang": "en", "nsfw": false, "signatureHash": null, "sources": [] },
            { "pkgName": "b", "name": "Bee", "versionName": "1.4.10", "versionCode": 10, "lang": "en", "nsfw": false, "signatureHash": null, "sources": [] }
        ])).unwrap();
        let offer = |pkg: &str, version: &str, code: i64| -> RepoExtension {
            serde_json::from_value(json!({ "name": pkg, "pkg": pkg, "apkUrl": "", "iconUrl": "", "lang": "en", "code": code, "version": version, "nsfw": false, "sources": [], "repo": "" })).unwrap()
        };
        let offered = [offer("a", "1.4.9", 9), offer("a", "1.4.10", 10), offer("b", "1.4.9", 9), offer("c", "2.0", 1)];
        assert_eq!(newer_extensions(&here, &offered), vec![("a 1.4.10".to_string(), "Aqua".to_string())]);
    }

    #[test]
    fn sizes_read_well() {
        assert_eq!((size(25_400_000), size(1_350_000_000)), ("25 MB".into(), "1.4 GB".into()));
    }
}
