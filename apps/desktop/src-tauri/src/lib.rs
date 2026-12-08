//! Mellow desktop shell: windows, menu bar, global shortcut, and the bridge to the
//! data engine (`mellow-mcp engine`). All data access goes through `engine_call`.
//!
//! Commands (invoke names) — see each fn for details:
//!   engine_call(method, params)  engine_status()  app_paths()  open_path(path)
//!   set_tray_badge(count)  show_main()  hide_tray()
//! Events emitted to webviews:
//!   "engine-ready" {db}   "db-changed" null   "sync" SyncState   "engine-exited" {restart_in_ms}
//!   "menu" {action: "new-task" | "get-updates"}  (main window only)
//!
//! TODO(updater): add tauri-plugin-updater (+ `plugins.updater` config, pubkey,
//! `bundle.createUpdaterArtifacts`) once release signing keys exist.

mod engine;
mod menu;
mod paths;
mod tray;

use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt as _, Modifiers, Shortcut, ShortcutState};

/// ⌥⌘L brings Mellow forward from anywhere. (Constant for now; configurable later via Settings.)
fn show_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::KeyL)
}

/// Show, unminimise and focus the main window (and close the popover).
pub fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    tray::hide_popover(app);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

// ---- commands -------------------------------------------------------------

/// `invoke("app_paths")` → `{ db_path, log_dir, mellow_mcp_path }`.
#[tauri::command]
fn app_paths<R: Runtime>(app: AppHandle<R>) -> paths::AppPaths {
    let product = paths::product_name(&app);
    paths::AppPaths {
        db_path: paths::db_path(&product).display().to_string(),
        log_dir: paths::log_dir(&product).display().to_string(),
        mellow_mcp_path: paths::mellow_mcp_path(),
    }
}

/// `invoke("open_path", { path })`: opens a folder in Finder, or reveals a file in its folder.
#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.exists() {
        // Log dir may not exist yet; create directories on demand, not files.
        if path.ends_with('/') || p.extension().is_none() {
            std::fs::create_dir_all(p).map_err(|e| format!("{path}: {e}"))?;
        } else {
            return Err(format!("{path} does not exist"));
        }
    }
    let mut cmd = std::process::Command::new("/usr/bin/open");
    if p.is_dir() {
        cmd.arg(p);
    } else {
        cmd.arg("-R").arg(p);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// `invoke("show_main")`: e.g. "Open Mellow" in the popover.
#[tauri::command]
fn show_main<R: Runtime>(app: AppHandle<R>) {
    focus_main(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed && *shortcut == show_shortcut() {
                        focus_main(app);
                    }
                })
                .build(),
        )
        .menu(menu::build)
        .on_menu_event(menu::handle)
        .on_window_event(|window, event| {
            // Closing the main window hides it; Mellow keeps running in the menu bar.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            engine::engine_call,
            engine::engine_status,
            app_paths,
            open_path,
            tray::set_tray_badge,
            tray::hide_tray,
            show_main,
        ])
        .setup(|app| {
            let handle = app.handle();
            app.manage(engine::Engine::start(handle));
            #[cfg(debug_assertions)]
            engine::self_test(handle);
            tray::setup(handle)?;
            if let Err(e) = app.global_shortcut().register(show_shortcut()) {
                // Another app may own ⌥⌘L; not fatal.
                eprintln!("global shortcut ⌥⌘L unavailable: {e}");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Mellow");

    app.run(|app, event| match event {
        // Dock icon clicked with the main window hidden.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => focus_main(app),
        RunEvent::Exit => engine::shutdown(app),
        _ => {}
    });
}
