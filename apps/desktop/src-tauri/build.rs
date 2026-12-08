fn main() {
    // Declaring the app's own commands makes them permission-gated like plugin
    // commands: each needs an `allow-<command>` entry in capabilities/*.json.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "engine_call",
            "engine_status",
            "set_tray_badge",
            "open_path",
            "app_paths",
            "show_main",
            "hide_tray",
        ]),
    ))
    .expect("failed to run tauri-build");
}
