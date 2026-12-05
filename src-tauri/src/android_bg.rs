//! Entry points for Android's Kotlin side: the Rust core called from a WorkManager worker, with no window or Tauri runtime
//! (the app can be closed). Proves background library updates can reuse the same Rust code.
use jni::objects::{JClass, JString};
use jni::sys::jstring;
use jni::JNIEnv;
use std::path::Path;
use std::time::Instant;

#[unsafe(no_mangle)]
pub extern "system" fn Java_app_kizuna_beta_LibraryWorker_nativeProbe<'l>(
    mut env: JNIEnv<'l>,
    _class: JClass<'l>,
    data_dir: JString<'l>,
) -> jstring {
    let dir: String = env.get_string(&data_dir).map(Into::into).unwrap_or_default();
    let out = probe(&dir).unwrap_or_else(|e| format!("error: {e:#}"));
    env.new_string(out).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}

fn probe(dir: &str) -> anyhow::Result<String> {
    let t = Instant::now();
    let db = crate::db::Db::open(&Path::new(dir).join("kizuna.db"))?;
    let library = db.library()?;
    let index = crate::plugins::fetch_index(crate::plugins::DEFAULT_INDEX_URL)?;
    Ok(format!(
        "library: {} titles; novel plugin index: {} plugins (network ok); {} ms",
        library.len(),
        index.len(),
        t.elapsed().as_millis()
    ))
}

/// Called once per process (MainActivity and LibraryWorker) before any Rust networking: without it
/// every HTTPS request from reqwest fails on Android ("couldn't connect").
#[jni22::jni_mangle("app.kizuna.beta.KizunaNative")]
pub fn init_tls<'caller>(
    mut unowned_env: jni22::EnvUnowned<'caller>,
    _class: jni22::objects::JClass<'caller>,
    context: jni22::objects::JObject<'caller>,
) {
    use jni22::errors::ThrowRuntimeExAndDefault;
    unowned_env
        .with_env(|env| rustls_platform_verifier::android::init_with_env(env, context))
        .resolve::<ThrowRuntimeExAndDefault>();
}

/// Debug check (DebugHooks): one request through `browser::request` (the path Cloudflare-protected novel sources use).
/// Blocks until done, so MainActivity calls it off the main thread.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_kizuna_beta_KizunaNative_browserFetch<'l>(
    mut env: JNIEnv<'l>,
    _class: JClass<'l>,
    url: JString<'l>,
) -> jstring {
    let url: String = env.get_string(&url).map(Into::into).unwrap_or_default();
    let t = Instant::now();
    let out = match crate::browser::request(&url, "GET", None, &[]) {
        Ok(body) => format!("ok in {} ms, {} bytes: {}", t.elapsed().as_millis(), body.len(), body.chars().take(160).collect::<String>().replace('\n', " ")),
        Err(e) => format!("error after {} ms: {e:#}", t.elapsed().as_millis()),
    };
    env.new_string(out).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}
