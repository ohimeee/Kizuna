//! CI self-test (`KIZUNA_SMOKE=1`): after startup, run the novel chain against live sources the
//! way the UI would (index → install → popular → details → chapters → chapter text) and write a
//! JSON report to `<app data>/smoke.json`. The iOS workflow launches the Simulator app with the
//! variable set and reads the report back, so plugins, QuickJS, networking and SQLite are tested
//! on iOS itself, not just the build. Never runs unless the variable is set.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use anyhow::{Context, Result};
use serde::Serialize;

use crate::commands::AppState;
use crate::plugins;

/// How many sources to try before giving up (some may be down or behind Cloudflare).
const MAX_SOURCES: usize = 8;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Report {
    ok: bool,
    index_entries: usize,
    attempts: Vec<Attempt>,
    seconds: f64,
    error: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Attempt {
    source: String,
    popular: usize,
    novel: Option<String>,
    chapters: usize,
    chapter_chars: usize,
    error: Option<String>,
}

pub fn enabled() -> bool {
    std::env::var_os("KIZUNA_SMOKE").is_some()
}

/// Starts the self-test on a background thread.
pub fn start(state: Arc<AppState>, out: PathBuf) {
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut report = Report::default();
        // The UI should land on the library, not the onboarding.
        let _ = state.db.set_setting("onboarded", &serde_json::Value::Bool(true));
        if let Err(e) = run(&state, &mut report) {
            report.error = Some(format!("{e:#}"));
        }
        report.seconds = started.elapsed().as_secs_f64();
        let text = serde_json::to_string_pretty(&report).unwrap_or_default();
        let _ = std::fs::write(&out, &text);
        println!("KIZUNA_SMOKE {text}");
    });
}

fn run(state: &AppState, report: &mut Report) -> Result<()> {
    let index = plugins::fetch_index(plugins::DEFAULT_INDEX_URL).context("source index")?;
    report.index_entries = index.len();
    for entry in index.iter().take(MAX_SOURCES) {
        let mut attempt = Attempt { source: entry.name.clone(), ..Default::default() };
        let result = try_source(state, entry, &mut attempt);
        let done = result.is_ok();
        if let Err(e) = result {
            attempt.error = Some(format!("{e:#}"));
        }
        report.attempts.push(attempt);
        if done {
            report.ok = true;
            break;
        }
    }
    Ok(())
}

fn try_source(state: &AppState, entry: &plugins::IndexEntry, a: &mut Attempt) -> Result<()> {
    let info = state.plugins.install(entry).context("install")?;
    let path = state.plugins.path_for(&info.id)?;
    let page = plugins::popular(&path, 1).context("popular")?;
    a.popular = page.novels.len();
    let first = page.novels.first().context("popular returned no novels")?;
    a.novel = Some(first.title.clone());
    let id = state.db.upsert_listed_novel(&info.id, &first.url, &first.title, first.cover.as_deref())?;
    let details = plugins::details(&path, &first.url).context("details")?;
    state.db.apply_details(id, &details)?;
    let list = plugins::chapters(&path, &first.url).context("chapters")?;
    a.chapters = list.len();
    state.db.sync_chapters(id, &list)?;
    // Shows up in the library screenshot.
    state.db.set_favorite(id, true)?;
    let chapter = list.iter().find(|c| !c.locked).context("no readable chapter")?;
    let text = plugins::content(&path, &chapter.url).context("chapter text")?;
    a.chapter_chars = text.chars().count();
    anyhow::ensure!(a.chapter_chars > 200, "chapter text is suspiciously short ({} chars)", a.chapter_chars);
    Ok(())
}
