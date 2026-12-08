//! Bridge to the engine child process (`mellow-mcp engine`), JSON lines on stdio.
//! Contract: packages/core/src/engine-api.ts.
//!
//!   → {"id":1,"method":"listTasks","params":[...]}
//!   ← {"id":1,"result":...} | {"id":1,"error":{"message":"…","code":"…"}}
//!   ← {"event":"ready","data":{...}} | {"event":"db-changed"} | {"event":"sync","data":{...}}
//!
//! Engine events are re-emitted to every webview: "ready" → "engine-ready", every
//! other event under its own name ("db-changed", "sync", …) with `data` as payload.
//! A supervisor task restarts the engine with backoff if it exits; requests made
//! while it is down are queued and sent to the next process. Closing stdin makes
//! the engine exit cleanly; that is how it is stopped on app exit.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::Write as _;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

use crate::paths;

const CALL_TIMEOUT: Duration = Duration::from_secs(60);
const BACKOFF_MIN: Duration = Duration::from_millis(500);
const BACKOFF_MAX: Duration = Duration::from_secs(30);
/// A run longer than this counts as healthy and resets the backoff.
const HEALTHY_RUN: Duration = Duration::from_secs(30);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);
const LOG_ROTATE_BYTES: u64 = 5 * 1024 * 1024;

/// Error returned to the UI: `{ message, code }`. Codes from the engine are
/// `invalid | not_found | conflict | forbidden | internal`; the bridge adds
/// `timeout` and `unavailable`.
#[derive(Debug, Clone, Serialize)]
pub struct EngineError {
    pub message: String,
    pub code: String,
}

impl EngineError {
    fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: code.into(),
        }
    }
}

type Reply = oneshot::Sender<Result<Value, EngineError>>;
type Pending = Arc<Mutex<HashMap<u64, Reply>>>;

enum Outgoing {
    Request { id: u64, line: String },
    Shutdown(oneshot::Sender<()>),
}

pub struct Engine {
    tx: mpsc::UnboundedSender<Outgoing>,
    pending: Pending,
    next_id: AtomicU64,
    /// Payload of the last "ready" event, for webviews that load after it was emitted.
    ready: Arc<Mutex<Option<Value>>>,
}

impl Engine {
    /// Starts the supervisor (which spawns the engine) and returns the handle to manage.
    pub fn start<R: Runtime>(app: &AppHandle<R>) -> Self {
        let (tx, rx) = mpsc::unbounded_channel();
        let pending: Pending = Arc::default();
        let ready: Arc<Mutex<Option<Value>>> = Arc::default();
        let product = paths::product_name(app);
        let log = Arc::new(EngineLog::open(paths::log_dir(&product).join("engine.log")));
        let sup = Supervisor {
            app: app.clone(),
            rx,
            pending: pending.clone(),
            ready: ready.clone(),
            log,
            queued: VecDeque::new(),
        };
        tauri::async_runtime::spawn(sup.run());
        Self {
            tx,
            pending,
            next_id: AtomicU64::new(1),
            ready,
        }
    }

    pub async fn call(&self, method: String, params: Vec<Value>) -> Result<Value, EngineError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let line = serde_json::to_string(&json!({ "id": id, "method": method, "params": params }))
            .map_err(|e| EngineError::new("invalid", e.to_string()))?;
        let (reply, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, reply);
        if self.tx.send(Outgoing::Request { id, line }).is_err() {
            self.pending.lock().unwrap().remove(&id);
            return Err(EngineError::new("unavailable", "engine is shut down"));
        }
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(EngineError::new("unavailable", "engine dropped the request")),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(EngineError::new(
                    "timeout",
                    format!("engine did not answer {method} within {}s", CALL_TIMEOUT.as_secs()),
                ))
            }
        }
    }

    pub fn ready_info(&self) -> Option<Value> {
        self.ready.lock().unwrap().clone()
    }

    /// Closes the engine's stdin and waits (bounded) for it to exit. Safe to call twice.
    pub fn shutdown_blocking(&self) {
        let (ack, done) = oneshot::channel();
        if self.tx.send(Outgoing::Shutdown(ack)).is_ok() {
            tauri::async_runtime::block_on(async {
                let _ = tokio::time::timeout(SHUTDOWN_GRACE + Duration::from_secs(1), done).await;
            });
        }
    }
}

/// Why a run of the engine ended.
enum RunEnd {
    /// Process exited or its stdout closed: restart.
    Exited,
    /// App asked us to stop.
    Shutdown(Option<oneshot::Sender<()>>),
}

struct Supervisor<R: Runtime> {
    app: AppHandle<R>,
    rx: mpsc::UnboundedReceiver<Outgoing>,
    pending: Pending,
    ready: Arc<Mutex<Option<Value>>>,
    log: Arc<EngineLog>,
    /// Requests received while no engine was running.
    queued: VecDeque<(u64, String)>,
}

impl<R: Runtime> Supervisor<R> {
    async fn run(mut self) {
        let path_env = paths::user_path().await;
        let product = paths::product_name(&self.app);
        let mut backoff = BACKOFF_MIN;
        loop {
            let started = Instant::now();
            let end = match self.spawn(&path_env, &product) {
                Ok(child) => self.run_child(child).await,
                Err(e) => {
                    self.log.line("bridge", &format!("failed to start engine: {e}"));
                    RunEnd::Exited
                }
            };
            *self.ready.lock().unwrap() = None;
            match end {
                RunEnd::Shutdown(ack) => {
                    self.fail_all("engine is shut down");
                    if let Some(ack) = ack {
                        let _ = ack.send(());
                    }
                    return;
                }
                RunEnd::Exited => {}
            }

            if started.elapsed() > HEALTHY_RUN {
                backoff = BACKOFF_MIN;
            }
            self.log
                .line("bridge", &format!("restarting engine in {} ms", backoff.as_millis()));
            let _ = self.app.emit(
                "engine-exited",
                json!({ "restart_in_ms": backoff.as_millis() as u64 }),
            );

            // Wait out the backoff, but keep accepting requests (queued) and shutdown.
            let sleep = tokio::time::sleep(backoff);
            tokio::pin!(sleep);
            loop {
                tokio::select! {
                    _ = &mut sleep => break,
                    msg = self.rx.recv() => match msg {
                        Some(Outgoing::Request { id, line }) => self.queued.push_back((id, line)),
                        Some(Outgoing::Shutdown(ack)) => {
                            self.fail_all("engine is shut down");
                            let _ = ack.send(());
                            return;
                        }
                        None => return,
                    },
                }
            }
            backoff = (backoff * 2).min(BACKOFF_MAX);
        }
    }

    fn spawn(&self, path_env: &str, product: &str) -> Result<Child, String> {
        let launch = paths::engine_launch()?;
        let mut cmd = Command::new(&launch.program);
        cmd.args(&launch.args)
            .env("PATH", path_env)
            .env("MELLOW_MCP_PATH", &launch.mellow_mcp_path)
            .env("LANE_APP", product)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        // MELLOW_DB (if set) is inherited from our environment.
        if let Some(cwd) = &launch.cwd {
            cmd.current_dir(cwd);
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("{}: {e}", launch.program.display()))?;
        self.log.line(
            "bridge",
            &format!(
                "started engine pid={} cmd={} {}",
                child.id().unwrap_or(0),
                launch.program.display(),
                launch.args.join(" ")
            ),
        );
        Ok(child)
    }

    async fn run_child(&mut self, mut child: Child) -> RunEnd {
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");

        // stderr → log file
        let log = self.log.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                log.line("engine", &l);
            }
        });

        // Writer task, so a slow stdin never stalls reading stdout.
        let (wtx, mut wrx) = mpsc::unbounded_channel::<String>();
        let log = self.log.clone();
        let writer = tauri::async_runtime::spawn(async move {
            let mut stdin = stdin;
            while let Some(mut line) = wrx.recv().await {
                line.push('\n');
                if let Err(e) = stdin.write_all(line.as_bytes()).await {
                    log.line("bridge", &format!("write to engine failed: {e}"));
                    break;
                }
                let _ = stdin.flush().await;
            }
            // dropping stdin here closes the pipe → engine exits cleanly
        });

        // Ids written to this process and not yet answered.
        let mut in_flight: HashSet<u64> = HashSet::new();
        while let Some((id, line)) = self.queued.pop_front() {
            in_flight.insert(id);
            let _ = wtx.send(line);
        }

        let mut lines = BufReader::new(stdout).lines();
        let end = loop {
            tokio::select! {
                line = lines.next_line() => match line {
                    Ok(Some(l)) => self.handle_line(&l, &mut in_flight),
                    Ok(None) => break RunEnd::Exited,
                    Err(e) => {
                        self.log.line("bridge", &format!("read from engine failed: {e}"));
                        break RunEnd::Exited;
                    }
                },
                msg = self.rx.recv() => match msg {
                    Some(Outgoing::Request { id, line }) => {
                        in_flight.insert(id);
                        let _ = wtx.send(line);
                    }
                    Some(Outgoing::Shutdown(ack)) => break RunEnd::Shutdown(Some(ack)),
                    None => break RunEnd::Shutdown(None),
                },
            }
        };

        // Close stdin (drop writer channel → writer task ends → pipe closes).
        drop(wtx);
        let _ = writer.await;

        let status = match end {
            RunEnd::Shutdown(_) => match tokio::time::timeout(SHUTDOWN_GRACE, child.wait()).await {
                Ok(s) => s.ok(),
                Err(_) => {
                    self.log.line("bridge", "engine did not exit after stdin closed; killing");
                    let _ = child.kill().await;
                    None
                }
            },
            RunEnd::Exited => {
                let s = match tokio::time::timeout(Duration::from_secs(2), child.wait()).await {
                    Ok(s) => s.ok(),
                    Err(_) => {
                        let _ = child.kill().await;
                        None
                    }
                };
                // Answers for these will never come.
                let mut pending = self.pending.lock().unwrap();
                for id in in_flight.drain() {
                    if let Some(reply) = pending.remove(&id) {
                        let _ = reply.send(Err(EngineError::new(
                            "unavailable",
                            "engine exited before answering; it is restarting",
                        )));
                    }
                }
                s
            }
        };
        self.log.line(
            "bridge",
            &format!(
                "engine exited: {}",
                status.map(|s| s.to_string()).unwrap_or_else(|| "killed".into())
            ),
        );
        end
    }

    fn handle_line(&self, line: &str, in_flight: &mut HashSet<u64>) {
        let line = line.trim();
        if line.is_empty() {
            return;
        }
        let msg: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                // Stray stdout output (e.g. a console.log): keep it, don't crash.
                self.log.line("stdout", line);
                return;
            }
        };

        if let Some(event) = msg.get("event").and_then(Value::as_str) {
            let data = msg.get("data").cloned().unwrap_or(Value::Null);
            let name = if event == "ready" {
                self.log.line("bridge", &format!("engine ready {data}"));
                *self.ready.lock().unwrap() = Some(data.clone());
                "engine-ready"
            } else {
                event
            };
            if is_valid_event_name(name) {
                let _ = self.app.emit(name, data);
            }
            return;
        }

        let Some(id) = msg.get("id").and_then(Value::as_u64) else {
            self.log.line("stdout", line);
            return;
        };
        in_flight.remove(&id);
        let Some(reply) = self.pending.lock().unwrap().remove(&id) else {
            return; // timed out already
        };
        let result = match msg.get("error") {
            Some(err) if !err.is_null() => Err(EngineError {
                message: err
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("engine error")
                    .to_string(),
                code: err
                    .get("code")
                    .and_then(Value::as_str)
                    .unwrap_or("internal")
                    .to_string(),
            }),
            _ => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
        };
        let _ = reply.send(result);
    }

    fn fail_all(&mut self, why: &str) {
        self.queued.clear();
        for (_, reply) in self.pending.lock().unwrap().drain() {
            let _ = reply.send(Err(EngineError::new("unavailable", why)));
        }
    }
}

/// Tauri event names may only contain alphanumerics, `-`, `/`, `:` and `_`.
fn is_valid_event_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '/' | ':' | '_'))
}

/// Append-only log at ~/Library/Logs/<Product>/engine.log (rotated to .1 past 5 MB at startup).
struct EngineLog {
    file: Mutex<Option<File>>,
}

impl EngineLog {
    fn open(path: PathBuf) -> Self {
        let file = (|| {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir).ok()?;
            }
            if std::fs::metadata(&path).map(|m| m.len() > LOG_ROTATE_BYTES).unwrap_or(false) {
                let _ = std::fs::rename(&path, path.with_extension("log.1"));
            }
            OpenOptions::new().create(true).append(true).open(&path).ok()
        })();
        Self {
            file: Mutex::new(file),
        }
    }

    fn line(&self, source: &str, msg: &str) {
        let text = format!("{} [{source}] {msg}\n", utc_now());
        if cfg!(debug_assertions) {
            eprint!("{text}");
        }
        if let Some(f) = self.file.lock().unwrap().as_mut() {
            let _ = f.write_all(text.as_bytes());
        }
    }
}

/// `YYYY-MM-DDTHH:MM:SSZ` without pulling in a date crate.
fn utc_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's civil_from_days
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

// ---- commands -------------------------------------------------------------

/// `invoke("engine_call", { method, params })` → result, or rejects with `{ message, code }`.
#[tauri::command]
pub async fn engine_call(
    engine: State<'_, Engine>,
    method: String,
    params: Option<Vec<Value>>,
) -> Result<Value, EngineError> {
    engine.call(method, params.unwrap_or_default()).await
}

/// `invoke("engine_status")` → `{ ready: bool, info: <last "ready" payload> | null }`.
#[tauri::command]
pub fn engine_status(engine: State<'_, Engine>) -> Value {
    let info = engine.ready_info();
    json!({ "ready": info.is_some(), "info": info })
}

pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    if let Some(engine) = app.try_state::<Engine>() {
        engine.shutdown_blocking();
    }
}

/// Debug builds with `LANE_ENGINE_SELFTEST=1`: call `counts` at startup and print the
/// round trip (handy to check the bridge without the UI).
#[cfg(debug_assertions)]
pub fn self_test<R: Runtime>(app: &AppHandle<R>) {
    if std::env::var_os("LANE_ENGINE_SELFTEST").is_none() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let engine = app.state::<Engine>();
        let t = Instant::now();
        let r = engine.call("counts".into(), vec![]).await;
        eprintln!("[selftest] counts → {r:?} in {} ms", t.elapsed().as_millis());
        let r = engine.call("noSuchMethod".into(), vec![]).await;
        eprintln!("[selftest] noSuchMethod → {r:?}");
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn utc_format_shape() {
        let s = super::utc_now();
        assert_eq!(s.len(), 20);
        assert!(s.ends_with('Z'));
    }
}
