//! The novel reader's Translate: Mozilla's language models (the ones Firefox uses, MPL 2.0),
//! downloaded from Mozilla when a language is picked, and finished chapters, kept in the cache.
//! The translating runs in the page's worker (static/translate); the page decides the order
//! (src/lib/reader/translate.svelte.ts).

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{Emitter, Manager};

type CmdResult<T> = std::result::Result<T, String>;

const LIST: &str = "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models-v2/records";
const FILES: &str = "https://firefox-settings-attachments.cdn.mozilla.net/";
/// How long the saved list of languages is used before asking again.
const LIST_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
/// Finished chapters kept; the oldest go first.
const KEEP: usize = 300;

#[derive(Deserialize)]
struct Records {
    data: Vec<Record>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Record {
    source_language: String,
    target_language: String,
    version: String,
    file_type: String,
    #[serde(default, rename = "filter_expression")]
    filter: String,
    attachment: Attachment,
}

#[derive(Deserialize, Clone)]
struct Attachment {
    location: String,
    hash: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Language {
    code: String,
    /// Download size in bytes.
    size: u64,
    /// On this phone.
    here: bool,
}

/// The files of the newest model from one language to another, as Firefox for Android would pick.
fn files_for(list: &[Record], from: &str, to: &str) -> Vec<Record> {
    let version = |r: &Record| r.version.split('.').map(|p| p.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    let mine: Vec<&Record> = list
        .iter()
        .filter(|r| r.source_language == from && r.target_language == to && (r.filter.is_empty() || r.filter.trim() == "env.appinfo.OS == 'Android'"))
        .collect();
    let Some(newest) = mine.iter().map(|r| version(r)).max() else { return vec![] };
    let files: Vec<Record> = mine.into_iter().filter(|r| version(r) == newest).cloned().collect();
    let has = |t: &str| files.iter().any(|f| f.file_type == t);
    if has("model") && has("lex") && (has("vocab") || (has("srcvocab") && has("trgvocab"))) { files } else { vec![] }
}

fn client() -> Result<reqwest::blocking::Client> {
    Ok(reqwest::blocking::Client::builder().connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(600)).build()?)
}

fn list(dir: &Path) -> Result<Vec<Record>> {
    let saved = dir.join("models.json");
    let parse = |s: &str| serde_json::from_str::<Records>(s).map(|r| r.data);
    let fresh = std::fs::metadata(&saved).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a < LIST_AGE);
    let old = std::fs::read_to_string(&saved).ok().and_then(|s| parse(&s).ok());
    if let (true, Some(l)) = (fresh, &old) {
        return Ok(l.clone());
    }
    let asked = (|| -> Result<Vec<Record>> {
        let text = client()?.get(LIST).timeout(Duration::from_secs(30)).send()?.error_for_status()?.text()?;
        let l = parse(&text)?;
        std::fs::create_dir_all(dir)?;
        std::fs::write(&saved, text)?;
        Ok(l)
    })();
    // Offline: the last list still says what's on the phone.
    match (asked, old) {
        (Ok(l), _) | (Err(_), Some(l)) => Ok(l),
        (Err(e), None) => Err(e.context("couldn't get the list of languages")),
    }
}

/// A folder or file name made of a language code or file type, never a path.
fn plain(s: &str) -> Result<&str> {
    ensure!(!s.is_empty() && s.len() <= 12 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'), "bad name");
    Ok(s)
}

fn pair_dir(dir: &Path, from: &str, to: &str) -> Result<PathBuf> {
    Ok(dir.join(format!("{}_{}", plain(from)?, plain(to)?)))
}

fn languages(dir: &Path, from: &str) -> Result<Vec<Language>> {
    let list = list(dir)?;
    let mut codes: Vec<&str> = list.iter().filter(|r| r.source_language == from).map(|r| r.target_language.as_str()).collect();
    codes.sort();
    codes.dedup();
    codes
        .into_iter()
        .map(|to| (to, files_for(&list, from, to)))
        .filter(|(_, f)| !f.is_empty())
        .map(|(to, f)| Ok(Language { code: to.into(), size: f.iter().map(|r| r.attachment.size).sum(), here: pair_dir(dir, from, to)?.is_dir() }))
        .collect()
}

fn download(dir: &Path, from: &str, to: &str, progress: impl Fn(u64, u64)) -> Result<()> {
    use std::io::Read;
    let files = files_for(&list(dir)?, from, to);
    ensure!(!files.is_empty(), "there's no translation for this language");
    let total: u64 = files.iter().map(|f| f.attachment.size).sum();
    let (target, part) = (pair_dir(dir, from, to)?, dir.join("part"));
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part)?;
    let client = client()?;
    let mut done = 0;
    for f in &files {
        let mut response = client.get(format!("{FILES}{}", f.attachment.location)).send().and_then(|r| r.error_for_status()).context("the download failed")?;
        let mut data = Vec::with_capacity(f.attachment.size as usize);
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let n = response.read(&mut buf).context("the download was interrupted")?;
            if n == 0 {
                break;
            }
            data.extend_from_slice(&buf[..n]);
            ensure!(data.len() as u64 <= f.attachment.size, "the download doesn't match Mozilla's list");
            done += n as u64;
            progress(done, total);
        }
        let hash: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        ensure!(hash == f.attachment.hash, "the download was damaged; try again");
        if f.attachment.location.ends_with(".zst") {
            data = zstd::stream::decode_all(&data[..])?;
        }
        std::fs::write(part.join(plain(&f.file_type)?), data)?;
    }
    // In place only once complete: a folder means the language works.
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&part, &target)?;
    Ok(())
}

async fn off_thread<T: Send + 'static>(app: &tauri::AppHandle, f: impl FnOnce(&Path) -> Result<T> + Send + 'static) -> CmdResult<T> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("translate");
    tauri::async_runtime::spawn_blocking(move || f(&dir)).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// The languages `from` can be translated to.
#[tauri::command]
pub async fn translate_languages(app: tauri::AppHandle, from: String) -> CmdResult<Vec<Language>> {
    off_thread(&app, move |d| languages(d, &from)).await
}

/// Emits `translate-progress` ([done, total] bytes) and answers once the language is on the phone.
#[tauri::command]
pub async fn translate_download(app: tauri::AppHandle, from: String, to: String) -> CmdResult<()> {
    let out = app.clone();
    off_thread(&app, move |d| {
        download(d, &from, &to, |done, total| {
            let _ = out.emit("translate-progress", (done, total));
        })
    })
    .await
}

#[tauri::command]
pub async fn translate_delete(app: tauri::AppHandle, from: String, to: String) -> CmdResult<()> {
    off_thread(&app, move |d| Ok(std::fs::remove_dir_all(pair_dir(d, &from, &to)?)?)).await
}

/// One file of a downloaded language ("model", "lex", "vocab", "srcvocab", "trgvocab"); empty when
/// that language has no such file.
#[tauri::command]
pub async fn translate_file(app: tauri::AppHandle, from: String, to: String, kind: String) -> CmdResult<tauri::ipc::Response> {
    off_thread(&app, move |d| {
        let dir = pair_dir(d, &from, &to)?;
        ensure!(dir.is_dir(), "the language isn't downloaded");
        Ok(std::fs::read(dir.join(plain(&kind)?)).unwrap_or_default())
    })
    .await
    .map(tauri::ipc::Response::new)
}

fn save(dir: &Path, chapter_id: i64, to: &str, body: &str) -> Result<()> {
    let path = dir.join(format!("{chapter_id}-{}.json", plain(to)?));
    std::fs::create_dir_all(dir)?;
    std::fs::write(path, body)?;
    let mut all: Vec<_> = std::fs::read_dir(dir)?.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    if all.len() > KEEP {
        all.sort();
        for (_, p) in &all[..all.len() - KEEP] {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

fn chapters(app: &tauri::AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join("translations"))
}

/// A finished translation, as the page saved it.
#[tauri::command]
pub async fn translation_get(app: tauri::AppHandle, chapter_id: i64, to: String) -> CmdResult<Option<String>> {
    let name = plain(&to).map_err(|e| e.to_string())?;
    Ok(std::fs::read_to_string(chapters(&app)?.join(format!("{chapter_id}-{name}.json"))).ok())
}

#[tauri::command]
pub async fn translation_put(app: tauri::AppHandle, chapter_id: i64, to: String, body: String) -> CmdResult<()> {
    save(&chapters(&app)?, chapter_id, &to, &body).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("kizuna-{name}-{}", std::process::id()))
    }

    #[test]
    fn keeps_the_newest_chapters_and_stays_in_its_folder() {
        let dir = temp("translations");
        for i in 0..KEEP as i64 + 5 {
            save(&dir, i, "es", "x").unwrap();
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), KEEP);
        assert!(save(&dir, 1, "../es", "x").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn picks_the_newest_complete_model_for_android() {
        let r = |version: &str, file_type: &str, filter: &str| Record {
            source_language: "en".into(),
            target_language: "ko".into(),
            version: version.into(),
            file_type: file_type.into(),
            filter: filter.into(),
            attachment: Attachment { location: String::new(), hash: String::new(), size: 1 },
        };
        let mut list = vec![];
        for t in ["model", "lex", "srcvocab", "trgvocab"] {
            list.push(r("3.0", t, ""));
            list.push(r("3.1", t, "env.appinfo.OS == 'Android'"));
            list.push(r("4.0", t, "env.appinfo.OS != 'Android'"));
        }
        let got = files_for(&list, "en", "ko");
        assert_eq!(got.len(), 4);
        assert!(got.iter().all(|f| f.version == "3.1"));
        assert!(files_for(&list[..3], "en", "ko").is_empty()); // not all of its files
    }

    /// Downloads Filipino from Mozilla: `cargo test --lib translate_live -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn translate_live() {
        let dir = temp("translate-live");
        let all = languages(&dir, "en").unwrap();
        println!("{}", all.iter().map(|l| format!("{} {:.0}", l.code, l.size as f64 / 1e6)).collect::<Vec<_>>().join(", "));
        assert!(all.len() > 40);
        download(&dir, "en", "tl", |_, _| {}).unwrap();
        assert!(languages(&dir, "en").unwrap().iter().any(|l| l.code == "tl" && l.here));
        assert!(std::fs::metadata(dir.join("en_tl/model")).unwrap().len() > 20_000_000);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
