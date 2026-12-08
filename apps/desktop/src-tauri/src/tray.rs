//! Menu-bar icon and its popover window ("tray", index.html#/tray).
//!
//! Left click toggles the popover under the icon; right click shows the menu
//! (Open Mellow ⌘O, Get updates, Quit). The popover hides when it loses focus.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Rect, Runtime, WebviewWindow};

use crate::menu::ids;
use crate::paths;

pub const TRAY_ID: &str = "mellow";
pub const POPOVER: &str = "tray";

/// When the popover last hid because it lost focus. Clicking the tray icon while
/// the popover is open first blurs it (hide) and then delivers the click (show);
/// this lets the click see that it should stay hidden.
#[derive(Default)]
pub struct PopoverState {
    last_blur_hide: Mutex<Option<Instant>>,
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    app.manage(PopoverState::default());
    let product = paths::product_name(app);

    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, ids::OPEN, format!("Open {product}"), true, Some("CmdOrCtrl+O"))?,
            &MenuItem::with_id(app, ids::TRAY_GET_UPDATES, "Get updates", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, ids::QUIT, format!("Quit {product}"), true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    TrayIconBuilder::with_id(TRAY_ID)
        // template: drawn from alpha only, so macOS tints it for light/dark menu bars
        .icon_templated(Image::from_bytes(include_bytes!("../icons/tray@2x.png"))?)
        .tooltip(&product)
        .menu(&menu)
        .show_menu_on_left_click(false)
        // menu clicks are handled by the app-wide handler in menu.rs
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                toggle_popover(tray.app_handle(), rect);
            }
        })
        .build(app)?;

    if let Some(win) = app.get_webview_window(POPOVER) {
        let w = win.clone();
        win.on_window_event(move |event| {
            if let tauri::WindowEvent::Focused(false) = event {
                if w.is_visible().unwrap_or(false) {
                    let _ = w.hide();
                    if let Some(state) = w.app_handle().try_state::<PopoverState>() {
                        *state.last_blur_hide.lock().unwrap() = Some(Instant::now());
                    }
                }
            }
        });
    }
    Ok(())
}

fn toggle_popover<R: Runtime>(app: &AppHandle<R>, icon: Rect) {
    let Some(win) = app.get_webview_window(POPOVER) else {
        return;
    };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        return;
    }
    if let Some(state) = app.try_state::<PopoverState>() {
        let recently = state
            .last_blur_hide
            .lock()
            .unwrap()
            .is_some_and(|t| t.elapsed() < Duration::from_millis(250));
        if recently {
            return;
        }
    }
    position_under(&win, icon);
    let _ = win.show();
    let _ = win.set_focus();
}

/// Centre the popover horizontally under the tray icon, a few points below it,
/// kept inside the monitor.
fn position_under<R: Runtime>(win: &WebviewWindow<R>, icon: Rect) {
    let scale = win.scale_factor().unwrap_or(2.0);
    let pos = icon.position.to_physical::<f64>(scale);
    let size = icon.size.to_physical::<f64>(scale);
    let width = win
        .outer_size()
        .map(|s| s.width as f64)
        .unwrap_or(400.0 * scale);

    let mut x = pos.x + size.width / 2.0 - width / 2.0;
    let y = pos.y + size.height + 4.0 * scale;
    if let Ok(Some(m)) = win.monitor_from_point(pos.x, pos.y) {
        let left = m.position().x as f64;
        let right = left + m.size().width as f64;
        let margin = 8.0 * scale;
        x = x.max(left + margin).min(right - width - margin);
    }
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

pub fn hide_popover<R: Runtime>(app: &AppHandle<R>) {
    if let Some(win) = app.get_webview_window(POPOVER) {
        let _ = win.hide();
    }
}

// ---- commands -------------------------------------------------------------

/// `invoke("set_tray_badge", { count })`: shows the count next to the menu-bar icon; 0 hides it.
#[tauri::command]
pub fn set_tray_badge<R: Runtime>(app: AppHandle<R>, count: u32) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY_ID).ok_or("tray icon not created")?;
    let title = (count > 0).then(|| count.to_string());
    tray.set_title(title).map_err(|e| e.to_string())
}

/// `invoke("hide_tray")`: hides the popover (e.g. after "Open Mellow" or quick-add).
#[tauri::command]
pub fn hide_tray<R: Runtime>(app: AppHandle<R>) {
    hide_popover(&app);
}
