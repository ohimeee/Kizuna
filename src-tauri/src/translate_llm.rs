//! The "High quality" translator: Tencent's Hy-MT3 1.8B (Apache 2.0) on llama.cpp (src-tauri/llm), for
//! phones strong enough. One model for every language, 1.35 GB, downloaded when it's picked.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use anyhow::{Context, Result, anyhow, ensure};
#[cfg(target_os = "android")]
use std::ffi::CStr;
use std::ffi::{CString, c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

pub const SIZE: u64 = 1_348_432_160;
const URL: &str = "https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/main/Hy-MT3-1.8B-Q4_K_M.gguf";
const HASH: &str = "bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942";
/// Kept loaded this long after the last text, then its memory goes back.
const IDLE: Duration = Duration::from_secs(90);

pub fn file(dir: &Path) -> PathBuf {
    dir.join("hy-mt3-q4.gguf")
}

/// The engine this processor can run; None on 32-bit phones and older processors, where a chapter would
/// take the better part of an hour.
fn library() -> Option<&'static str> {
    #[cfg(all(target_os = "android", target_arch = "aarch64"))]
    {
        if std::arch::is_aarch64_feature_detected!("i8mm") {
            return Some("libkizuna_llm_i8mm.so");
        }
        if std::arch::is_aarch64_feature_detected!("dotprod") && std::arch::is_aarch64_feature_detected!("fp16") {
            return Some("libkizuna_llm_dot.so");
        }
    }
    #[cfg(all(target_os = "android", target_arch = "x86_64"))]
    if std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma") {
        return Some("libkizuna_llm_avx2.so");
    }
    None
}

/// Total memory in bytes (0 when unknown).
fn memory() -> u64 {
    let info = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    info.lines().find_map(|l| l.strip_prefix("MemTotal:")).and_then(|v| v.trim().split(' ').next()?.parse::<u64>().ok()).map_or(0, |kb| kb * 1024)
}

/// Whether to offer it here: a fast enough processor and at least a "6 GB" phone.
pub fn offered() -> bool {
    library().is_some() && memory() > 5_000_000_000
}

type Open = unsafe extern "C" fn(*const c_char, c_int) -> *mut c_void;
type OnText = unsafe extern "C" fn(*mut c_void, *const c_char, c_int) -> bool;
type Answer = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, OnText, *mut c_void) -> c_int;
type Close = unsafe extern "C" fn(*mut c_void);

struct Engine {
    handle: *mut c_void,
    answer: Answer,
    close: Close,
    used: Instant,
}
// Only ever used behind ENGINE's lock.
unsafe impl Send for Engine {}
impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { (self.close)(self.handle) }
    }
}
static ENGINE: Mutex<Option<Engine>> = Mutex::new(None);
/// Raised to stop what's being written (the reader closed or turned it off).
static STOP: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "android")]
unsafe extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(lib: *mut c_void, name: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}

#[cfg(not(target_os = "android"))]
fn open(_: &Path) -> Result<Engine> {
    Err(anyhow!("High quality works only on Android"))
}

#[cfg(target_os = "android")]
fn open(model: &Path) -> Result<Engine> {
    ensure!(model.is_file(), "the High quality translator isn't downloaded");
    let name = CString::new(library().context("this phone can't run the High quality translator")?)?;
    // The big cores: half of them, four at most. More only fight over the memory and heat the phone.
    let threads = (std::thread::available_parallelism().map_or(4, |n| n.get()) / 2).clamp(2, 4) as c_int;
    unsafe {
        let lib = dlopen(name.as_ptr(), 2 /* RTLD_NOW */);
        if lib.is_null() {
            let why = dlerror();
            return Err(anyhow!("{}", if why.is_null() { "engine missing".into() } else { CStr::from_ptr(why).to_string_lossy() }));
        }
        let find = |name: &CStr| {
            let f = dlsym(lib, name.as_ptr());
            if f.is_null() { Err(anyhow!("engine without {name:?}")) } else { Ok(f) }
        };
        let open: Open = std::mem::transmute(find(c"kz_llm_open")?);
        let answer: Answer = std::mem::transmute(find(c"kz_llm_answer")?);
        let close: Close = std::mem::transmute(find(c"kz_llm_close")?);
        let path = CString::new(model.to_string_lossy().as_bytes())?;
        let handle = open(path.as_ptr(), threads);
        ensure!(!handle.is_null(), "the High quality translator couldn't start");
        Ok(Engine { handle, answer, close, used: Instant::now() })
    }
}

struct Writing {
    text: Vec<u8>,
    ticket: u64,
}

unsafe extern "C" fn on_text(user: *mut c_void, piece: *const c_char, len: c_int) -> bool {
    let w = unsafe { &mut *user.cast::<Writing>() };
    w.text.extend_from_slice(unsafe { std::slice::from_raw_parts(piece.cast::<u8>(), len as usize) });
    STOP.load(Ordering::Relaxed) == w.ticket && !looping(&w.text)
}

/// Stuck repeating itself: the last stretch, again and again.
fn looping(text: &[u8]) -> bool {
    (4..=60).any(|n| text.len() >= n * 6 && text[text.len() - n * 6..].chunks_exact(n).all(|c| c == &text[text.len() - n..]))
}

/// The model's name for a language; None when it doesn't know it.
pub fn language(code: &str) -> Option<&'static str> {
    Some(match code {
        "af" => "Afrikaans",
        "ar" => "Arabic",
        "az" => "Azerbaijani",
        "be" => "Belarusian",
        "bg" => "Bulgarian",
        "bn" => "Bengali",
        "ca" => "Catalan",
        "cs" => "Czech",
        "da" => "Danish",
        "de" => "German",
        "el" => "Greek",
        "en" => "English",
        "es" => "Spanish",
        "et" => "Estonian",
        "eu" => "Basque",
        "fa" => "Persian",
        "fi" => "Finnish",
        "fr" => "French",
        "gl" => "Galician",
        "gu" => "Gujarati",
        "he" => "Hebrew",
        "hi" => "Hindi",
        "hr" => "Croatian",
        "hu" => "Hungarian",
        "id" => "Indonesian",
        "is" => "Icelandic",
        "it" => "Italian",
        "ja" => "Japanese",
        "kn" => "Kannada",
        "ko" => "Korean",
        "lt" => "Lithuanian",
        "lv" => "Latvian",
        "ml" => "Malayalam",
        "mr" => "Marathi",
        "ms" => "Malay",
        "nb" => "Norwegian",
        "nl" => "Dutch",
        "pl" => "Polish",
        "pt" => "Portuguese",
        "ro" => "Romanian",
        "ru" => "Russian",
        "sk" => "Slovak",
        "sl" => "Slovenian",
        "sq" => "Albanian",
        "sr" => "Serbian",
        "sv" => "Swedish",
        "ta" => "Tamil",
        "te" => "Telugu",
        "th" => "Thai",
        "tl" => "Filipino",
        "tr" => "Turkish",
        "ug" => "Uyghur",
        "uk" => "Ukrainian",
        "ur" => "Urdu",
        "vi" => "Vietnamese",
        "zh-Hans" => "Simplified Chinese",
        "zh-Hant" => "Traditional Chinese",
        _ => return None,
    })
}

/// Translates texts one by one.
pub fn translate(dir: &Path, to: &str, texts: &[String]) -> Result<Vec<String>> {
    let name = language(to).context("High quality doesn't know this language")?;
    texts
        .iter()
        .map(|t| {
            let request = format!("Translate the following text into {name}. Note that you should **only output the translated result without any additional explanation**:\n\n{t}");
            // Longer than any real translation of it: past that, something went wrong.
            ask(dir, &request, 64 + t.chars().count())
        })
        .collect()
}

/// Answers one request in the model's own chat form. `max` = the most tokens to write.
pub fn ask(dir: &Path, request: &str, max: usize) -> Result<String> {
    let ticket = STOP.load(Ordering::Relaxed);
    let mut engine = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
    ensure!(STOP.load(Ordering::Relaxed) == ticket, "stopped"); // asked before the reader closed
    if engine.is_none() {
        *engine = Some(open(&file(dir))?);
        std::thread::spawn(let_go_when_idle);
    }
    let e = engine.as_mut().context("engine")?;
    // The request is data: it mustn't end the user's turn itself.
    let safe = request.replace("<｜", "< ｜");
    let prompt = CString::new(format!("<｜hy_begin▁of▁sentence｜><｜hy_User｜>{safe}<｜hy_Assistant｜>").replace('\0', ""))?;
    let mut w = Writing { text: vec![], ticket };
    let written = unsafe { (e.answer)(e.handle, prompt.as_ptr(), max as c_int, on_text, (&raw mut w).cast()) };
    e.used = Instant::now();
    ensure!(STOP.load(Ordering::Relaxed) == ticket, "stopped");
    ensure!(written != -1, "this text is too long to translate at once");
    ensure!(written >= 0, "the High quality translator failed");
    ensure!(!looping(&w.text), "the translator got stuck repeating itself");
    ensure!((written as usize) < max, "the translation was cut off");
    Ok(String::from_utf8_lossy(&w.text).trim().to_string())
}

fn let_go_when_idle() {
    loop {
        std::thread::sleep(Duration::from_secs(15));
        let mut engine = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
        match engine.as_ref() {
            Some(e) if e.used.elapsed() < IDLE => {}
            _ => {
                *engine = None;
                return;
            }
        }
    }
}

/// Stops what's being written now.
pub fn stop() {
    STOP.fetch_add(1, Ordering::Relaxed);
}

/// Downloads the model, carrying on where an earlier try stopped.
pub fn download(dir: &Path, progress: impl Fn(u64, u64)) -> Result<()> {
    use sha2::{Digest, Sha256};
    use std::io::{Read, Seek, Write};
    let (done_file, part) = (file(dir), dir.join("hy-mt3.part"));
    if done_file.is_file() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    let mut out = std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true).open(&part)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    loop {
        let n = out.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        done += n as u64;
    }
    if done < SIZE {
        let client = reqwest::blocking::Client::builder().connect_timeout(Duration::from_secs(20)).timeout(None).build()?;
        let mut request = client.get(URL);
        if done > 0 {
            request = request.header("Range", format!("bytes={done}-"));
        }
        let mut response = request.send().and_then(|r| r.error_for_status()).context("the download failed")?;
        if done > 0 && response.status().as_u16() != 206 {
            // The server starts over.
            out.set_len(0)?;
            out.rewind()?;
            hash = Sha256::new();
            done = 0;
        }
        loop {
            let n = response.read(&mut buf).context("the download was interrupted; it carries on from here next time")?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            hash.update(&buf[..n]);
            done += n as u64;
            ensure!(done <= SIZE, "the download isn't what was expected");
            progress(done, SIZE);
        }
        out.sync_all()?;
    }
    ensure!(done >= SIZE, "the download was interrupted; it carries on from here next time");
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != HASH {
        drop(out);
        std::fs::remove_file(&part)?;
        anyhow::bail!("the download was damaged; try again");
    }
    drop(out);
    Ok(std::fs::rename(&part, &done_file)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notices_a_loop() {
        assert!(looping("jaja jaja jaja jaja jaja jaja jaja ".repeat(2).as_bytes()));
        assert!(looping(format!("Bueno, {}", "no lo sé. ".repeat(6)).as_bytes()));
        assert!(!looping("No, no, no. No lo haré, ni hoy ni nunca, y tú tampoco lo harás.".as_bytes()));
        assert!(!looping(b""));
    }
}
