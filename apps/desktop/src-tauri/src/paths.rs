//! Where things live on disk, and how to launch the engine.
//!
//! The product name comes from `productName` in tauri.conf.json (the single place
//! it is set); the lower-case slug is derived from it, matching
//! packages/core/src/name.ts.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Runtime};

pub fn product_name<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config()
        .product_name
        .clone()
        .unwrap_or_else(|| "Mellow".into())
}

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// `~/Library/Logs/<Product>/`
pub fn log_dir(product: &str) -> PathBuf {
    home().join("Library").join("Logs").join(product)
}

/// `$MELLOW_DB`, else `~/Library/Application Support/<Product>/<slug>.db` (same rule as the engine).
pub fn db_path(product: &str) -> PathBuf {
    // LANE_DB: the name before the app was renamed to Mellow.
    if let Some(p) = std::env::var_os("MELLOW_DB").or_else(|| std::env::var_os("LANE_DB")).filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    home()
        .join("Library")
        .join("Application Support")
        .join(product)
        .join(format!("{}.db", product.to_lowercase()))
}

/// The bundled sidecar: `Mellow.app/Contents/MacOS/mellow-mcp` in release; in debug
/// `tauri dev` copies `binaries/mellow-mcp-<triple>` next to the dev executable.
pub fn bundled_mellow_mcp() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let p = exe.parent()?.join("mellow-mcp");
    p.is_file().then_some(p)
}

/// How to start the engine process (`… engine`).
#[derive(Debug, Clone)]
pub struct EngineLaunch {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    /// Passed as `MELLOW_MCP_PATH`: what agents should launch for the MCP server.
    pub mellow_mcp_path: String,
}

#[cfg(debug_assertions)]
pub fn repo_root() -> PathBuf {
    // apps/desktop/src-tauri → repo root
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    root.canonicalize().unwrap_or(root)
}

/// Debug: `bun <repo>/packages/mcp/src/main.ts engine` (live TS, no rebuild needed).
/// Release: the bundled sidecar `mellow-mcp engine`.
pub fn engine_launch() -> Result<EngineLaunch, String> {
    #[cfg(debug_assertions)]
    {
        let root = repo_root();
        let main = root.join("packages/mcp/src/main.ts");
        if !main.is_file() {
            return Err(format!("engine entry not found: {}", main.display()));
        }
        let bun = find_bun().ok_or("bun not found (looked in /opt/homebrew/bin, ~/.bun/bin, /usr/local/bin and PATH)")?;
        let mellow_mcp_path = match bundled_mellow_mcp() {
            Some(p) => p.display().to_string(),
            None => format!("{} {}", bun.display(), main.display()),
        };
        Ok(EngineLaunch {
            program: bun,
            args: vec![main.display().to_string(), "engine".into()],
            cwd: Some(root),
            mellow_mcp_path,
        })
    }
    #[cfg(not(debug_assertions))]
    {
        let bin = bundled_mellow_mcp().ok_or("bundled mellow-mcp not found next to the app executable")?;
        Ok(EngineLaunch {
            mellow_mcp_path: bin.display().to_string(),
            program: bin,
            args: vec!["engine".into()],
            cwd: None,
        })
    }
}

/// Best guess at `MELLOW_MCP_PATH` without resolving bun (for `app_paths`).
pub fn mellow_mcp_path() -> String {
    match engine_launch() {
        Ok(l) => l.mellow_mcp_path,
        Err(_) => bundled_mellow_mcp()
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
    }
}

#[cfg(debug_assertions)]
fn find_bun() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("/opt/homebrew/bin/bun"),
        home().join(".bun/bin/bun"),
        PathBuf::from("/usr/local/bin/bun"),
    ];
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| which("bun"))
}

#[cfg(debug_assertions)]
fn which(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(name))
        .find(|p| p.is_file())
}

/// Apps launched from Finder get a minimal PATH (`/usr/bin:/bin:…`), but the engine
/// needs `gh`, `git`, `claude`, `codex`. Ask the user's login shell for its PATH,
/// falling back to the usual install locations.
pub async fn user_path() -> String {
    let fallback = || {
        let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).collect())
            .unwrap_or_default();
        for extra in [
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
            home().join(".bun/bin"),
            home().join(".local/bin"),
            home().join(".cargo/bin"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/bin"),
        ] {
            if !dirs.contains(&extra) {
                dirs.push(extra);
            }
        }
        std::env::join_paths(dirs)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default()
    };

    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = tokio::process::Command::new(shell);
    cmd.args(["-ilc", "printf '__LANE_PATH__%s__END__' \"$PATH\""])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let out = tokio::time::timeout(std::time::Duration::from_secs(3), cmd.output()).await;
    if let Ok(Ok(out)) = out {
        let s = String::from_utf8_lossy(&out.stdout);
        if let Some(rest) = s.split("__LANE_PATH__").nth(1) {
            if let Some(path) = rest.split("__END__").next() {
                if !path.is_empty() {
                    // keep the fallback dirs too, in case the shell config is minimal
                    return format!("{path}:{}", fallback());
                }
            }
        }
    }
    fallback()
}

#[derive(Debug, Serialize)]
pub struct AppPaths {
    pub db_path: String,
    pub log_dir: String,
    pub mellow_mcp_path: String,
}
