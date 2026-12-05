#[cfg(target_os = "android")]
mod android_bg;
pub mod backup;
pub mod browser;
pub mod commands;
pub mod db;
pub mod downloads;
pub mod manga;
pub mod plugins;
mod smoke;

use std::sync::Arc;

use tauri::Manager;

use commands::AppState;

/// A startup step in the system log. On iOS it goes through NSLog: Appetize's "Debug Logs" only
/// show NSLog/Logger output (syslog lines never appeared there), and `log show` sees it too.
pub fn breadcrumb(msg: &str) {
    #[cfg(target_os = "ios")]
    {
        use std::ffi::{c_char, c_void};
        #[link(name = "CoreFoundation", kind = "framework")]
        unsafe extern "C" {
            fn CFStringCreateWithCString(alloc: *const c_void, s: *const c_char, encoding: u32) -> *const c_void;
            fn CFRelease(cf: *const c_void);
        }
        #[link(name = "Foundation", kind = "framework")]
        unsafe extern "C" {
            fn NSLog(format: *const c_void, ...);
        }
        const UTF8: u32 = 0x0800_0100; // kCFStringEncodingUTF8
        // Debug builds also draw the step on screen (kizuna-browser's StartupOverlay), for
        // places like Appetize where no log is visible.
        #[cfg(debug_assertions)]
        if let Ok(text) = std::ffi::CString::new(msg) {
            unsafe extern "C" {
                fn kizuna_startup_overlay(message: *const c_char);
            }
            unsafe { kizuna_startup_overlay(text.as_ptr()) };
        }
        if let Ok(text) = std::ffi::CString::new(format!("Kizuna: {msg}")) {
            unsafe {
                // CFString is toll-free bridged to NSString. "%@" so the message is never read
                // as a format string.
                let fmt = CFStringCreateWithCString(std::ptr::null(), c"%@".as_ptr(), UTF8);
                let s = CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8);
                if !fmt.is_null() && !s.is_null() {
                    NSLog(fmt, s);
                }
                if !s.is_null() {
                    CFRelease(s);
                }
                if !fmt.is_null() {
                    CFRelease(fmt);
                }
            }
        }
    }
    #[cfg(not(target_os = "ios"))]
    eprintln!("Kizuna: {msg}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    breadcrumb("run() start");
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Remember size/position/maximized, but not the reader's fullscreen mode.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::FULLSCREEN,
                )
                .build(),
        );
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_haptics::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_kizuna_browser::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_kizuna_mihon::init());
    builder
        .setup(|app| {
            breadcrumb("setup: start");
            browser::init(app.handle().clone());
            breadcrumb("setup: browser ready");
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db = db::Db::open(&data_dir.join("kizuna.db"))?;
            breadcrumb(&format!("setup: database open in {}", data_dir.display()));
            let plugins = plugins::PluginStore::new(data_dir.join("sources"))?;
            // The download folder the user picked (More -> Library), else the default.
            let default_downloads = data_dir.join("downloads");
            let chosen = db
                .settings()?
                .get(commands::DOWNLOAD_DIR_SETTING)
                .and_then(|v| v.as_str())
                .filter(|p| !p.is_empty())
                .map(std::path::PathBuf::from);
            let downloads = chosen
                .and_then(|p| downloads::Downloads::new(p).ok())
                .map(Ok)
                .unwrap_or_else(|| downloads::Downloads::new(default_downloads.clone()))?;
            // Downloads from before readable names: <novel id>/<chapter id> -> <title>/<chapter>.
            downloads.migrate_numeric(&db);
            let engine_dir = data_dir.join("manga-engine");
            let manga = manga::ExtHost::new(manga::EnginePaths::resolve(&engine_dir, data_dir.join("manga")));
            // Android: extensions run inside the app (plugins/kizuna-mihon), not in a JVM process.
            #[cfg(target_os = "android")]
            {
                let handle = app.handle().clone();
                manga::host::set_android_backend(Box::new(move |method, params| {
                    handle.state::<tauri_plugin_kizuna_mihon::Mihon<tauri::Wry>>().call(method, params)
                }));
            }
            let state = Arc::new(AppState {
                db,
                plugins,
                downloads,
                manga,
                manga_tmp: data_dir.join("manga-tmp"),
                default_downloads,
                // Phones: the Caches folder, which isn't backed up to iCloud and which the system
                // may clear when storage runs low (covers are fetched again as needed).
                #[cfg(mobile)]
                image_cache: app.path().app_cache_dir().map(|d| d.join("image-cache")).unwrap_or_else(|_| data_dir.join("image-cache")),
                #[cfg(desktop)]
                image_cache: data_dir.join("image-cache"),
            });
            app.manage(state.clone());
            breadcrumb("setup: state ready");
            // iOS: downloaded chapters stay out of iCloud backups (they can be fetched again).
            // Off the main thread: setup runs on it, and the plugin call waits for Swift.
            #[cfg(target_os = "ios")]
            {
                let handle = app.handle().clone();
                let dir = state.downloads.dir();
                std::thread::spawn(move || {
                    if let Some(b) = handle.try_state::<tauri_plugin_kizuna_browser::Browser<tauri::Wry>>()
                        && let Err(e) = b.exclude_from_backup(&dir.to_string_lossy())
                    {
                        eprintln!("excluding downloads from backup: {e}");
                    }
                });
            }
            // CI only: the Simulator smoke test launches the app with KIZUNA_SMOKE set.
            if smoke::enabled() {
                smoke::start(state, data_dir.join("smoke.json"));
            }
            downloads::Downloads::start(app.handle().clone());
            // The UI shows the (initially hidden) window once its splash is painted. Safety
            // net in case the frontend fails to load: show it anyway after a few seconds.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                match handle.get_webview_window("main") {
                    Some(w) => breadcrumb(&format!("fallback: showing the window ({:?})", w.show().err())),
                    None => breadcrumb("fallback: no main window"),
                }
            });
            breadcrumb("setup: done");
            Ok(())
        })
        // Manga covers/pages, fetched by the extension host with each source's headers.
        .register_asynchronous_uri_scheme_protocol("kimg", |ctx, request, responder| {
            let state = ctx.app_handle().state::<Arc<AppState>>().inner().clone();
            let uri = request.uri().to_string();
            std::thread::spawn(move || {
                responder.respond(manga::images::handle(&state.manga, &state.plugins, &state.image_cache, &state.downloads, &state.db, &uri));
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::sources_installed,
            commands::sources_index,
            commands::source_install,
            commands::source_uninstall,
            commands::source_browse,
            commands::novel_get,
            commands::novel_refresh,
            commands::novel_set_favorite,
            commands::novel_set_categories,
            commands::chapter_get,
            commands::chapter_content,
            commands::chapter_save_progress,
            commands::chapters_set_read,
            commands::chapters_set_bookmark,
            commands::library_list,
            commands::library_update,
            commands::categories_list,
            commands::category_create,
            commands::category_rename,
            commands::category_delete,
            commands::categories_reorder,
            commands::history_list,
            commands::history_remove,
            commands::history_clear,
            commands::library_stats,
            commands::usage_add,
            commands::usage_get,
            commands::updates_list,
            commands::downloads_enqueue,
            commands::downloads_cancel,
            commands::downloads_clear,
            commands::downloads_set_paused,
            commands::downloads_state,
            commands::downloads_delete,
            commands::downloads_delete_novel,
            commands::downloads_size,
            commands::settings_get,
            commands::settings_set,
            commands::now_ms,
            commands::status_bar_set_hidden,
            commands::appearance_set,
            commands::share_link,
            commands::log_breadcrumb,
            commands::backup_import,
            commands::downloads_location,
            commands::downloads_set_location,
            commands::downloads_open_folder,
            commands::manga_engine_status,
            commands::manga_engine_install,
            commands::manga_engine_remove,
            commands::manga_repo_list,
            commands::manga_extensions,
            commands::manga_extension_install,
            commands::manga_extension_uninstall,
            commands::manga_browse,
            commands::manga_pages,
            commands::manga_sources_cached,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            // Closing the main window quits, even while the (hidden) browser window exists.
            tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main" => {
                app.exit(0);
            }
            // Stop the extension host with the app.
            tauri::RunEvent::Exit => app.state::<Arc<AppState>>().manga.stop(),
            _ => {}
        });
}
