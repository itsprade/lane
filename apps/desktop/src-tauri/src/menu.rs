//! App menu (macOS menu bar at the top of the screen) and the handler for every
//! menu click, including the tray menu.
//!
//! File → New task (⌘N) and Get updates (⌘R) emit a "menu" event to the main
//! window with payload `{ "action": "new-task" | "get-updates" }`.

use serde::Serialize;
use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};

use crate::{paths, focus_main};

pub mod ids {
    pub const NEW_TASK: &str = "new-task";
    pub const GET_UPDATES: &str = "get-updates";
    pub const TRAY_GET_UPDATES: &str = "tray-get-updates";
    pub const OPEN: &str = "open-main";
    pub const QUIT: &str = "quit";
}

#[derive(Clone, Serialize)]
pub struct MenuAction {
    pub action: &'static str,
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let product = paths::product_name(app);
    let about = AboutMetadata {
        name: Some(product.clone()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };

    let app_menu = Submenu::with_items(
        app,
        &product,
        true,
        &[
            &PredefinedMenuItem::about(app, Some(&format!("About {product}")), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            // Custom item (not the predefined Quit) so quitting always goes through
            // app.exit() and our RunEvent::Exit cleanup.
            &MenuItem::with_id(app, ids::QUIT, format!("Quit {product}"), true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, ids::NEW_TASK, "New Task", true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, ids::GET_UPDATES, "Get Updates", true, Some("CmdOrCtrl+R"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    // Predefined items so copy/paste/undo/select-all work inside inputs.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(app, None)?],
    )?;

    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, ids::OPEN, &product, true, Some("CmdOrCtrl+O"))?,
        ],
    )?;

    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

pub fn handle<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        ids::NEW_TASK => emit_action(app, "new-task"),
        ids::GET_UPDATES | ids::TRAY_GET_UPDATES => emit_action(app, "get-updates"),
        ids::OPEN => focus_main(app),
        ids::QUIT => app.exit(0),
        _ => {}
    }
}

/// Bring the main window forward and tell it what was chosen.
fn emit_action<R: Runtime>(app: &AppHandle<R>, action: &'static str) {
    focus_main(app);
    let _ = app.emit_to("main", "menu", MenuAction { action });
}
