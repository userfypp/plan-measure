use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

/// Match projectFile.ts: PDF, session JSON and the 16-byte project header.
const MAX_FILE_BYTES: usize = (256 + 100) * 1024 * 1024 + 16;

static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

struct PendingWrite {
    temp_path: PathBuf,
    bytes_written: usize,
}

#[derive(Default)]
struct DesktopFileState {
    allowed_paths: Mutex<HashSet<PathBuf>>,
    pending_launch: Mutex<Option<PathBuf>>,
    pending_writes: Mutex<HashMap<PathBuf, PendingWrite>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
struct PickedFile {
    path: String,
    name: String,
    mtime: Option<u64>,
}

fn is_supported_launch_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            ext.eq_ignore_ascii_case("planispan")
                || ext.eq_ignore_ascii_case("planmeasure")
                || ext.eq_ignore_ascii_case("pdf")
        })
        .unwrap_or(false)
}

fn file_name_for_path(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("project.planispan")
        .to_string()
}

fn normalize_path(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return fs::canonicalize(path).map_err(|err| format!("Invalid file path: {err}"));
    }
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| "File path has no parent directory.".to_string())?;
    let file_name = path
        .file_name()
        .ok_or_else(|| "File path has no file name.".to_string())?;
    let canonical_parent =
        fs::canonicalize(parent).map_err(|err| format!("Invalid directory path: {err}"))?;
    Ok(canonical_parent.join(file_name))
}

fn allow_path(state: &DesktopFileState, path: &Path) -> Result<PathBuf, String> {
    let normalized = normalize_path(path)?;
    let mut allowed = state
        .allowed_paths
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    allowed.insert(normalized.clone());
    Ok(normalized)
}

fn ensure_allowed(state: &DesktopFileState, raw_path: &str) -> Result<PathBuf, String> {
    let normalized = normalize_path(Path::new(raw_path))?;
    let allowed = state
        .allowed_paths
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    if !allowed.contains(&normalized) {
        return Err("Access to this path was not granted.".to_string());
    }
    Ok(normalized)
}

fn decode_percent_header(encoded: &str) -> Result<String, String> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Malformed file path header.".to_string());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .map_err(|_| "Malformed file path header.".to_string())?;
            let value = u8::from_str_radix(hex, 16)
                .map_err(|_| "Malformed file path header.".to_string())?;
            out.push(value);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "File path header is not valid UTF-8.".to_string())
}

fn file_mtime_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_millis() as u64)
}

fn picked_file(path: &Path) -> PickedFile {
    PickedFile {
        path: path.to_string_lossy().into_owned(),
        name: file_name_for_path(path),
        mtime: file_mtime_ms(path),
    }
}

fn request_path(request: &Request<'_>) -> Result<String, String> {
    let raw_header = request
        .headers()
        .get("x-file-path")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing destination file path.".to_string())?;
    decode_percent_header(raw_header)
}

fn request_bytes<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Expected raw binary payload.".to_string()),
    }
}

fn temp_path_for(path: &Path) -> PathBuf {
    let counter = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("project");
    path.with_file_name(format!(".{name}.{}.{counter}.tmp", std::process::id()))
}

fn write_file_atomically(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temp_path = temp_path_for(path);
    let result = (|| {
        let mut file =
            File::create(&temp_path).map_err(|err| format!("Could not save file: {err}"))?;
        file.write_all(bytes)
            .map_err(|err| format!("Could not save file: {err}"))?;
        file.flush()
            .map_err(|err| format!("Could not save file: {err}"))?;
        drop(file);
        fs::rename(&temp_path, path).map_err(|err| format!("Could not save file: {err}"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

fn begin_chunked_write(state: &DesktopFileState, path: &Path) -> Result<(), String> {
    let temp_path = temp_path_for(path);
    File::create(&temp_path).map_err(|err| format!("Could not save file: {err}"))?;
    let mut pending = state
        .pending_writes
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    if let Some(previous) = pending.insert(
        path.to_path_buf(),
        PendingWrite {
            temp_path: temp_path.clone(),
            bytes_written: 0,
        },
    ) {
        let _ = fs::remove_file(previous.temp_path);
    }
    Ok(())
}

fn append_chunk(state: &DesktopFileState, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut pending = state
        .pending_writes
        .lock()
        .map_err(|_| "Desktop file state is unavailable.".to_string())?;
    let entry = pending
        .get_mut(path)
        .ok_or_else(|| "No active file write for this destination.".to_string())?;
    if entry.bytes_written.saturating_add(bytes.len()) > MAX_FILE_BYTES {
        return Err("The project file exceeds the maximum supported size.".to_string());
    }
    let mut file = OpenOptions::new()
        .append(true)
        .open(&entry.temp_path)
        .map_err(|err| format!("Could not save file: {err}"))?;
    file.write_all(bytes)
        .map_err(|err| format!("Could not save file: {err}"))?;
    entry.bytes_written += bytes.len();
    Ok(())
}

fn finish_chunked_write(state: &DesktopFileState, path: &Path) -> Result<(), String> {
    let pending = {
        let mut writes = state
            .pending_writes
            .lock()
            .map_err(|_| "Desktop file state is unavailable.".to_string())?;
        writes
            .remove(path)
            .ok_or_else(|| "No active file write for this destination.".to_string())?
    };
    let result =
        fs::rename(&pending.temp_path, path).map_err(|err| format!("Could not save file: {err}"));
    if result.is_err() {
        let _ = fs::remove_file(&pending.temp_path);
    }
    result
}

fn abort_chunked_write(state: &DesktopFileState, path: &Path) {
    let pending = state
        .pending_writes
        .lock()
        .ok()
        .and_then(|mut writes| writes.remove(path));
    if let Some(pending) = pending {
        let _ = fs::remove_file(&pending.temp_path);
    }
}

fn register_launch_path(state: &DesktopFileState, candidate: &Path) -> bool {
    if !candidate.is_file() || !is_supported_launch_path(candidate) {
        return false;
    }
    let Ok(normalized) = allow_path(state, candidate) else {
        return false;
    };
    if let Ok(mut pending) = state.pending_launch.lock() {
        *pending = Some(normalized);
        return true;
    }
    false
}

#[tauri::command]
async fn open_project_file(
    app: AppHandle,
    state: State<'_, DesktopFileState>,
) -> Result<Option<PickedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Planispan project", &["planispan", "planmeasure"])
            .blocking_pick_file()
    })
    .await
    .map_err(|err| format!("Could not open file picker: {err}"))?;

    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let normalized = allow_path(&state, &path)?;
    Ok(Some(picked_file(&normalized)))
}

#[tauri::command]
async fn pick_save_project_path(
    app: AppHandle,
    state: State<'_, DesktopFileState>,
    suggested_name: String,
) -> Result<Option<PickedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Planispan project", &["planispan"])
            .set_file_name(suggested_name)
            .blocking_save_file()
    })
    .await
    .map_err(|err| format!("Could not open save dialog: {err}"))?;

    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let normalized = allow_path(&state, &path)?;
    Ok(Some(picked_file(&normalized)))
}

#[tauri::command]
fn read_allowed_file(state: State<'_, DesktopFileState>, path: String) -> Result<Response, String> {
    let allowed_path = ensure_allowed(&state, &path)?;
    let metadata =
        fs::metadata(&allowed_path).map_err(|err| format!("Could not inspect file: {err}"))?;
    if metadata.len() as usize > MAX_FILE_BYTES {
        return Err("The selected file exceeds the maximum supported size.".to_string());
    }
    let bytes = fs::read(&allowed_path).map_err(|err| format!("Could not read file: {err}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    let bytes = request_bytes(&request)?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err("The project file exceeds the maximum supported size.".to_string());
    }
    write_file_atomically(&allowed_path, bytes)
}

#[tauri::command]
fn begin_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    begin_chunked_write(&state, &allowed_path)
}

#[tauri::command]
fn write_allowed_file_chunk(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    let bytes = request_bytes(&request)?;
    append_chunk(&state, &allowed_path, bytes)
}

#[tauri::command]
fn finish_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    finish_chunked_write(&state, &allowed_path)
}

#[tauri::command]
fn abort_write_allowed_file(
    state: State<'_, DesktopFileState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = request_path(&request)?;
    let allowed_path = ensure_allowed(&state, &path)?;
    abort_chunked_write(&state, &allowed_path);
    Ok(())
}

#[tauri::command]
fn take_launched_file(state: State<'_, DesktopFileState>) -> Result<Option<PickedFile>, String> {
    let path = {
        let mut pending = state
            .pending_launch
            .lock()
            .map_err(|_| "Desktop file state is unavailable.".to_string())?;
        pending.take()
    };
    Ok(path.as_deref().map(picked_file))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let file_state = DesktopFileState::default();
    for arg in std::env::args_os().skip(1) {
        if register_launch_path(&file_state, Path::new(&arg)) {
            break;
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(file_state)
        .invoke_handler(tauri::generate_handler![
            open_project_file,
            pick_save_project_path,
            read_allowed_file,
            write_allowed_file,
            begin_write_allowed_file,
            write_allowed_file_chunk,
            finish_write_allowed_file,
            abort_write_allowed_file,
            take_launched_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Planispan desktop shell");

    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let state = _app_handle.state::<DesktopFileState>();
            let mut opened = false;
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if register_launch_path(&state, &path) {
                        opened = true;
                        break;
                    }
                }
            }
            if opened {
                if let Some(window) = _app_handle.get_webview_window("main") {
                    let _ = window.eval("window.dispatchEvent(new Event('planispan:open-file'))");
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_project_and_pdf_extensions() {
        assert!(is_supported_launch_path(Path::new("site.planmeasure")));
        assert!(is_supported_launch_path(Path::new("site.PLANISPAN")));
        assert!(is_supported_launch_path(Path::new("FLOOR.PDF")));
        assert!(!is_supported_launch_path(Path::new("notes.txt")));
        assert!(!is_supported_launch_path(Path::new("README")));
    }

    #[test]
    fn decodes_percent_encoded_utf8_paths() {
        let encoded = "%2FUsers%2Fdemo%2FPlanta%20baja%20%C3%B1.planmeasure";
        assert_eq!(
            decode_percent_header(encoded).unwrap(),
            "/Users/demo/Planta baja ñ.planmeasure"
        );
        assert!(decode_percent_header("%ZZ").is_err());
    }

    #[test]
    fn reports_file_identity_with_mtime() {
        let dir = test_dir("mtime");
        let file = dir.join("house.planmeasure");
        fs::write(&file, b"ok").unwrap();
        let picked = picked_file(&file);
        assert_eq!(picked.name, "house.planmeasure");
        assert!(picked.mtime.is_some());
        assert!(picked_file(&dir.join("missing.planispan")).mtime.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_files_atomically_and_cleans_up_temp() {
        let dir = test_dir("atomic");
        let target = dir.join("house.planispan");
        write_file_atomically(&target, b"first").unwrap();
        write_file_atomically(&target, b"second").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn streams_chunked_writes_and_renames_on_finish() {
        let dir = test_dir("chunked");
        let target = dir.join("house.planispan");
        fs::write(&target, b"old").unwrap();
        let state = DesktopFileState::default();
        let allowed = allow_path(&state, &target).unwrap();

        begin_chunked_write(&state, &allowed).unwrap();
        append_chunk(&state, &allowed, b"hello ").unwrap();
        append_chunk(&state, &allowed, b"world").unwrap();
        finish_chunked_write(&state, &allowed).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"hello world");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

        begin_chunked_write(&state, &allowed).unwrap();
        append_chunk(&state, &allowed, b"partial").unwrap();
        abort_chunked_write(&state, &allowed);
        assert_eq!(fs::read(&target).unwrap(), b"hello world");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    fn test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "planispan-test-{label}-{}-{}",
            std::process::id(),
            TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn enforces_explicit_path_allowlist() {
        let dir = std::env::temp_dir().join(format!("planispan-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let allowed_file = dir.join("house.planmeasure");
        let blocked_file = dir.join("secret.planmeasure");
        fs::write(&allowed_file, b"ok").unwrap();
        fs::write(&blocked_file, b"no").unwrap();

        let state = DesktopFileState::default();
        let normalized = allow_path(&state, &allowed_file).unwrap();
        assert_eq!(
            ensure_allowed(&state, normalized.to_str().unwrap()).unwrap(),
            normalized
        );
        assert!(ensure_allowed(&state, blocked_file.to_str().unwrap()).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
