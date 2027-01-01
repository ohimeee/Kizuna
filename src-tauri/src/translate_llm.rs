//! The "High quality" translator: Tencent's Hy-MT3 1.8B (Apache 2.0) on llama.cpp (src-tauri/llm), for
//! phones strong enough. One model for every language, 1.35 GB, downloaded when it's picked.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use anyhow::{Context, Result, anyhow, ensure};
#[cfg(target_os = "android")]
use std::ffi::CStr;
use std::ffi::{CString, c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;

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

type Open = unsafe extern "C" fn(*const c_char, c_int, c_int) -> *mut c_void;
type Start = unsafe extern "C" fn(*mut c_void, *const c_char, c_int) -> c_int;
type OnText = unsafe extern "C" fn(*mut c_void, c_int, *const c_char, c_int) -> bool;
type OnEnd = unsafe extern "C" fn(*mut c_void, c_int, c_int);
type Step = unsafe extern "C" fn(*mut c_void, OnText, OnEnd, *mut c_void) -> c_int;
type Drop_ = unsafe extern "C" fn(*mut c_void, c_int);
type Close = unsafe extern "C" fn(*mut c_void);

/// llm.cpp's side. Only ever used by the thread that opened it (`work`).
struct Engine {
    handle: *mut c_void,
    together: usize,
    start: Start,
    step: Step,
    drop: Drop_,
    close: Close,
}
impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { (self.close)(self.handle) }
    }
}
/// Raised to stop what's being written (the reader closed or turned it off).
static STOP: AtomicU64 = AtomicU64::new(0);

/// How many texts "Several at once" writes together. On a Snapdragon 8+ Gen 1 four are written at 31
/// tokens a second in all, two or three at 15, one at 14: the processor works in fours.
pub const SEVERAL: usize = 4;

/// The strong cores, two to four: a weak one would hold up the others at every token, and more than
/// four only fight over the memory and heat the phone.
fn threads() -> usize {
    let cores = std::thread::available_parallelism().map_or(4, |n| n.get());
    let each = |file: &str| -> Vec<u64> { (0..cores).filter_map(|i| std::fs::read_to_string(format!("/sys/devices/system/cpu/cpu{i}/{file}")).ok()?.trim().parse().ok()).collect() };
    let mut power = each("cpu_capacity");
    if power.len() < cores {
        power = each("cpufreq/cpuinfo_max_freq");
    }
    strong(&power, cores)
}

/// `power`: of each core, in any unit; fewer than `cores` when the phone doesn't say.
fn strong(power: &[u64], cores: usize) -> usize {
    let most = power.iter().max().copied().unwrap_or(0);
    let n = if power.len() < cores || most == 0 { cores / 2 } else { power.iter().filter(|p| **p * 2 >= most).count() };
    n.clamp(2, 4)
}

#[cfg(target_os = "android")]
unsafe extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(lib: *mut c_void, name: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}

#[cfg(not(target_os = "android"))]
fn open(_: &Path, _: usize) -> Result<Engine> {
    Err(anyhow!("High quality works only on Android"))
}

#[cfg(target_os = "android")]
fn open(model: &Path, together: usize) -> Result<Engine> {
    ensure!(model.is_file(), "the High quality translator isn't downloaded");
    let name = CString::new(library().context("this phone can't run the High quality translator")?)?;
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
        let start: Start = std::mem::transmute(find(c"kz_llm_start")?);
        let step: Step = std::mem::transmute(find(c"kz_llm_step")?);
        let drop: Drop_ = std::mem::transmute(find(c"kz_llm_drop")?);
        let close: Close = std::mem::transmute(find(c"kz_llm_close")?);
        let path = CString::new(model.to_string_lossy().as_bytes())?;
        let handle = open(path.as_ptr(), threads() as c_int, together as c_int);
        ensure!(!handle.is_null(), "the High quality translator couldn't start");
        Ok(Engine { handle, together, start, step, drop, close })
    }
}

/// What an asker hears of its text.
enum Said {
    Piece(Vec<u8>),
    /// All of it: the tokens written, or -1, too long for the model at once.
    End(c_int),
    Broke(String),
}

struct Asked {
    model: PathBuf,
    prompt: CString,
    max: c_int,
    ticket: u64,
    together: usize,
    say: mpsc::Sender<Said>,
}

/// The way to the thread that has the engine, while there is one.
static LINE: Mutex<Option<mpsc::Sender<Asked>>> = Mutex::new(None);

/// Who has which place in the engine.
type Places = Vec<Option<Asked>>;

unsafe extern "C" fn on_text(user: *mut c_void, which: c_int, piece: *const c_char, len: c_int) -> bool {
    let places = unsafe { &*user.cast::<Places>() };
    let piece = unsafe { std::slice::from_raw_parts(piece.cast::<u8>(), len as usize) }.to_vec();
    // Nobody hears it any more: they stopped it.
    places[which as usize].as_ref().is_some_and(|a| a.ticket == STOP.load(Ordering::Relaxed) && a.say.send(Said::Piece(piece)).is_ok())
}

unsafe extern "C" fn on_end(user: *mut c_void, which: c_int, how: c_int) {
    let places = unsafe { &mut *user.cast::<Places>() };
    if let Some(a) = places[which as usize].take() {
        let _ = a.say.send(Said::End(how));
    }
}

/// The engine's own thread: takes texts from everyone who asks and writes as many together as it was
/// opened for. Ends, and gives the memory back, when nobody has asked for a while.
fn work(line: mpsc::Receiver<Asked>) {
    let mut engine: Option<Engine> = None;
    let mut waiting = std::collections::VecDeque::<Asked>::new();
    let mut places = Places::new();
    loop {
        waiting.extend(line.try_iter());
        let now = STOP.load(Ordering::Relaxed);
        waiting.retain(|a| a.ticket == now);
        if let Some(e) = &engine {
            for (i, t) in places.iter_mut().enumerate() {
                if t.as_ref().is_some_and(|a| a.ticket != now) {
                    unsafe { (e.drop)(e.handle, i as c_int) };
                    *t = None;
                }
            }
        }
        let idle = places.iter().all(Option::is_none);
        if idle && waiting.is_empty() {
            match line.recv_timeout(IDLE) {
                Ok(a) => waiting.push_back(a),
                Err(_) => {
                    let mut open = LINE.lock().unwrap_or_else(|e| e.into_inner());
                    match line.try_recv() {
                        Ok(a) => waiting.push_back(a), // just in time
                        Err(_) => {
                            *open = None;
                            return;
                        }
                    }
                }
            }
            continue;
        }
        // Another number at once ("Several at once" was switched): opened again for it.
        if idle && engine.as_ref().is_none_or(|e| e.together != waiting[0].together) {
            engine = None;
            match open(&waiting[0].model, waiting[0].together) {
                Ok(e) => {
                    places = (0..e.together).map(|_| None).collect();
                    engine = Some(e);
                }
                Err(e) => {
                    let _ = waiting.pop_front().map(|a| a.say.send(Said::Broke(format!("{e:#}"))));
                    continue;
                }
            }
        }
        let Some(e) = &engine else { continue };
        while waiting.front().is_some_and(|a| a.together == e.together) && places.iter().any(Option::is_none) {
            let Some(a) = waiting.pop_front() else { break };
            match unsafe { (e.start)(e.handle, a.prompt.as_ptr(), a.max) } {
                i if i >= 0 => places[i as usize] = Some(a),
                -1 => drop(a.say.send(Said::End(-1))),
                _ => {
                    waiting.push_front(a);
                    break;
                }
            }
        }
        if places.iter().all(Option::is_none) {
            continue;
        }
        if held() {
            std::thread::sleep(Duration::from_millis(10));
            continue;
        }
        let left = unsafe { (e.step)(e.handle, on_text, on_end, (&raw mut places).cast()) };
        if left < 0 {
            for a in places.iter_mut().filter_map(Option::take) {
                let _ = a.say.send(Said::Broke("the High quality translator failed".into()));
            }
            engine = None;
        }
    }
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

/// Requests so far.
pub static ASKED: AtomicU32 = AtomicU32::new(0);

/// One job: its texts go out several at a time, a line each, and come back a line each.
pub struct Job<'a> {
    pub dir: &'a Path,
    pub to: &'a str,
    pub texts: &'a [String],
    /// Names and invented words to keep as they are; each request gets those in it.
    pub terms: &'a [String],
    /// Requests at once: 1, or `SEVERAL`.
    pub together: usize,
}

type OnLine<'a> = &'a mut (dyn FnMut(usize, &str) + Send);

impl Job<'_> {
    /// None where the model couldn't: the page falls back on the small translator. `on_line` gets each
    /// text as soon as it's written (it can still be corrected by the result).
    pub fn run(&self, on_line: OnLine) -> Result<Vec<Option<String>>> {
        let name = language(self.to).context("High quality doesn't know this language")?;
        let mut out = vec![None; self.texts.len()];
        // A page that shouts the same thing ten times: written once. The model merges lines that are the
        // same, which had them asked for again and again (88 s for one page), and worded them differently.
        let first: Vec<usize> = self.texts.iter().map(|t| self.texts.iter().position(|o| o.trim() == t.trim()).unwrap_or(0)).collect();
        let mut groups: Vec<Vec<usize>> = vec![];
        let mut size = TOGETHER;
        for (i, t) in self.texts.iter().enumerate() {
            if first[i] != i {
                continue;
            }
            if !t.chars().any(char::is_alphabetic) {
                out[i] = Some(t.clone()); // "...", "!!!": the model would drop or merge them
                continue;
            }
            // Chinese, Japanese and Korean say more in fewer characters.
            let long = t.chars().map(|c| if is_cjk(c) { 3 } else { 1 }).sum::<usize>();
            match groups.last_mut() {
                Some(g) if size + long <= TOGETHER => g.push(i),
                _ => {
                    groups.push(vec![i]);
                    size = 0;
                }
            }
            size += long;
        }
        let on_line = Mutex::new(on_line);
        let next = std::sync::atomic::AtomicUsize::new(0);
        let some = || -> Result<Vec<(usize, Option<String>)>> {
            let mut done = vec![];
            while let Some(g) = groups.get(next.fetch_add(1, Ordering::Relaxed)) {
                self.group(name, g, &mut done, &on_line)?;
            }
            Ok(done)
        };
        let done = if self.together > 1 && groups.len() > 1 {
            std::thread::scope(|s| {
                let all: Vec<_> = (0..self.together.min(groups.len())).map(|_| s.spawn(&some)).collect();
                all.into_iter().map(|t| t.join().unwrap_or_else(|_| Err(anyhow!("the High quality translator failed")))).collect::<Result<Vec<_>>>()
            })?
        } else {
            vec![some()?]
        };
        for (i, text) in done.into_iter().flatten() {
            out[i] = text;
        }
        for (i, &f) in first.iter().enumerate() {
            if f != i {
                out[i] = out[f].clone();
            }
        }
        Ok(out)
    }

    /// `ASKED` counts the requests, for the log: lines that come back merged are asked for again.
    fn group(&self, name: &str, which: &[usize], out: &mut Vec<(usize, Option<String>)>, on_line: &Mutex<OnLine>) -> Result<()> {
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
        ASKED.fetch_add(1, Ordering::Relaxed);
        let answer = ask(self.dir, &request, tokens * 3 + 40, self.together, &mut |n, line| {
            if n < which.len() {
                (on_line.lock().unwrap_or_else(|e| e.into_inner()))(which[n], line)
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
            if !got.is_empty() {
                out.push((which[0], checked(&self.texts[which[0]], &got.join(" "), self.to)));
            }
            return Ok(());
        }
        for (&i, line) in which.iter().zip(&got) {
            let good = checked(&self.texts[i], line, self.to);
            if good.is_none() && which.len() > 1 {
                self.group(name, &[i], out, on_line)?;
            } else {
                out.push((i, good));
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

/// Has the model loaded (some seconds) before the first page is read and its texts are there.
pub fn warm(dir: &Path, together: usize) {
    if !file(dir).is_file() {
        return;
    }
    let dir = dir.to_path_buf();
    std::thread::spawn(move || ask(&dir, "Hi", 1, together, &mut |_, _| {}));
}

/// Answers one request in the model's own chat form; None when the answer is no good (stuck, cut off).
/// `max` = the most tokens to write; `on_line` gets each finished line with its number.
fn ask(dir: &Path, request: &str, max: usize, together: usize, on_line: &mut dyn FnMut(usize, &str)) -> Result<Option<String>> {
    let ticket = STOP.load(Ordering::Relaxed);
    // The request is data: it mustn't end the user's turn itself.
    let safe = request.replace("<｜", "< ｜");
    let prompt = CString::new(format!("<｜hy_begin▁of▁sentence｜><｜hy_User｜>{safe}<｜hy_Assistant｜>").replace('\0', ""))?;
    let (say, hear) = mpsc::channel();
    {
        let mut line = LINE.lock().unwrap_or_else(|e| e.into_inner());
        let to = line.get_or_insert_with(|| {
            let (to, line) = mpsc::channel();
            std::thread::spawn(move || work(line));
            to
        });
        if to.send(Asked { model: file(dir), prompt, max: max as c_int, ticket, together, say }).is_err() {
            *line = None; // its thread broke down: the next text starts another
            return Err(anyhow!("the High quality translator failed"));
        }
    }
    let (mut text, mut from, mut lines) = (vec![], 0, 0);
    // Its end without a word: stopped.
    while let Ok(said) = hear.recv() {
        ensure!(STOP.load(Ordering::Relaxed) == ticket, "stopped");
        match said {
            Said::Piece(p) => text.extend_from_slice(&p),
            Said::Broke(why) => return Err(anyhow!(why)),
            // -1: the caller halves it.
            Said::End(written) => return Ok((written >= 0 && (written as usize) < max).then(|| String::from_utf8_lossy(&text).trim().to_string())),
        }
        if looping(&text) {
            return Ok(None); // nobody hears the rest: it stops
        }
        while let Some(end) = text[from..].iter().position(|b| *b == b'\n') {
            let line = String::from_utf8_lossy(&text[from..from + end]).trim().to_string();
            from += end + 1;
            if !line.is_empty() {
                on_line(lines, &line);
                lines += 1;
            }
        }
    }
    Err(anyhow!("stopped"))
}

/// Since when the engine waits for something else that needs the strong cores.
static HELD: Mutex<Option<std::time::Instant>> = Mutex::new(None);
/// Longer than that is a mistake (the page that asked for it is gone): on it goes.
const HOLD_AT_MOST: Duration = Duration::from_secs(20);

/// The engine waits between two tokens while `on`: pages being read or drawn (manga-worker.js).
pub fn hold(on: bool) {
    *HELD.lock().unwrap_or_else(|e| e.into_inner()) = on.then(std::time::Instant::now);
}

fn held() -> bool {
    HELD.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() < HOLD_AT_MOST)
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
    fn counts_the_strong_cores() {
        assert_eq!(strong(&[250, 250, 250, 250, 800, 800, 800, 1024], 8), 4); // Snapdragon 8+ Gen 1
        assert_eq!(strong(&[420, 420, 420, 420, 420, 420, 1024, 1024], 8), 2);
        assert_eq!(strong(&[871, 871, 871, 871, 871, 871, 1024, 1024], 8), 4); // 8 Elite
        assert_eq!(strong(&[], 8), 4); // it doesn't say
        assert_eq!(strong(&[1024], 1), 2);
    }

    #[test]
    fn waits_only_while_held() {
        hold(true);
        assert!(held());
        hold(false);
        assert!(!held());
    }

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
