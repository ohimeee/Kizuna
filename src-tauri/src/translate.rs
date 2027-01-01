//! The novel reader's Translate: Mozilla's language models (the ones Firefox uses, MPL 2.0),
//! downloaded from Mozilla when a language is picked, and finished chapters, kept in the cache.
//! The translating runs in the page's worker (static/translate); the page decides the order
//! (src/lib/reader/translate.svelte.ts).

use crate::translate_llm as llm;
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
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

/// What reading a comic page takes besides the translation: the bubble finder, the line finder and a
/// reader for the language's letters. Fixed versions (all Apache 2.0), checked against their hashes.
struct PageFile {
    name: &'static str,
    url: &'static str,
    hash: &'static str,
    size: u64,
}
const DETECT: PageFile = PageFile {
    name: "detect",
    url: "https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector-v4-s_int8.onnx",
    hash: "5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79",
    size: 11_120_765,
};
const LINES: PageFile = PageFile {
    name: "lines",
    url: "https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx",
    hash: "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
    size: 4_826_518,
};
const LATIN: PageFile = PageFile {
    name: "latin",
    url: "https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f/inference.onnx",
    hash: "7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498",
    size: 8_042_023,
};
const KOREAN: PageFile = PageFile {
    name: "korean",
    url: "https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.onnx",
    hash: "92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08",
    size: 13_418_787,
};
const CJK: PageFile = PageFile {
    name: "cjk",
    url: "https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx",
    hash: "da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092",
    size: 16_534_782,
};
/// Written with the letters LATIN knows.
const LATIN_LANGUAGES: [&str; 31] = [
    "af", "az", "bs", "ca", "cs", "da", "de", "en", "es", "et", "eu", "fi", "fr", "gl", "hr", "hu", "id", "is", "it", "lt", "lv", "ms", "nb",
    "nl", "pl", "pt", "ro", "sk", "sl", "sv", "tl",
];

/// The reader for pages in `lang`; None when there's none.
fn page_reader(lang: &str) -> Option<PageFile> {
    match lang {
        "ja" | "zh-Hans" | "zh-Hant" => Some(CJK),
        "ko" => Some(KOREAN),
        "tr" | "sq" | "vi" => Some(LATIN),
        l if LATIN_LANGUAGES.contains(&l) => Some(LATIN),
        _ => None,
    }
}

/// The models a translation goes through: straight, or by way of English.
fn steps<'a>(list: &[Record], from: &'a str, to: &'a str) -> Vec<(&'a str, &'a str)> {
    let have = |a: &str, b: &str| !files_for(list, a, b).is_empty();
    if have(from, to) {
        vec![(from, to)]
    } else if from != "en" && to != "en" && have(from, "en") && have("en", to) {
        vec![(from, "en"), ("en", to)]
    } else {
        vec![]
    }
}

/// Everything comic pages can be translated to, with what's still to download.
/// High quality needs the small translator too: the page reader checks words against its word list, and
/// it's shown first.
fn page_languages(dir: &Path, from: &str, high: bool) -> Result<Vec<Language>> {
    let reader = page_reader(from).context("Pages in this language can't be read yet")?;
    let list = list(dir)?;
    let missing: u64 = [&DETECT, &LINES, &reader].iter().filter(|f| !dir.join("pages").join(f.name).is_file()).map(|f| f.size).sum();
    let mut codes: Vec<&str> = list.iter().map(|r| r.target_language.as_str()).filter(|t| *t != from).collect();
    codes.sort();
    codes.dedup();
    let mut out = vec![];
    if high {
        // One model for all of them.
        let size = missing + if llm::file(dir).is_file() { 0 } else { llm::SIZE };
        for to in codes.into_iter().filter(|c| llm::language(c).is_some()) {
            let small = missing_steps(dir, &list, from, to)?.1;
            out.push(Language { code: to.into(), size: size + small, here: size + small == 0 });
        }
        return Ok(out);
    }
    for to in codes {
        if steps(&list, from, to).is_empty() {
            continue;
        }
        let size = missing + missing_steps(dir, &list, from, to)?.1;
        out.push(Language { code: to.into(), size, here: size == 0 });
    }
    Ok(out)
}

/// The models of the way from one language to another that aren't here yet, and their size.
fn missing_steps<'a>(dir: &Path, list: &[Record], from: &'a str, to: &'a str) -> Result<(Vec<(&'a str, &'a str)>, u64)> {
    let mut out = (vec![], 0);
    for (a, b) in steps(list, from, to) {
        if !pair_dir(dir, a, b)?.is_dir() {
            out.0.push((a, b));
            out.1 += files_for(list, a, b).iter().map(|r| r.attachment.size).sum::<u64>();
        }
    }
    Ok(out)
}

fn download_pages(dir: &Path, from: &str, to: &str, high: bool, progress: impl Fn(u64, u64)) -> Result<()> {
    let reader = page_reader(from).context("Pages in this language can't be read yet")?;
    let total = page_languages(dir, from, high)?.iter().find(|l| l.code == to).context("there's no translation for this language")?.size;
    let mut before = 0;
    if high && !llm::file(dir).is_file() {
        llm::download(dir, |done, _| progress(done, total))?;
        before += llm::SIZE;
    }
    let list = list(dir)?;
    for (a, b) in missing_steps(dir, &list, from, to)?.0 {
        download(dir, a, b, |done, _| progress(before + done, total))?;
        before += files_for(&list, a, b).iter().map(|r| r.attachment.size).sum::<u64>();
    }
    let folder = dir.join("pages");
    std::fs::create_dir_all(&folder)?;
    let client = client()?;
    for f in [&DETECT, &LINES, &reader] {
        let path = folder.join(f.name);
        if path.is_file() {
            continue;
        }
        let data = fetch(&client, f.url, f.hash, f.size, |done| progress(before + done, total))?;
        let part = path.with_extension("part");
        std::fs::write(&part, data)?;
        std::fs::rename(&part, &path)?;
        before += f.size;
    }
    Ok(())
}

fn together(several: bool) -> usize {
    if several { llm::SEVERAL } else { 1 }
}

/// The manga reader's Translate, asked over JNI (native_reader.rs): `{do: "languages" | "download" |
/// "progress" | "plan" | "high" | "stop" | "hold" | "stored" | "delete", from, to, high}`.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn pages(app: &tauri::AppHandle, ask: &serde_json::Value) -> Result<serde_json::Value> {
    use serde_json::json;
    use std::sync::atomic::{AtomicU32, Ordering};
    static PROGRESS: AtomicU32 = AtomicU32::new(0);
    /// By page: several can be written at once.
    static WRITTEN: Mutex<BTreeMap<u64, u32>> = Mutex::new(BTreeMap::new());
    let written = || WRITTEN.lock().unwrap_or_else(|e| e.into_inner());
    let dir = app.path().app_data_dir()?.join("translate");
    let (from, to) = (ask["from"].as_str().unwrap_or("en"), ask["to"].as_str().unwrap_or(""));
    let high = ask["high"].as_bool() == Some(true);
    Ok(match ask["do"].as_str().unwrap_or("") {
        "languages" => {
            // What reads the pages, whoever translates.
            let reader = page_reader(from).context("Pages in this language can't be read yet")?;
            let missing: u64 = [&DETECT, &LINES, &reader].iter().filter(|f| !dir.join("pages").join(f.name).is_file()).map(|f| f.size).sum();
            json!({ "languages": page_languages(&dir, from, high)?, "high": llm::offered(), "highHere": llm::file(&dir).is_file(), "reader": missing })
        },
        "progress" => json!({ "percent": PROGRESS.load(Ordering::Relaxed), "written": written().get(&ask["page"].as_u64().unwrap_or(0)) }),
        "download" => {
            PROGRESS.store(0, Ordering::Relaxed);
            crate::notices::translator(high, |notice| {
                download_pages(&dir, from, to, high, |done, total| {
                    notice(done, total);
                    PROGRESS.store((done * 100 / total.max(1)) as u32, Ordering::Relaxed)
                })
            })?;
            json!({})
        }
        // What the page's worker has to load.
        "plan" => {
            if high {
                llm::warm(&dir, together(ask["several"].as_bool() == Some(true)));
            }
            let reader = page_reader(from).context("Pages in this language can't be read yet")?;
            let list = list(&dir)?;
            let steps: Vec<_> = if missing_steps(&dir, &list, from, to)?.0.is_empty() { steps(&list, from, to) } else { vec![] }
                .into_iter()
                .map(|(a, b)| {
                    let vocabs: Vec<&str> = ["vocab", "srcvocab", "trgvocab"].into_iter().filter(|v| dir.join(format!("{a}_{b}")).join(v).is_file()).collect();
                    json!({ "from": a, "to": b, "vocabs": vocabs })
                })
                .collect();
            json!({ "from": from, "to": to, "read": reader.name, "steps": steps, "high": high })
        }
        // A page's texts, in reading order. What it can't do comes back empty: that bubble stays as it is.
        "high" => {
            let page = ask["page"].as_u64().unwrap_or(0);
            let texts: Vec<String> = serde_json::from_value(ask["texts"].clone())?;
            let (asked, t) = (llm::ASKED.load(Ordering::Relaxed), std::time::Instant::now());
            let out = llm::Job { dir: &dir, to, texts: &texts, terms: &[], together: together(ask["several"].as_bool() == Some(true)) }
                .run(&mut |i, _| drop(written().insert(page, ((i + 1) * 100 / texts.len()) as u32)));
            written().remove(&page);
            let out = out?;
            crate::log_info!(
                "translate",
                "page {page}: {} texts, {} characters, {} requests meanwhile, {} ms",
                texts.len(), texts.iter().map(|t| t.chars().count()).sum::<usize>(), llm::ASKED.load(Ordering::Relaxed).wrapping_sub(asked), t.elapsed().as_millis()
            );
            json!({ "texts": out.into_iter().map(Option::unwrap_or_default).collect::<Vec<_>>() })
        }
        "stored" => json!({ "stored": stored(&dir) }),
        "delete" => {
            delete_stored(&dir, ask["name"].as_str().unwrap_or(""))?;
            json!({})
        }
        "stop" => {
            llm::stop();
            json!({})
        }
        "chapter" => {
            let _ = app.emit("translate-chapter", ask["percent"].as_u64().unwrap_or(0));
            json!({})
        }
        // The notification's Pause button.
        "pause" => {
            let _ = app.emit("translate-paused", true);
            json!({})
        }
        "hold" => {
            llm::hold(ask["on"].as_bool() == Some(true));
            json!({})
        }
        other => anyhow::bail!("unknown request {other}"),
    })
}

/// A file for the reader's hidden page: the app's own `/translate/...` and `/fonts/...`, or
/// `/model/<pair or "pages">/<name>` from the downloaded models.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn page_asset(app: &tauri::AppHandle, path: &str) -> Option<Vec<u8>> {
    if let Some(rest) = path.strip_prefix("/model/") {
        let (folder, name) = rest.split_once('/')?;
        let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        return (ok(folder) && ok(name)).then(|| std::fs::read(app.path().app_data_dir().ok()?.join("translate").join(folder).join(name)).ok())?;
    }
    if !path.starts_with("/translate/") && !path.starts_with("/fonts/") {
        return None;
    }
    app.asset_resolver().get(path.to_string()).map(|a| a.bytes)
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

/// Downloads a file whose size and hash are known; `progress` gets the bytes so far.
fn fetch(client: &reqwest::blocking::Client, url: &str, hash: &str, size: u64, progress: impl Fn(u64)) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut response = client.get(url).send().and_then(|r| r.error_for_status()).context("the download failed")?;
    let mut data = Vec::with_capacity(size as usize);
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = response.read(&mut buf).context("the download was interrupted")?;
        if n == 0 {
            break;
        }
        data.extend_from_slice(&buf[..n]);
        ensure!(data.len() as u64 <= size, "the download isn't what was expected");
        progress(data.len() as u64);
    }
    let got: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
    ensure!(got == hash, "the download was damaged; try again");
    Ok(data)
}

fn download(dir: &Path, from: &str, to: &str, progress: impl Fn(u64, u64)) -> Result<()> {
    let files = files_for(&list(dir)?, from, to);
    ensure!(!files.is_empty(), "there's no translation for this language");
    let total: u64 = files.iter().map(|f| f.attachment.size).sum();
    let (target, part) = (pair_dir(dir, from, to)?, dir.join("part"));
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part)?;
    let client = client()?;
    let mut done = 0;
    for f in &files {
        let a = &f.attachment;
        let mut data = fetch(&client, &format!("{FILES}{}", a.location), &a.hash, a.size, |n| progress(done + n, total))?;
        done += a.size;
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
        crate::notices::translator(false, |notice| {
            download(d, &from, &to, |done, total| {
                notice(done, total);
                let _ = out.emit("translate-progress", (done, total));
            })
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

/// Something of the translators on the phone.
#[derive(Serialize)]
pub struct Stored {
    /// Its file or folder: "en_es", "pages", "hy-mt3-q4.gguf".
    name: String,
    /// "fast" (a language), "high", "pages" (what reads comic pages) or "part" (an unfinished download).
    kind: &'static str,
    size: u64,
}

fn stored(dir: &Path) -> Vec<Stored> {
    let mut out: Vec<Stored> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let folder = e.path().is_dir();
            let kind = match name.as_str() {
                "pages" if folder => "pages",
                "part" | "hy-mt3.part" => "part",
                n if !folder && Some(n) == llm::file(dir).file_name().and_then(|f| f.to_str()) => "high",
                n if folder && n.contains('_') => "fast",
                _ => return None,
            };
            let size = if folder {
                std::fs::read_dir(e.path()).ok()?.flatten().filter_map(|f| f.metadata().ok()).map(|m| m.len()).sum()
            } else {
                e.metadata().ok()?.len()
            };
            Some(Stored { name, kind, size })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// More, Data and storage: what the translators take up.
#[tauri::command]
pub async fn translate_storage(app: tauri::AppHandle) -> CmdResult<Vec<Stored>> {
    off_thread(&app, |d| {
        let mut all = stored(d);
        let size = kept_size();
        if size > 0 {
            all.push(Stored { name: CHAPTERS.into(), kind: "chapters", size });
        }
        Ok(all)
    })
    .await
}

#[tauri::command]
pub async fn translate_storage_delete(app: tauri::AppHandle, name: String) -> CmdResult<()> {
    off_thread(&app, move |d| delete_stored(d, &name)).await
}

/// Chapters translated from the chapter list, all together.
const CHAPTERS: &str = "translated-chapters";

fn kept_size() -> u64 {
    let files = |d: &Path| std::fs::read_dir(d).into_iter().flatten().flatten();
    KEPT.get().map_or(0, |all| files(all).flat_map(|c| files(&c.path()).filter_map(|f| f.metadata().ok()).collect::<Vec<_>>()).map(|m| m.len()).sum())
}

fn delete_stored(dir: &Path, name: &str) -> Result<()> {
    if name == CHAPTERS {
        return Ok(std::fs::remove_dir_all(KEPT.get().context("not ready")?)?);
    }
    // Only what the list shows, never a path.
    let it = stored(dir).into_iter().find(|s| s.name == name).context("it's already gone")?;
    if it.kind == "high" {
        llm::stop();
    }
    let path = dir.join(&it.name);
    Ok(if path.is_dir() { std::fs::remove_dir_all(path)? } else { std::fs::remove_file(path)? })
}

/// The High quality translator (translate_llm.rs): whether to offer it here, whether it's downloaded.
#[derive(Serialize)]
pub struct High {
    offered: bool,
    here: bool,
    size: u64,
    languages: Vec<String>,
}

#[tauri::command]
pub async fn translate_high_status(app: tauri::AppHandle) -> CmdResult<High> {
    off_thread(&app, |d| {
        let mut languages: Vec<String> = list(d)?.into_iter().map(|r| r.target_language).filter(|l| llm::language(l).is_some()).collect();
        languages.sort();
        languages.dedup();
        Ok(High { offered: llm::offered(), here: llm::file(d).is_file(), size: llm::SIZE, languages })
    })
    .await
}

#[tauri::command]
pub async fn translate_high_download(app: tauri::AppHandle) -> CmdResult<()> {
    let out = app.clone();
    off_thread(&app, move |d| {
        let last = std::cell::Cell::new(0);
        crate::notices::translator(true, |notice| {
            crate::translate_llm::download(d, |done, total| {
                notice(done, total);
                if done - last.get() > 4 << 20 || done == total {
                    last.set(done);
                    let _ = out.emit("translate-progress", (done, total));
                }
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn translate_high_delete(app: tauri::AppHandle) -> CmdResult<()> {
    crate::translate_llm::stop();
    off_thread(&app, |d| Ok(std::fs::remove_file(crate::translate_llm::file(d))?)).await
}

/// Null where it couldn't. Emits `translate-high-line` ([job, index, text]) as each is written.
#[tauri::command]
pub async fn translate_high(app: tauri::AppHandle, job: u32, to: String, texts: Vec<String>, terms: Vec<String>, several: bool) -> CmdResult<Vec<Option<String>>> {
    let out = app.clone();
    off_thread(&app, move |dir| {
        crate::translate_llm::Job { dir, to: &to, texts: &texts, terms: &terms, together: together(several) }.run(&mut |i, text| {
            let _ = out.emit("translate-high-line", (job, i, text));
        })
    })
    .await
}

#[tauri::command]
pub fn translate_high_stop() {
    crate::translate_llm::stop();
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

/// `<app data>/translated/<chapter id>/`: chapters translated from the chapter list, kept as long as their
/// download. A novel's text as `<language>.json`, a manga's pages (ChapterTranslator.kt), and an empty
/// `done-<language>` once all of it is there.
static KEPT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn init_kept(data_dir: &Path) {
    let _ = KEPT.set(data_dir.join("translated"));
}

/// Deletes the translations kept of these chapters.
pub fn forget(chapter_ids: &[i64]) {
    for id in chapter_ids {
        if let Some(dir) = KEPT.get() {
            let _ = std::fs::remove_dir_all(dir.join(id.to_string()));
        }
    }
}

fn kept(chapter_id: i64) -> Result<PathBuf> {
    Ok(KEPT.get().context("not ready")?.join(chapter_id.to_string()))
}

/// Deletes the translations of these chapters; their downloads stay.
#[tauri::command]
pub async fn translated_forget(chapter_ids: Vec<i64>) {
    forget(&chapter_ids);
}

/// Free space in bytes and whether the phone is too hot, for the translation queue: `{free, hot}`.
#[tauri::command]
pub async fn phone_state() -> serde_json::Value {
    #[cfg(target_os = "android")]
    if let Some(v) = crate::android_bg::translate_chapter("{\"phone\":true}").ok().and_then(|s| serde_json::from_str(&s).ok()) {
        return v;
    }
    serde_json::json!({})
}

/// Setting `translateNew`: the new chapters of titles that are read translated (`translateNovels`) wait in
/// `translatePending` for the app's queue (translations.svelte.ts), which is told if it's running.
pub fn queue_new(s: &crate::commands::AppState, res: &crate::commands::LibraryUpdateResult) -> Result<()> {
    let settings = s.db.settings()?;
    if settings.get("translateNew").and_then(|v| v.as_bool()) != Some(true) || settings.get("translateTo").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
        return Ok(());
    }
    let ids = |key: &str| -> Vec<i64> { settings.get(key).and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default() };
    let (on, mut pending) = (ids("translateNovels"), ids("translatePending"));
    let before = pending.len();
    for t in res.updated.iter().filter(|t| on.contains(&t.id)) {
        // Oldest first, as they're read.
        for (id, _) in s.db.new_chapters_since(t.id, res.started)?.into_iter().rev() {
            if !pending.contains(&id) {
                pending.push(id);
            }
        }
    }
    if pending.len() > before {
        s.db.set_setting("translatePending", &serde_json::json!(pending))?;
        crate::downloads::tell("translate-new");
    }
    Ok(())
}

/// Deletes translations whose chapter is gone. Its address is kept in the mark: a chapter added later can
/// get the same number.
fn clean_kept(db: &crate::db::Db) {
    for dir in KEPT.get().and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let Ok(id) = dir.file_name().to_string_lossy().parse::<i64>() else { continue };
        let url = db.chapter(id).ok().map(|c| c.url);
        let of = std::fs::read_dir(dir.path()).into_iter().flatten().flatten().find(|f| f.file_name().to_string_lossy().starts_with("done-")).and_then(|f| std::fs::read_to_string(f.path()).ok());
        if url.is_none() || of.is_some_and(|o| !o.is_empty() && Some(&o) != url.as_ref()) {
            let _ = std::fs::remove_dir_all(dir.path());
        }
    }
}

/// Marks a chapter as translated to `to` ("fr", "fr-hq").
#[tauri::command]
pub async fn translated_mark(state: tauri::State<'_, std::sync::Arc<crate::commands::AppState>>, chapter_id: i64, to: String) -> CmdResult<()> {
    (|| -> Result<()> {
        let dir = kept(chapter_id)?;
        std::fs::create_dir_all(&dir)?;
        Ok(std::fs::write(dir.join(format!("done-{}", plain(&to)?)), state.db.chapter(chapter_id)?.url)?)
    })()
    .map_err(|e| format!("{e:#}"))
}

/// The chapters that are translated, and to what.
#[tauri::command]
pub async fn translated_chapters(state: tauri::State<'_, std::sync::Arc<crate::commands::AppState>>) -> CmdResult<BTreeMap<i64, Vec<String>>> {
    clean_kept(&state.db);
    let mut all = BTreeMap::new();
    for dir in KEPT.get().and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let Ok(id) = dir.file_name().to_string_lossy().parse::<i64>() else { continue };
        let to: Vec<String> = std::fs::read_dir(dir.path()).into_iter().flatten().flatten().filter_map(|f| f.file_name().to_str()?.strip_prefix("done-").map(String::from)).collect();
        if !to.is_empty() {
            all.insert(id, to);
        }
    }
    Ok(all)
}

/// `pages` for the chapter list: a manga's languages and the download of what it needs.
#[tauri::command]
pub async fn translate_pages(app: tauri::AppHandle, ask: serde_json::Value) -> CmdResult<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || pages(&app, &ask)).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// Translates a manga chapter without the reader (ChapterTranslator.kt); emits `translate-chapter`, percent.
/// True when it was stopped before the end.
#[tauri::command]
pub async fn manga_translate_chapter(ask: serde_json::Value) -> CmdResult<bool> {
    tauri::async_runtime::spawn_blocking(move || -> Result<bool> {
        #[cfg(target_os = "android")]
        let reply: serde_json::Value = serde_json::from_str(&crate::android_bg::translate_chapter(&ask.to_string())?)?;
        #[cfg(not(target_os = "android"))]
        let reply = serde_json::json!({ "error": format!("only on Android: {ask}") });
        match reply["error"].as_str() {
            Some(e) => anyhow::bail!("{e}"),
            None => Ok(reply["stopped"].as_bool() == Some(true)),
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("{e:#}"))
}

/// Ends `manga_translate_chapter` after the pages under way; with `close` its memory is freed as well.
#[tauri::command]
pub async fn manga_translate_stop(close: bool) {
    #[cfg(target_os = "android")]
    let _ = crate::android_bg::translate_chapter(&format!("{{\"stop\":true,\"close\":{close}}}"));
    let _ = close;
}

/// The notification of the translation queue; `title` empty: it's over.
#[tauri::command]
pub async fn translate_notice(title: String, text: String, percent: u64) {
    crate::notices::translating(&title, &text, percent);
}

/// What the translation queue did, once it's through.
#[tauri::command]
pub async fn translate_finished(title: String, text: String) {
    crate::notices::translated(&title, &text);
}

/// A finished translation, as the page saved it.
#[tauri::command]
pub async fn translation_get(app: tauri::AppHandle, chapter_id: i64, to: String) -> CmdResult<Option<String>> {
    let name = plain(&to).map_err(|e| e.to_string())?;
    if let Some(body) = kept(chapter_id).ok().and_then(|d| std::fs::read_to_string(d.join(format!("{name}.json"))).ok()) {
        return Ok(Some(body));
    }
    Ok(std::fs::read_to_string(chapters(&app)?.join(format!("{chapter_id}-{name}.json"))).ok())
}

#[tauri::command]
pub async fn translation_put(app: tauri::AppHandle, chapter_id: i64, to: String, body: String, keep: Option<bool>) -> CmdResult<()> {
    if keep == Some(true) {
        return (|| -> Result<()> {
            let dir = kept(chapter_id)?;
            std::fs::create_dir_all(&dir)?;
            Ok(std::fs::write(dir.join(format!("{}.json", plain(&to)?)), &body)?)
        })()
        .map_err(|e| format!("{e:#}"));
    }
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
    fn translations_go_with_their_chapter() {
        let dir = temp("kept");
        init_kept(&dir);
        let db = { std::fs::create_dir_all(&dir).unwrap(); crate::db::Db::open(&dir.join("x.db")).unwrap() };
        let gone = kept(999).unwrap();
        std::fs::create_dir_all(&gone).unwrap();
        std::fs::write(gone.join("done-fr"), "/chapter").unwrap();
        clean_kept(&db);
        assert!(!gone.exists(), "no such chapter any more");
        let _ = std::fs::remove_dir_all(dir);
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

    #[test]
    fn lists_what_is_stored() {
        let dir = temp("translate-stored");
        std::fs::create_dir_all(dir.join("en_es")).unwrap();
        std::fs::write(dir.join("en_es/model"), "12345").unwrap();
        std::fs::write(dir.join("models.json"), "{}").unwrap();
        std::fs::write(llm::file(&dir), "123").unwrap();
        let all: Vec<_> = stored(&dir).into_iter().map(|s| (s.name, s.kind, s.size)).collect();
        assert_eq!(all, [("en_es".into(), "fast", 5), ("hy-mt3-q4.gguf".into(), "high", 3)]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn goes_through_english_when_it_must() {
        let r = |a: &str, b: &str| {
            ["model", "lex", "vocab"].map(|t| Record {
                source_language: a.into(),
                target_language: b.into(),
                version: "3.0".into(),
                file_type: t.into(),
                filter: String::new(),
                attachment: Attachment { location: String::new(), hash: String::new(), size: 1 },
            })
        };
        let list: Vec<Record> = [r("ja", "en"), r("en", "es")].into_iter().flatten().collect();
        assert_eq!(steps(&list, "en", "es"), [("en", "es")]);
        assert_eq!(steps(&list, "ja", "es"), [("ja", "en"), ("en", "es")]);
        assert!(steps(&list, "es", "ja").is_empty());
        assert!(page_reader("ja").is_some_and(|f| f.name == "cjk") && page_reader("en").is_some_and(|f| f.name == "latin") && page_reader("ar").is_none());
    }

    /// The page models: `cargo test --lib pages_live -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn pages_live() {
        let dir = temp("pages-live");
        let size = |d: &Path| page_languages(d, "en", false).unwrap().into_iter().find(|l| l.code == "es").unwrap();
        println!("English to Spanish: {:.0} MB", size(&dir).size as f64 / 1e6);
        download_pages(&dir, "en", "es", false, |_, _| {}).unwrap();
        assert!(size(&dir).here);
        std::fs::remove_dir_all(&dir).unwrap();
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
