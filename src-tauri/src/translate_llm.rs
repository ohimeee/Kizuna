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

/// Least memory to offer it with: "8 GB" phones, which report some 7.2 to 7.7 (6 GB ones under 6). Kizuna
/// takes up to 2.8 GB with it on manga pages. Emulators (x86_64) get by with less, for testing.
const MEMORY: u64 = if cfg!(target_arch = "x86_64") { 5_000_000_000 } else { 6_500_000_000 };

/// Whether to offer it here: a fast enough processor and enough memory.
pub fn offered() -> bool {
    library().is_some() && memory() > MEMORY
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

struct Writing<'a> {
    text: Vec<u8>,
    ticket: u64,
    /// Lines passed on so far, and where the next one starts.
    lines: usize,
    from: usize,
    on_line: &'a mut dyn FnMut(usize, &str),
}

unsafe extern "C" fn on_text(user: *mut c_void, piece: *const c_char, len: c_int) -> bool {
    let w = unsafe { &mut *user.cast::<Writing<'_>>() };
    w.text.extend_from_slice(unsafe { std::slice::from_raw_parts(piece.cast::<u8>(), len as usize) });
    while let Some(end) = w.text[w.from..].iter().position(|b| *b == b'\n') {
        let line = String::from_utf8_lossy(&w.text[w.from..w.from + end]).trim().to_string();
        w.from += end + 1;
        if !line.is_empty() {
            (w.on_line)(w.lines, &line);
            w.lines += 1;
        }
    }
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

/// Characters per request. Several paragraphs together keep their quotes and their sense far better
/// than one by one; more would make the first one wait longer.
const TOGETHER: usize = 1200;

/// One job: its texts go out several at a time, a line each, and come back a line each.
pub struct Job<'a> {
    pub dir: &'a Path,
    pub to: &'a str,
    pub texts: &'a [String],
    /// Names and invented words to keep as they are; each request gets those in it.
    pub terms: &'a [String],
}

impl Job<'_> {
    /// None where the model couldn't: the page falls back on the small translator. `on_line` gets each
    /// text as soon as it's written (it can still be corrected by the result).
    pub fn run(&self, on_line: &mut dyn FnMut(usize, &str)) -> Result<Vec<Option<String>>> {
        let name = language(self.to).context("High quality doesn't know this language")?;
        let mut out = vec![None; self.texts.len()];
        let mut group: Vec<usize> = vec![];
        let mut size = 0;
        for (i, t) in self.texts.iter().enumerate() {
            if !t.chars().any(char::is_alphabetic) {
                out[i] = Some(t.clone()); // "...", "!!!": the model would drop or merge them
                continue;
            }
            // Chinese, Japanese and Korean say more in fewer characters.
            let long = t.chars().map(|c| if is_cjk(c) { 3 } else { 1 }).sum::<usize>();
            if !group.is_empty() && size + long > TOGETHER {
                self.group(name, &std::mem::take(&mut group), &mut out, on_line)?;
                size = 0;
            }
            group.push(i);
            size += long;
        }
        if !group.is_empty() {
            self.group(name, &group, &mut out, on_line)?;
        }
        Ok(out)
    }

    fn group(&self, name: &str, which: &[usize], out: &mut [Option<String>], on_line: &mut dyn FnMut(usize, &str)) -> Result<()> {
        let lines: Vec<String> = which.iter().map(|&i| shorten_shouts(&self.texts[i].replace(['\r', '\n'], " "))).collect();
        let text = lines.join("\n");
        let terms: Vec<&String> = self.terms.iter().filter(|t| text.contains(t.as_str())).take(20).collect();
        let mut request = String::new();
        if !terms.is_empty() {
            request.push_str("Reference the following translations:\n");
            for t in &terms {
                request.push_str(&format!("{t} translates to {t}\n"));
            }
            request.push('\n');
        }
        let only = if terms.is_empty() { "should **only output" } else { "must **ONLY output" };
        request.push_str(&format!("Translate the following text into {name}. Note that you {only} the translated result without any additional explanation**:\n\n{text}"));
        // No real translation is longer than about three times its source.
        let tokens: usize = text.chars().map(|c| if is_cjk(c) { 3 } else { 1 }).sum::<usize>() / 3;
        let answer = ask(self.dir, &request, tokens * 3 + 40, &mut |n, line| {
            if n < which.len() {
                on_line(which[n], line)
            }
        })?;
        let got: Vec<&str> = answer.as_deref().unwrap_or("").lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        if got.len() != which.len() {
            // Lines merged, dropped or cut off: never guess which is which, ask again in halves.
            if which.len() > 1 {
                let (a, b) = which.split_at(which.len() / 2);
                self.group(name, a, out, on_line)?;
                return self.group(name, b, out, on_line);
            }
            if got.is_empty() {
                return Ok(());
            }
            out[which[0]] = checked(&self.texts[which[0]], &got.join(" "), self.to);
            return Ok(());
        }
        for (&i, line) in which.iter().zip(&got) {
            out[i] = checked(&self.texts[i], line, self.to);
            if out[i].is_none() && which.len() > 1 {
                self.group(name, &[i], out, on_line)?;
            }
        }
        Ok(())
    }
}

fn is_cjk(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}' | '\u{f900}'..='\u{faff}')
}

/// "Nooooooo" and "ha ha ha ha ha ha" send the model into a loop: at most three of anything.
fn shorten_shouts(text: &str) -> String {
    let c: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    'next: while i < c.len() {
        for n in 1..=8 {
            let unit = &c[i..(i + n).min(c.len())];
            if unit.len() < n || !unit.iter().any(|c| c.is_alphabetic()) {
                continue;
            }
            let mut times = 1;
            while c.get(i + times * n..i + (times + 1) * n) == Some(unit) {
                times += 1;
            }
            if times >= 4 {
                (0..3).for_each(|_| out.extend(unit));
                i += times * n;
                continue 'next;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

fn tags(text: &str) -> Vec<&str> {
    text.split('<').skip(1).filter_map(|t| t.split_once('>')).map(|(t, _)| t).collect()
}

/// A line of the answer, put right where that's safe, or None when it can't be a translation of `source`.
fn checked(source: &str, line: &str, to: &str) -> Option<String> {
    let mut line = line.to_string();
    if !source.contains("**") {
        line = line.replace("**", "");
    }
    if ["Background Information", "Source Text", " translates to ", "additional explanation"].iter().any(|l| line.contains(l) && !source.contains(l)) {
        return None;
    }
    let cjk_target = matches!(to, "ja" | "ko" | "zh-Hans" | "zh-Hant");
    if !cjk_target && line.chars().any(|c| is_cjk(c) && !source.contains(c)) {
        return None;
    }
    let (a, b) = (source.chars().count(), line.chars().count());
    if a >= 20 && !cjk_target && !source.chars().any(is_cjk) && (b * 10 < a * 4 || b * 10 > a * 30) {
        return None;
    }
    if tags(source) != tags(&line) {
        // Bold or italic lost its end: better plain than spilling over the rest.
        let mut plain = String::new();
        let mut inside = false;
        for c in line.chars() {
            match c {
                '<' => inside = true,
                '>' if inside => inside = false,
                c if !inside => plain.push(c),
                _ => {}
            }
        }
        line = plain;
    }
    // Quotes and system brackets around the whole line.
    let quote = |c: char| "\"“”«»„‟".contains(c);
    let wrapped = |t: &str, open: &dyn Fn(char) -> bool, close: &dyn Fn(char) -> bool| t.starts_with(open) && t.ends_with(close);
    if wrapped(source, &|c| c == '[', &|c| c == ']') && !line.contains(['[', ']']) {
        line = format!("[{line}]");
    } else if wrapped(source, &quote, &quote) && !line.contains(quote) && !line.starts_with(['—', '-', '–', '「', '‘']) {
        line = format!("“{line}”");
    }
    (!line.trim().is_empty()).then(|| line.trim().to_string())
}

/// Answers one request in the model's own chat form; None when the answer is no good (stuck, cut off).
/// `max` = the most tokens to write; `on_line` gets each finished line with its number.
fn ask(dir: &Path, request: &str, max: usize, on_line: &mut dyn FnMut(usize, &str)) -> Result<Option<String>> {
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
    let mut w = Writing { text: vec![], ticket, lines: 0, from: 0, on_line };
    let written = unsafe { (e.answer)(e.handle, prompt.as_ptr(), max as c_int, on_text, (&raw mut w).cast()) };
    e.used = Instant::now();
    ensure!(STOP.load(Ordering::Relaxed) == ticket, "stopped");
    ensure!(written >= -1, "the High quality translator failed");
    // -1: too long for the model at once; the caller halves it.
    if written == -1 || looping(&w.text) || written as usize >= max {
        return Ok(None);
    }
    Ok(Some(String::from_utf8_lossy(&w.text).trim().to_string()))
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

    #[test]
    fn shouts_get_shorter_and_words_stay() {
        assert_eq!(shorten_shouts("Noooooooo!"), "Nooo!");
        assert!(shorten_shouts(&"ha ".repeat(12)).len() <= 12);
        assert_eq!(shorten_shouts("The committee will discuss Mississippi."), "The committee will discuss Mississippi.");
        assert_eq!(shorten_shouts("Wait........ 1000000 gold"), "Wait........ 1000000 gold");
    }

    #[test]
    fn puts_lines_right_or_turns_them_down() {
        assert_eq!(checked("[Ding! Level up.]", "¡Ding! Subes de nivel.", "es").unwrap(), "[¡Ding! Subes de nivel.]");
        assert_eq!(checked("“Come here.”", "Ven aquí.", "es").unwrap(), "“Ven aquí.”");
        assert_eq!(checked("“Come here.”", "—Ven aquí.", "es").unwrap(), "—Ven aquí.");
        assert_eq!(checked("He was <i>very</i> tired.", "Estaba <i>muy cansado.", "es").unwrap(), "Estaba muy cansado.");
        assert!(checked("He opened the door and walked in slowly.", "他打开了门", "es").is_none());
        assert!(checked("He opened the door and walked in slowly.", "Abrió.", "es").is_none());
    }
}
