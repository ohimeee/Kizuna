//! `kimg://` image route for manga covers and pages. The webview can't send each source's
//! required headers (Referer, cookies, custom image interceptors), so images are fetched by the
//! extension host with the source's own client, cached on disk, then served from here.
//!
//!   kimg://localhost/i?s=<source id>&u=<image url>    direct image
//!   kimg://localhost/i?s=<source id>&p=<page url>     image URL resolved from a reader page
//!   kimg://localhost/i?s=<source id>&u=<image>&p=<page url>   a reader page with both (cached by
//!                                                       image URL; the page URL goes to the source)
//!
//!   kimg://localhost/i?c=<file>                       a cover the user set (<app data>/covers)
//!
//!   `&t=1` on a direct image: a cover thumbnail (at most THUMB_WIDTH wide, cached beside the
//!   original), so a grid doesn't decode dozens of full-size covers.
//!
//! (On Windows the webview addresses it as http://kimg.localhost/...)

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow};
use tauri::http::{Response, StatusCode, header};

use super::ExtHost;

pub fn handle(
    host: &ExtHost,
    plugins: &crate::plugins::PluginStore,
    cache_dir: &Path,
    covers: &Path,
    downloads: &crate::downloads::Downloads,
    db: &crate::db::Db,
    uri: &str,
) -> Response<Vec<u8>> {
    match serve(host, plugins, cache_dir, covers, downloads, db, uri) {
        Ok((bytes, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "max-age=604800")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(bytes)
            .unwrap(),
        Err(e) => Response::builder()
            .status(StatusCode::BAD_GATEWAY)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(format!("{e:#}").into_bytes())
            .unwrap(),
    }
}

/// The bytes and content type behind a `kimg` URL (the reader's long-press save / share).
pub fn fetch(
    host: &ExtHost,
    plugins: &crate::plugins::PluginStore,
    cache_dir: &Path,
    covers: &Path,
    downloads: &crate::downloads::Downloads,
    db: &crate::db::Db,
    uri: &str,
) -> Result<(Vec<u8>, &'static str)> {
    serve(host, plugins, cache_dir, covers, downloads, db, uri)
}

fn serve(
    host: &ExtHost,
    plugins: &crate::plugins::PluginStore,
    cache_dir: &Path,
    covers: &Path,
    downloads: &crate::downloads::Downloads,
    db: &crate::db::Db,
    uri: &str,
) -> Result<(Vec<u8>, &'static str)> {
    let parsed = url::Url::parse(uri).with_context(|| format!("bad image url {uri}"))?;
    // A cover the user set: a bare file name in the covers folder, nothing else.
    if let Some((_, c)) = parsed.query_pairs().find(|(k, _)| k == "c") {
        if c.is_empty() || c.contains(['/', '\\']) || c.contains("..") {
            anyhow::bail!("bad cover {c}");
        }
        let bytes = std::fs::read(covers.join(c.as_ref())).with_context(|| format!("reading cover {c}"))?;
        let mime = sniff(&bytes);
        return Ok((bytes, mime));
    }
    // A downloaded page: `?l=<chapter id>/<file>`, only ever a page of a downloaded chapter.
    if let Some((_, l)) = parsed.query_pairs().find(|(k, _)| k == "l") {
        let bytes = downloads.page_bytes(db, &l).ok_or_else(|| anyhow!("bad local page {l}"))?;
        let mime = sniff(&bytes);
        return Ok((bytes, mime));
    }
    let mut source = None;
    let mut image = None;
    let mut page = None;
    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "s" => source = Some(v.into_owned()),
            "u" => image = Some(v.into_owned()),
            "p" => page = Some(v.into_owned()),
            _ => {}
        }
    }
    let source = source.ok_or_else(|| anyhow!("missing source"))?;
    let path = cached_file(host, plugins, cache_dir, &source, image.as_deref(), page.as_deref())?;
    let thumb = parsed.query_pairs().any(|(k, v)| k == "t" && v == "1");
    if thumb && let Some(bytes) = thumbnail(&path) {
        return Ok((bytes, "image/jpeg"));
    }
    let bytes = std::fs::read(&path)?;
    let mime = sniff(&bytes);
    Ok((bytes, mime))
}

/// The image cache's file for an image (`image` = its URL) or a reader page (`page` = its page URL),
/// fetched first when it isn't there yet. Android's native reader decodes straight from this file.
pub fn cached_file(
    host: &ExtHost,
    plugins: &crate::plugins::PluginStore,
    cache_dir: &Path,
    source: &str,
    image: Option<&str>,
    page: Option<&str>,
) -> Result<PathBuf> {
    let key = match (image, page) {
        (Some(u), _) => format!("{source}|{u}"),
        (None, Some(p)) => format!("{source}|page|{p}"),
        _ => anyhow::bail!("missing image or page url"),
    };
    let path: PathBuf = cache_dir.join(format!("{:x}", md5::compute(key.as_bytes())));

    if !path.is_file() && let Ok(plugin) = plugins.path_for(source) {
        let url = image.or(page).ok_or_else(|| anyhow!("missing image url"))?;
        std::fs::create_dir_all(cache_dir)?;
        plugin_image(&plugin, url, &HashMap::new(), &path)?;
    }
    if !path.is_file() {
        let url = match (image, page) {
            (Some(u), _) => u.to_string(),
            (None, Some(p)) => super::image_url(host, source, p)?,
            _ => unreachable!(),
        };
        std::fs::create_dir_all(cache_dir)?;
        super::image(host, source, &url, page, &path)?;
    }
    Ok(path)
}

/// Cover thumbnails: about the size a grid tile shows on a phone screen (3 per row at ~2.6x).
const THUMB_WIDTH: u32 = 360;

/// A cached image's thumbnail (`<file>.thumb`), made on first use. None when the image can't be
/// decoded (AVIF, JPEG XL), so the original is served instead. Small images are their own thumbnail.
fn thumbnail(original: &Path) -> Option<Vec<u8>> {
    let mut thumb_path = original.as_os_str().to_os_string();
    thumb_path.push(".thumb");
    let thumb_path = PathBuf::from(thumb_path);
    if let Ok(b) = std::fs::read(&thumb_path) {
        return Some(b);
    }
    let img = image::ImageReader::open(original).ok()?.with_guessed_format().ok()?.decode().ok()?;
    if img.width() <= THUMB_WIDTH {
        return None;
    }
    let h = ((img.height() as u64 * THUMB_WIDTH as u64) / img.width() as u64).max(1) as u32;
    let small = img.resize_exact(THUMB_WIDTH, h, image::imageops::FilterType::Triangle).into_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85).encode_image(&small).ok()?;
    let tmp = thumb_path.with_extension("thumb-part");
    if std::fs::write(&tmp, &out).is_ok() {
        let _ = std::fs::rename(&tmp, &thumb_path);
    }
    Some(out)
}

/// Downloads an image for a JS manga plugin (page URLs are already image URLs), sending the
/// site as Referer, which image hosts commonly require, plus the plugin's own `imageHeaders`.
/// `page_headers` (a page's own headers from `pageList`) win over both. Used by the image route
/// and by chapter downloads.
pub fn plugin_image(plugin: &Path, url: &str, page_headers: &HashMap<String, String>, out: &Path) -> Result<()> {
    let mut headers = plugin_headers(plugin);
    headers.extend(page_headers.clone());
    let _slot = Slot::take();
    // One retry: a grid asks for a whole page of covers at once, and on a slow phone or network
    // a single timeout or reset shouldn't leave a placeholder for good.
    crate::plugins::http::HTTP.download_with(url, &headers, out).or_else(|e| {
        std::thread::sleep(std::time::Duration::from_millis(800));
        crate::plugins::http::HTTP.download_with(url, &headers, out).map_err(|e2| e2.context(format!("first try: {e:#}")))
    })
}

/// Referer + `imageHeaders` of a plugin, cached per file and modification time: reading them
/// means running the plugin script, which a grid of covers would otherwise do for every image.
fn plugin_headers(plugin: &Path) -> HashMap<String, String> {
    use std::sync::{LazyLock, Mutex};
    type Cache = HashMap<PathBuf, (Option<std::time::SystemTime>, HashMap<String, String>)>;
    static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);
    let modified = std::fs::metadata(plugin).and_then(|m| m.modified()).ok();
    if let Some((m, h)) = CACHE.lock().unwrap().get(plugin)
        && *m == modified
    {
        return h.clone();
    }
    let mut headers = HashMap::new();
    if let Ok(info) = crate::plugins::load_info(plugin) {
        headers.insert("Referer".to_string(), format!("{}/", info.base_url.trim_end_matches('/')));
        headers.extend(info.image_headers);
        CACHE.lock().unwrap().insert(plugin.to_path_buf(), (modified, headers.clone()));
    }
    headers
}

/// At most a few image downloads at once (a cover grid asks for ~24 together); the rest wait.
struct Slot;
const MAX_IMAGE_DOWNLOADS: usize = 6;
static SLOTS: (std::sync::Mutex<usize>, std::sync::Condvar) = (std::sync::Mutex::new(0), std::sync::Condvar::new());
impl Slot {
    fn take() -> Slot {
        let mut used = SLOTS.0.lock().unwrap();
        while *used >= MAX_IMAGE_DOWNLOADS {
            used = SLOTS.1.wait(used).unwrap();
        }
        *used += 1;
        Slot
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        *SLOTS.0.lock().unwrap() -= 1;
        SLOTS.1.notify_one();
    }
}

/// File extension for saved pages, from the file's magic bytes.
pub fn extension(b: &[u8]) -> &'static str {
    match sniff(b) {
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "image/jxl" => "jxl",
        _ => "bin",
    }
}

/// Content type from the file's magic bytes (the cache doesn't keep headers).
pub fn sniff(b: &[u8]) -> &'static str {
    match b {
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f', ..] => "image/avif",
        [0xFF, 0x0A, ..] | [0, 0, 0, 0x0C, b'J', b'X', b'L', b' ', ..] => "image/jxl",
        _ => "application/octet-stream",
    }
}

/// Bytes used by the image cache.
pub fn cache_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .map(|it| it.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::sniff;

    #[test]
    fn thumbnails_shrink_big_covers_and_skip_small_ones() {
        let dir = std::env::temp_dir().join(format!("kizuna-thumb-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let big = dir.join("big");
        image::RgbImage::from_pixel(1000, 1500, image::Rgb([200, 30, 60])).save_with_format(&big, image::ImageFormat::Png).unwrap();
        let out = super::thumbnail(&big).expect("a thumbnail");
        assert_eq!(sniff(&out), "image/jpeg");
        let t = image::load_from_memory(&out).unwrap();
        assert_eq!((t.width(), t.height()), (super::THUMB_WIDTH, 540));
        assert!(dir.join("big.thumb").is_file(), "cached");
        assert_eq!(super::thumbnail(&big).unwrap(), out, "served from the cache");
        let small = dir.join("small");
        image::RgbImage::new(200, 300).save_with_format(&small, image::ImageFormat::Png).unwrap();
        assert!(super::thumbnail(&small).is_none());
        assert!(super::thumbnail(&dir.join("missing")).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn sniffs_common_formats() {
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(sniff(b"\x89PNG\r\n"), "image/png");
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8"), "image/webp");
    }
}
