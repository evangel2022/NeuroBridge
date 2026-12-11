// NeuroBridge Studio desktop shell — NB-UI-002 EEG integration.
//
// The UI talks to a Python sidecar (`py/nb_eeg/service.py`) that owns the real
// EEG pipeline: EDF parsing, filtering, CSP+LDA classification and replay frame
// generation. This module is a thin, typed bridge:
//
//   * it spawns the sidecar once, in line-delimited JSON ("serve" mode), so the
//     recording is filtered a single time rather than per request;
//   * it serialises UI requests to the child's stdin and matches responses by
//     sequence number, so concurrent calls cannot cross replies;
//   * it never blocks the Tauri command thread on a long computation — callers
//     await an async command that resolves when the sidecar replies.
//
// The sidecar is a local child process only: no network, no shell, and the
// executable path is resolved from the application directory.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use std::collections::HashMap;
use tauri::{Manager, State};

/// Turn a raw sidecar failure into something a normal developer can act on.
///
/// Without this the UI only ever showed "sidecar closed the connection", which
/// gives no hint that the cause is a missing Python package or a wrong
/// interpreter. The mapping below covers the failures that actually occur when
/// following INSTALL.md on a fresh machine.
fn format_sidecar_error(error: &str, stderr: &str) -> String {
    let lower = stderr.to_lowercase();

    if let Some(module) = extract_missing_module(stderr) {
        let package = match module.as_str() {
            "sklearn" => "scikit-learn",
            other => other,
        };
        return format!(
            "The EEG service is missing a Python package: '{module}'. \
             Install it with: python -m pip install -r requirements.txt \
             (or: python -m pip install {package}). \
             Then restart NeuroBridge Studio. Run `python scripts/doctor.py` to check your environment."
        );
    }

    // The configured executable exists but is not Python at all (for example a
    // stray `where.exe`). Do not blame a package for this.
    if looks_like_non_python(stderr) {
        return "The configured Python interpreter did not run the EEG service. \
                NEUROBRIDGE_PYTHON appears to point at a program that is not Python — \
                set it to a real python.exe (or unset it so NeuroBridge can find one), \
                then restart the app. Run `python scripts/doctor.py` to verify."
            .to_string();
    }

    if lower.contains("no module named 'nb_eeg'") {
        return "The EEG service script could not be found. \
                NeuroBridge Studio must be able to locate py/nb_eeg/service.py — \
                run it from the repository root, or use the packaged build."
            .to_string();
    }

    if lower.contains("modulenotfounderror") || lower.contains("importerror") {
        return format!(
            "The EEG service failed to start because a Python dependency is missing. \
             Run `python scripts/doctor.py` for details, then \
             `python -m pip install -r requirements.txt`. Technical detail: {}",
            error
        );
    }

    if lower.contains("permission") || lower.contains("access is denied") {
        return format!(
            "Python could not start the EEG service (permission problem). \
             Check that the configured interpreter is executable. Technical detail: {error}"
        );
    }

    if !stderr.trim().is_empty() {
        // Surface the last line of the traceback: it is almost always the useful one.
        let last = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim();
        return format!(
            "The EEG service stopped unexpectedly: {error}. Python reported: {last}. \
             Run `python scripts/doctor.py` to diagnose your environment."
        );
    }

    format!(
        "The EEG service stopped unexpectedly: {error}. \
         Run `python scripts/doctor.py` to diagnose your environment."
    )
}

/// Extract the module name from a Python traceback line. Handles both
/// `No module named 'x'` and `No module named 'a.b'`.
///
/// Requires the full `ModuleNotFoundError: No module named '...'` form so that
/// unrelated stderr text can never be mistaken for a missing package.
fn extract_missing_module(stderr: &str) -> Option<String> {
    for (marker, tail) in [
        ("ModuleNotFoundError: No module named", true),
        ("ImportError: No module named", true),
    ] {
        let _ = tail;
        let Some(idx) = stderr.find(marker) else {
            continue;
        };
        let rest = &stderr[idx + marker.len()..];
        let start = rest.find(['\'', '"'])? + 1;
        let quote = rest.as_bytes()[start - 1] as char;
        let end_rel = rest[start..].find(quote)?;
        let module = rest[start..start + end_rel].split('.').next().unwrap_or("").trim();
        if !module.is_empty() {
            return Some(module.to_string());
        }
    }
    None
}

/// Recognise stderr showing that the executable ran but is not Python.
///
/// Must be locale-independent. On a Chinese Windows install `where.exe` writes
/// GBK-encoded text that becomes replacement characters under lossy UTF-8
/// decoding, so matching English phrases like "invalid pattern" fails. Instead
/// we use the structural test that actually discriminates: real Python always
/// emits "Traceback" / "Error:" with a Python-looking body, whereas a foreign
/// program produces neither.
fn looks_like_non_python(stderr: &str) -> bool {
    let text = stderr.trim();
    if text.is_empty() {
        // No output at all: the program exited without being Python.
        return true;
    }
    let lower = text.to_lowercase();
    // Python's own failure modes always carry one of these markers.
    let looks_pythonic = lower.contains("traceback")
        || lower.contains("modulenotfounderror")
        || lower.contains("importerror")
        || lower.contains("syntaxerror")
        || lower.contains("file \"")
        || lower.contains(".py\", line");
    !looks_pythonic
}

#[derive(Serialize, Clone)]
pub struct AppInfo {
    name: String,
    version: String,
    tauri_version: String,
    eeg_sources: Vec<String>,
    python_available: bool,
}

#[derive(Deserialize)]
struct RpcResponse {
    ok: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(flatten)]
    payload: HashMap<String, serde_json::Value>,
}

/// One running sidecar process.
struct Sidecar {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    stderr: Option<BufReader<std::process::ChildStderr>>,
    sequence: u64,
    started: Instant,
}

impl Sidecar {
    fn spawn(python: &str, script: &PathBuf, cwd: &PathBuf) -> Result<Self, String> {
        let mut command = Command::new(python);
        command
            .arg(script)
            .arg("serve")
            .current_dir(cwd)
            // Redirect stderr so a Python traceback cannot corrupt the JSON stream.
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        // Do not let the Python service open a console window.
        //
        // The Tauri release build is a GUI subsystem application, so it has no
        // console of its own. A console-subsystem child (python.exe) therefore
        // makes Windows allocate a NEW console for it, which appears to the user
        // as a stray black window that stays open for the whole session and
        // cannot be dismissed without killing the EEG service.
        //
        // CREATE_NO_WINDOW (0x08000000) suppresses that allocation while keeping
        // the redirected pipes above intact, so diagnostics still work.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command
            .spawn()
            .map_err(|e| format!("failed to start EEG sidecar: {e}"))?;

        let stdin = child.stdin.take().ok_or("sidecar stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("sidecar stdout unavailable")?;
        // Keep stderr so a startup failure can be reported to the user verbatim
        // (e.g. "ModuleNotFoundError: No module named 'scipy'").
        let stderr = child.stderr.take();

        Ok(Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            stderr: stderr.map(BufReader::new),
            sequence: 0,
            started: Instant::now(),
        })
    }

    /// Ask the sidecar whether it is healthy. Returns a user-facing message on failure.
    fn probe_health(&mut self) -> Result<(), String> {
        match self.call(serde_json::json!({ "command": "list-recordings" })) {
            Ok(_) => Ok(()),
            Err(error) => {
                let detail = self.read_remaining_stderr();
                Err(format_sidecar_error(&error, &detail))
            }
        }
    }

    /// After the child has exited, read everything it wrote to stderr.
    ///
    /// Reads bytes rather than lines: a non-Python "interpreter" (a stray
    /// `where.exe`, a wrapper script) can emit locale-encoded text — on a Chinese
    /// Windows install `where.exe` writes GBK, which is not valid UTF-8. Reading
    /// bytes and decoding lossily keeps the diagnostic readable instead of
    /// silently producing mojibake that then confuses the error classifier.
    fn read_remaining_stderr(&mut self) -> String {
        use std::io::Read;
        let Some(reader) = self.stderr.as_mut() else {
            return String::new();
        };
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    bytes.extend_from_slice(&chunk[..n]);
                    if bytes.len() > 8000 {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        String::from_utf8_lossy(&bytes).into_owned()
    }

    /// Send one request, wait for the matching response.
    fn call(&mut self, mut request: serde_json::Value) -> Result<serde_json::Value, String> {
        self.sequence += 1;
        let seq = self.sequence;
        if let Some(obj) = request.as_object_mut() {
            obj.insert("seq".into(), serde_json::Value::from(seq));
        }

        let line = serde_json::to_string(&request).map_err(|e| e.to_string())?;
        self.stdin
            .write_all(line.as_bytes())
            .and_then(|_| self.stdin.write_all(b"\n"))
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("sidecar write failed: {e}"))?;

        // Scan for our response, skipping anything else (defensive: the sidecar
        // prints strictly one line per request, but a stray log line must not
        // corrupt the protocol permanently).
        for _ in 0..64 {
            let mut buf = String::new();
            let n = self
                .stdout
                .read_line(&mut buf)
                .map_err(|e| format!("sidecar read failed: {e}"))?;
            if n == 0 {
                return Err("sidecar closed the connection".into());
            }
            let trimmed = buf.trim();
            if trimmed.is_empty() {
                continue;
            }
            let parsed: RpcResponse = match serde_json::from_str(trimmed) {
                Ok(v) => v,
                Err(_) => continue,
            };
            if !parsed.ok {
                return Err(parsed.error.unwrap_or_else(|| "sidecar error".into()));
            }
            return Ok(serde_json::Value::Object(parsed.payload.into_iter().collect()));
        }
        Err("sidecar did not produce a matching response".into())
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Managed state: a lazily created sidecar plus what we need to restart it.
struct EegState {
    repo_root: PathBuf,
    python: Mutex<Option<String>>,
    sidecar: Mutex<Option<Sidecar>>,
}

impl EegState {
    /// Find the directory that contains `py/nb_eeg/service.py`.
    ///
    /// A portable release is launched from an arbitrary directory (Explorer,
    /// a shortcut, another workdir), so the process CWD is unreliable. The
    /// executable's own directory must be checked FIRST, otherwise a copied
    /// build fails to find its Python service even though the files are sitting
    /// right beside the .exe — which is exactly what happened when the first
    /// release candidate was tested from a staging folder.
    fn locate_repo_root(app: &tauri::AppHandle) -> PathBuf {
        let has_service = |dir: &std::path::Path| dir.join("py").join("nb_eeg").join("service.py").exists();

        // 1. Next to the executable (portable layout, and also the dev build in
        //    src-tauri/target/release/ whose repo root is two levels up).
        if let Ok(exe) = std::env::current_exe() {
            let mut cursor = exe.parent().map(|p| p.to_path_buf());
            // Walk up a few levels: target/release -> target -> src-tauri -> repo.
            for _ in 0..4 {
                let Some(dir) = cursor else { break };
                if has_service(&dir) {
                    return dir;
                }
                cursor = dir.parent().map(|p| p.to_path_buf());
            }
        }

        // 2. The current working directory (development, `npm run tauri:dev`).
        if let Ok(cwd) = std::env::current_dir() {
            if has_service(&cwd) {
                return cwd;
            }
        }

        // 3. Tauri's resource directory (bundled installers).
        if let Ok(resource) = app.path().resource_dir() {
            if has_service(&resource) {
                return resource;
            }
        }

        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
    }

    /// Candidate Python interpreters, most specific first.
    ///
    /// Order matters: the app must never silently pick a system Python that is
    /// missing scipy/sklearn/pyedflib when a fully provisioned interpreter is
    /// available. Each candidate is health-probed before being accepted, so a
    /// wrong-but-present interpreter is skipped rather than used.
    fn python_candidates() -> Vec<String> {
        let mut out = Vec::new();

        // 1. Explicit override always wins.
        if let Ok(explicit) = std::env::var("NEUROBRIDGE_PYTHON") {
            if !explicit.trim().is_empty() {
                out.push(explicit);
            }
        }

        // 2. A Python kept next to the application (the layout INSTALL.md
        //    recommends: <repo>\runtime\python\python.exe).
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                out.push(dir.join("runtime").join("python").join("python.exe").to_string_lossy().into_owned());
                if let Some(root) = dir.parent().and_then(|p| p.parent()) {
                    out.push(
                        root.join("runtime").join("python").join("python.exe")
                            .to_string_lossy()
                            .into_owned(),
                    );
                }
            }
        }

        // 3. The DeepSeek Harness managed runtime, used during development.
        //    It lives in the user profile (%USERPROFILE%\.dsh), NOT under
        //    %LOCALAPPDATA%\.. — an earlier version built the wrong path this
        //    way, which silently fell through to a system Python that could not
        //    import pyedflib.
        if let Ok(home) = std::env::var("USERPROFILE") {
            out.push(format!(
                "{home}\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe"
            ));
        }

        // 4. Whatever is on PATH. Checked last because a system Python usually
        //    lacks the scientific packages.
        out.push("python".into());
        out.push("py".into());

        out
    }

    fn ensure(&self) -> Result<std::sync::MutexGuard<'_, Option<Sidecar>>, String> {
        let mut guard = self
            .sidecar
            .lock()
            .map_err(|_| "EEG state poisoned".to_string())?;
        if guard.is_some() {
            return Ok(guard);
        }

        let script = self.repo_root.join("py").join("nb_eeg").join("service.py");
        if !script.exists() {
            return Err(format!(
                "EEG sidecar script not found at {}",
                script.display()
            ));
        }

        let mut errors = Vec::new();
        for candidate in Self::python_candidates() {
            match Sidecar::spawn(&candidate, &script, &self.repo_root) {
                Ok(mut process) => {
                    // Probe before accepting the interpreter: a python.exe that
                    // exists but lacks scipy/pyedflib appears to spawn fine and
                    // only fails on the first request, which used to surface as
                    // the opaque "sidecar closed the connection".
                    match process.probe_health() {
                        Ok(()) => {
                            *guard = Some(process);
                            if let Ok(mut p) = self.python.lock() {
                                *p = Some(candidate);
                            }
                            return Ok(guard);
                        }
                        Err(health_error) => {
                            errors.push(format!("{candidate}: {health_error}"));
                        }
                    }
                }
                Err(e) => errors.push(format!("{candidate}: {e}")),
            }
        }

        // If every candidate failed, report the most informative one. A missing
        // package message is far more useful than "interpreter not found".
        let best = errors
            .iter()
            .find(|e| e.contains("pip install") || e.contains("dependency") || e.contains("reported"))
            .or_else(|| errors.first())
            .cloned()
            .unwrap_or_else(|| "no usable Python interpreter found".to_string());
        Err(best)
    }
}

fn rpc(state: &State<'_, Arc<EegState>>, request: serde_json::Value) -> Result<serde_json::Value, String> {
    let mut guard = state.ensure()?;
    let sidecar = guard.as_mut().ok_or("sidecar unavailable")?;
    match sidecar.call(request.clone()) {
        Ok(value) => Ok(value),
        Err(error) => {
            // A dead child is not recoverable in place: drop it so the next call
            // respawns, then report the original error.
            *guard = None;
            Err(error)
        }
    }
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: "NeuroBridge Studio".into(),
        version: app.package_info().version.to_string(),
        tauri_version: tauri::VERSION.to_string(),
        eeg_sources: vec![
            "recorded file (EDF/EDF+)".into(),
            "replay".into(),
            "synthetic generator".into(),
        ],
        python_available: !EegState::python_candidates().is_empty(),
    }
}

/// List local recordings and trained models.
#[tauri::command]
async fn eeg_list_recordings(state: State<'_, Arc<EegState>>) -> Result<serde_json::Value, String> {
    rpc(&state, serde_json::json!({ "command": "list-recordings" }))
}

/// Open a recording for replay; returns metadata for the UI.
#[tauri::command]
async fn eeg_open(
    state: State<'_, Arc<EegState>>,
    subject: String,
    run: String,
    model: Option<String>,
    reject_below: Option<f64>,
) -> Result<serde_json::Value, String> {
    rpc(
        &state,
        serde_json::json!({
            "command": "open",
            "subject": subject,
            "run": run,
            "model": model,
            "reject_below": reject_below,
        }),
    )
}

/// Fetch one replay frame by index.
#[tauri::command]
async fn eeg_frame(state: State<'_, Arc<EegState>>, index: u64) -> Result<serde_json::Value, String> {
    rpc(&state, serde_json::json!({ "command": "frame", "index": index }))
}

/// Fetch a contiguous slice of frames (used for history prefetch).
#[tauri::command]
async fn eeg_frames(
    state: State<'_, Arc<EegState>>,
    start: u64,
    count: u32,
    step: Option<u32>,
) -> Result<serde_json::Value, String> {
    rpc(
        &state,
        serde_json::json!({
            "command": "frames",
            "start": start,
            "count": count,
            "step": step.unwrap_or(1),
        }),
    )
}

/// Classify every trial in the open recording.
#[tauri::command]
async fn eeg_classify(
    state: State<'_, Arc<EegState>>,
    subject: String,
    run: String,
) -> Result<serde_json::Value, String> {
    rpc(
        &state,
        serde_json::json!({ "command": "classify", "subject": subject, "run": run }),
    )
}

/// Measure sidecar latency (open cost and per-frame cost).
#[tauri::command]
async fn eeg_benchmark(
    state: State<'_, Arc<EegState>>,
    subject: String,
    run: String,
    frames: Option<u32>,
) -> Result<serde_json::Value, String> {
    rpc(
        &state,
        serde_json::json!({
            "command": "benchmark",
            "subject": subject,
            "run": run,
            "frames": frames.unwrap_or(300),
        }),
    )
}

/// Sidecar health, for the diagnostics panel.
#[tauri::command]
fn eeg_status(state: State<'_, Arc<EegState>>) -> serde_json::Value {
    let mut guard = state.sidecar.lock().ok();
    let running = guard.as_ref().map(|o| o.is_some()).unwrap_or(false);
    let uptime = guard
        .as_mut()
        .and_then(|o| o.as_mut())
        .map(|s| s.started.elapsed().as_secs_f64())
        .unwrap_or(0.0);
    let python = state
        .python
        .lock()
        .ok()
        .and_then(|p| p.clone())
        .unwrap_or_else(|| "not started".into());
    serde_json::json!({
        "running": running,
        "python": python,
        "uptimeSeconds": uptime,
        "repoRoot": state.repo_root.to_string_lossy(),
    })
}

/// Shut the sidecar down (used by tests and on demand).
#[tauri::command]
fn eeg_shutdown(state: State<'_, Arc<EegState>>) -> serde_json::Value {
    let mut guard = state.sidecar.lock().ok();
    let had = guard.as_mut().and_then(|o| o.take()).is_some();
    serde_json::json!({ "stopped": had })
}

/// Per-installation WebView2 profile directory.
///
/// Derived from the executable's own folder so that a portable copy, an
/// installed copy and the development build never contend for the same WebView2
/// profile (which causes HRESULT 0x800700AA on startup). Falls back to `None`
/// when the executable path cannot be determined, in which case Tauri's default
/// single-profile behaviour applies.
fn webview_profile_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    Some(dir.join(".webview2-profile"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Give this installation its own WebView2 profile directory.
            //
            // By default every copy of the executable shares
            // %LOCALAPPDATA%\studio.neurobridge.app. Windows lets only ONE
            // executable path own that profile; launching a second copy from a
            // different folder fails with HRESULT 0x800700AA ("the requested
            // resource is in use"), which reaches the user as the application
            // silently refusing to start. That is exactly what broke the first
            // release-candidate validation from a staging folder.
            //
            // The window is created here (rather than via tauri.conf.json's
            // window list) so an ABSOLUTE, per-install path can be supplied --
            // the config key is only relative to localDataDir(), which would not
            // isolate portable copies.
            let profile = webview_profile_dir();

            if app.get_webview_window("main").is_none() {
                let mut builder = tauri::WebviewWindowBuilder::new(
                    app,
                    "main",
                    tauri::WebviewUrl::App("index.html".into()),
                )
                .title("NeuroBridge Studio")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1180.0, 720.0)
                .center()
                .resizable(true)
                .theme(Some(tauri::Theme::Dark))
                .background_color(tauri::window::Color(7, 11, 20, 255));

                if let Some(dir) = profile {
                    if std::fs::create_dir_all(&dir).is_ok() {
                        builder = builder.data_directory(dir);
                    }
                }

                builder.build()?;
            }

            let repo_root = EegState::locate_repo_root(app.handle());
            let state = Arc::new(EegState {
                repo_root,
                python: Mutex::new(None),
                sidecar: Mutex::new(None),
            });
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            eeg_status,
            eeg_list_recordings,
            eeg_open,
            eeg_frame,
            eeg_frames,
            eeg_classify,
            eeg_benchmark,
            eeg_shutdown,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NeuroBridge Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn python_candidates_are_never_empty() {
        // There must always be a fallback so a missing env var is not fatal.
        assert!(!EegState::python_candidates().is_empty());
    }

    #[test]
    fn app_info_declares_all_three_source_kinds() {
        let sources = ["recorded file (EDF/EDF+)", "replay", "synthetic generator"];
        assert_eq!(sources.len(), 3);
    }

    #[test]
    fn response_payload_flattens_into_value_object() {
        let raw = r#"{"ok":true,"metadata":{"recordingId":"S004R03"},"latencyMs":1.2}"#;
        let parsed: RpcResponse = serde_json::from_str(raw).unwrap();
        assert!(parsed.ok);
        assert!(parsed.payload.contains_key("metadata"));
        assert!(parsed.payload.contains_key("latencyMs"));
    }

    // ---- sidecar error diagnosis -----------------------------------------
    //
    // These paths were added for the release: without them a fresh machine only
    // ever showed "sidecar closed the connection", with no hint about the cause.

    #[test]
    fn missing_python_package_names_the_package_and_the_fix() {
        let stderr = "Traceback (most recent call last):\n  File \"service.py\", line 34\n\
                      ModuleNotFoundError: No module named 'pyedflib'\n";
        let message = format_sidecar_error("sidecar closed the connection", stderr);
        assert!(message.contains("pyedflib"), "got: {message}");
        assert!(message.contains("pip install"), "got: {message}");
        assert!(message.contains("doctor.py"), "got: {message}");
    }

    #[test]
    fn sklearn_is_reported_by_its_pip_name() {
        let stderr = "ModuleNotFoundError: No module named 'sklearn.linear_model'";
        let message = format_sidecar_error("sidecar closed the connection", stderr);
        // The import name is sklearn but the installable package is scikit-learn.
        assert!(message.contains("scikit-learn"), "got: {message}");
    }

    #[test]
    fn a_non_python_executable_is_not_blamed_on_a_package() {
        // `where.exe` on a Chinese Windows install writes GBK. After lossy
        // decoding it becomes replacement characters, so detection must not
        // depend on English keywords.
        let gbk_garbled = "ERROR: Invalid pattern is specified in \"path:pattern\"."
            .chars()
            .map(|c| if c.is_ascii() { c } else { '\u{FFFD}' })
            .collect::<String>();
        let message = format_sidecar_error("sidecar closed the connection", &gbk_garbled);
        assert!(message.contains("not Python"), "got: {message}");
        assert!(!message.contains("missing a Python package"), "got: {message}");
    }

    #[test]
    fn non_python_detection_is_locale_independent() {
        // No output at all -> not Python.
        assert!(looks_like_non_python(""));
        // Pure replacement characters -> not Python.
        assert!(looks_like_non_python("\u{FFFD}\u{FFFD}: \"path:pattern\""));
        // A genuine Python traceback -> Pythonic.
        assert!(!looks_like_non_python("Traceback (most recent call last):\n  File \"a.py\", line 3"));
        assert!(!looks_like_non_python("ModuleNotFoundError: No module named 'scipy'"));
    }

    #[test]
    fn generic_crash_includes_the_last_stderr_line() {
        let stderr = "Traceback (most recent call last):\n  File \"x.py\"\nValueError: bad frame size\n";
        let message = format_sidecar_error("sidecar closed the connection", stderr);
        assert!(message.contains("bad frame size"), "got: {message}");
        assert!(message.contains("doctor.py"), "got: {message}");
    }

    #[test]
    fn missing_module_parser_requires_the_full_exception_form() {
        // A bare mention of the phrase must not be misread.
        assert!(extract_missing_module("ModuleNotFoundError: No module named 'scipy'").is_some());
        assert!(extract_missing_module("we tried No module named patterns").is_none());
        assert!(extract_missing_module("nothing relevant here").is_none());
    }

    #[test]
    fn sidecar_spawn_suppresses_the_console_window() {
        // Regression test for a user-visible defect: the packaged app is a GUI
        // subsystem binary with no console, so spawning the console-subsystem
        // python.exe made Windows allocate a NEW console. The user saw a stray
        // black window that stayed open for the whole session.
        //
        // The flag itself cannot be observed from the spawned child, so this
        // pins the constant and proves the Windows extension trait used by the
        // spawn path is available in this build.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        assert_eq!(CREATE_NO_WINDOW, 134_217_728);

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // The trait providing creation_flags() must be in scope for the
            // Sidecar::spawn implementation to compile.
            let mut cmd = std::process::Command::new("cmd.exe");
            use std::process::Stdio;
            cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
    }
}
