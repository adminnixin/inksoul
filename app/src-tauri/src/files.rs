// The native picker is the only path authority. JS receives opaque, process-local
// grants; read/write commands have no path argument and no directory authority.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs::{self, File, OpenOptions}, io::{Read, Write}, path::{Path, PathBuf}, sync::{Mutex, atomic::{AtomicBool, Ordering}}, time::UNIX_EPOCH};
use tauri::{ipc::{InvokeBody, Request, Response}, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const MAX_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Default)]
pub struct FileGrants {
    paths: Mutex<HashMap<String, PathBuf>>,
    picker_open: AtomicBool,
    write_lock: Mutex<()>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    id: String,
    name: String,
    path: String,
    exists: bool,
    read_only: bool,
    modified_ms: u64,
    revision: String,
}

fn fail(e: impl std::fmt::Display) -> String { e.to_string() }

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("File access is limited to the main window".into()); }
    Ok(())
}

fn validate_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute() { return Err("A native absolute file path is required".into()); }
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "ora" | "zip") { return Err("Choose an .ora or encrypted .ora.zip project".into()); }
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.file_type().is_file() => return Err("The selected path is not a regular file".into()),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(fail(e)),
        _ => (),
    }
    Ok(())
}

// Hash the observed bytes, not just mtime: outside edits can preserve timestamps.
fn inspect(path: &Path, id: &str, include_bytes: bool) -> Result<(FileInfo, Vec<u8>), String> {
    validate_path(path)?;
    let mut info = FileInfo { id: id.into(), name: path.file_name().unwrap().to_string_lossy().into(), path: path.to_string_lossy().into(), exists: false, read_only: false, modified_ms: 0, revision: "missing".into() };
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((info, Vec::new())),
        Err(e) => return Err(fail(e)),
    };
    let meta = file.metadata().map_err(fail)?;
    if meta.len() > MAX_BYTES { return Err("This preview supports project files up to 256 MiB".into()); }
    info.exists = true;
    info.read_only = meta.permissions().readonly() || OpenOptions::new().write(true).open(path).is_err();
    info.modified_ms = meta.modified().map_err(fail)?.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    let mut hash = Sha256::new();
    let mut bytes = Vec::new();
    let mut total = 0u64;
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(fail)?;
        if n == 0 { break; }
        total += n as u64;
        if total > MAX_BYTES { return Err("This preview supports project files up to 256 MiB".into()); }
        hash.update(&buf[..n]);
        if include_bytes { bytes.extend_from_slice(&buf[..n]); }
    }
    info.revision = format!("{}:{}:{:x}", info.modified_ms, total, hash.finalize());
    Ok((info, bytes))
}

impl FileGrants {
    fn grant(&self, path: PathBuf) -> Result<FileInfo, String> {
        validate_path(&path)?;
        let mut paths = self.paths.lock().map_err(fail)?;
        let id = uuid::Uuid::new_v4().to_string();
        let (info, _) = inspect(&path, &id, false)?;
        paths.insert(id, path);
        Ok(info)
    }
    fn path(&self, id: &str) -> Result<PathBuf, String> {
        self.paths.lock().map_err(fail)?.get(id).cloned().ok_or_else(|| "Unknown or expired file grant. Open the file again.".into())
    }
}

struct PickerGuard<'a>(&'a AtomicBool);
impl Drop for PickerGuard<'_> { fn drop(&mut self) { self.0.store(false, Ordering::SeqCst); } }

#[tauri::command]
pub async fn desktop_pick_file(window: WebviewWindow, save: bool, suggested_name: Option<String>, encrypted: bool, locale: Option<String>) -> Result<Option<FileInfo>, String> {
    main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let grants = window.state::<FileGrants>();
        if grants.picker_open.swap(true, Ordering::SeqCst) { return Err("A file dialog is already open".into()); }
        let _guard = PickerGuard(&grants.picker_open);
        let (open_title, save_title, projects, untitled) = match locale.as_deref() {
            Some("en" | "tok") => ("InkSoul — Open project", "InkSoul — Save project", "OpenRaster projects", "Untitled"),
            Some("ja") => ("墨魂 — 作品を開く", "墨魂 — 作品を保存", "OpenRaster 作品", "無題"),
            _ => ("墨魂 — 打开画作", "墨魂 — 保存画作", "OpenRaster 画作", "未命名"),
        };
        let mut dialog = window.dialog().file().set_parent(&window);
        if save {
            dialog = dialog.set_title(save_title).add_filter(projects, if encrypted { &["zip"] } else { &["ora"] });
            // Suggested names are names, not a way to grant a frontend-supplied path.
            let fallback = format!("{untitled}.{}", if encrypted { "ora.zip" } else { "ora" });
            let name = suggested_name.as_deref().and_then(|name| name.rsplit(['/', '\\']).next()).filter(|name| !name.is_empty()).unwrap_or(&fallback);
            dialog = dialog.set_file_name(name);
        } else {
            dialog = dialog.set_title(open_title).add_filter(projects, &["ora", "zip"]);
        }
        let selected = if save { dialog.blocking_save_file() } else { dialog.blocking_pick_file() };
        match selected {
            None => Ok(None),
            Some(path) => {
                let info = grants.grant(path.into_path().map_err(fail)?)?;
                if !save && !info.exists { return Err("The selected project no longer exists".into()); }
                Ok(Some(info))
            }
        }
    }).await.map_err(fail)?
}

#[tauri::command]
pub async fn desktop_file_status(window: WebviewWindow, id: String) -> Result<FileInfo, String> {
    main_window(&window)?;
    let path = window.state::<FileGrants>().path(&id)?;
    tauri::async_runtime::spawn_blocking(move || inspect(&path, &id, false).map(|(info, _)| info)).await.map_err(fail)?
}

#[tauri::command]
pub async fn desktop_read_file(window: WebviewWindow, id: String) -> Result<Response, String> {
    main_window(&window)?;
    let path = window.state::<FileGrants>().path(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (info, bytes) = inspect(&path, &id, true)?;
        if !info.exists { return Err("The project was moved or deleted. Use Save As to choose a new file.".into()); }
        // One binary response carries metadata for exactly these bytes, avoiding
        // JSON arrays/base64 expansion and a stat/read race in the webview.
        let header = serde_json::to_vec(&info).map_err(fail)?;
        let mut packet = Vec::with_capacity(4 + header.len() + bytes.len());
        packet.extend_from_slice(&(header.len() as u32).to_le_bytes());
        packet.extend(header);
        packet.extend(bytes);
        Ok(Response::new(packet))
    }).await.map_err(fail)?
}

fn write_checked(path: &Path, id: &str, expected: &str, bytes: &[u8]) -> Result<FileInfo, String> {
    if bytes.is_empty() || bytes.len() as u64 > MAX_BYTES { return Err("Project size must be between 1 byte and 256 MiB".into()); }
    let check = || -> Result<(), String> {
        let (info, _) = inspect(path, id, false)?;
        if info.read_only { return Err("This file is read-only or unavailable for writing. Use Save As.".into()); }
        if info.revision != expected { return Err("The file changed outside InkSoul. Review the change or use Save As.".into()); }
        Ok(())
    };
    check()?;
    // The existing destination is never truncated. Failed writes/flush/rename
    // drop the temporary sibling and leave the original in place.
    let parent = path.parent().ok_or("The file has no parent directory")?;
    let mut staged = tempfile::Builder::new().prefix(".inksoul-save-").tempfile_in(parent).map_err(fail)?;
    staged.write_all(bytes).map_err(fail)?;
    staged.as_file().sync_all().map_err(fail)?;
    check()?;
    if expected == "missing" {
        staged.persist_noclobber(path).map_err(fail)?;
    } else {
        replace_existing(staged, path)?;
    }
    inspect(path, id, false).map(|(info, _)| info)
}

#[cfg(not(windows))]
fn replace_existing(staged: tempfile::NamedTempFile, path: &Path) -> Result<(), String> {
    staged.persist(path).map_err(fail)?;
    Ok(())
}

#[cfg(windows)]
fn replace_existing(staged: tempfile::NamedTempFile, path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn ReplaceFileW(replaced: *const u16, replacement: *const u16, backup: *const u16, flags: u32, exclude: *mut std::ffi::c_void, reserved: *mut std::ffi::c_void) -> i32;
        fn SetFileAttributesW(path: *const u16, attributes: u32) -> i32;
    }
    let wide = |p: &Path| p.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<u16>>();
    let staged_path = staged.into_temp_path(); // close the writer before Windows opens the replacement
    let backup = path.with_file_name(format!(".inksoul-backup-{}.ora", uuid::Uuid::new_v4()));
    let target_w = wide(path); let staged_w = wide(&staged_path); let backup_w = wide(&backup);
    // ReplaceFile preserves the original DACL, creation time and named streams.
    // Never use IGNORE_ACL_ERRORS. A backup also covers documented partial failure
    // modes; retained recovery files are reported, never silently destroyed.
    unsafe {
        if SetFileAttributesW(staged_w.as_ptr(), 0x80) == 0 { return Err(fail(std::io::Error::last_os_error())); }
        if ReplaceFileW(target_w.as_ptr(), staged_w.as_ptr(), backup_w.as_ptr(), 0, std::ptr::null_mut(), std::ptr::null_mut()) == 0 {
            let error = std::io::Error::last_os_error();
            if backup.exists() {
                let retained = staged_path.keep().map_err(fail)?;
                return Err(format!("Save replacement failed: {error}. Original preserved at {}; staged project at {}. Use Save As.", backup.display(), retained.display()));
            }
            return Err(fail(error));
        }
    }
    // Save has committed even if a background scanner temporarily locks cleanup.
    // Keep the old backup rather than turn a successful save into a false failure.
    if let Err(error) = fs::remove_file(&backup) { eprintln!("[inksoul] Previous file retained at {}: {error}", backup.display()); }
    Ok(())
}

#[tauri::command]
pub async fn desktop_write_file(window: WebviewWindow, request: Request<'_>, grants: State<'_, FileGrants>) -> Result<FileInfo, String> {
    main_window(&window)?;
    let header = |name| request.headers().get(name).and_then(|s| s.to_str().ok()).map(String::from).ok_or_else(|| format!("Missing {name}"));
    let id = header("x-inksoul-file")?;
    let expected = header("x-inksoul-revision")?;
    let path = grants.path(&id)?;
    let bytes = match request.body() { InvokeBody::Raw(bytes) => bytes.clone(), _ => return Err("Binary project bytes required".into()) };
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<FileGrants>();
        let _writer = state.write_lock.lock().map_err(fail)?;
        write_checked(&path, &id, &expected, &bytes)
    }).await.map_err(fail)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grants_reject_paths_and_unknown_ids() {
        let grants = FileGrants::default();
        assert!(grants.path("C:\\secret.ora").is_err());
        assert!(grants.grant(PathBuf::from("relative.ora")).is_err());
        let dir = tempfile::tempdir().unwrap();
        assert!(grants.grant(dir.path().join("not-a-project.exe")).is_err());
        assert!(grants.grant(dir.path().to_path_buf()).is_err());
    }
    #[test]
    fn new_file_and_replacement_roundtrip() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("绘画 空格.ora");
        let grants = FileGrants::default(); let first = grants.grant(path.clone()).unwrap();
        let saved = write_checked(&path, &first.id, &first.revision, b"first").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"first");
        let again = write_checked(&path, &first.id, &saved.revision, b"second").unwrap();
        assert_ne!(again.revision, saved.revision);
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[test]
    fn conflict_and_deleted_file_preserve_bytes() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("work.ora");
        fs::write(&path, b"original").unwrap(); let original = inspect(&path, "test", false).unwrap().0;
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        fs::write(&path, b"external").unwrap();
        File::options().write(true).open(&path).unwrap().set_times(fs::FileTimes::new().set_modified(modified)).unwrap();
        assert_eq!(inspect(&path, "test", false).unwrap().0.modified_ms, original.modified_ms);
        assert!(write_checked(&path, "test", &original.revision, b"ours").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external");
        fs::remove_file(&path).unwrap();
        assert!(write_checked(&path, "test", &original.revision, b"ours").is_err());
        assert!(!path.exists());
    }
    #[test]
    fn readonly_and_failed_replace_leave_original() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("locked.ora");
        fs::write(&path, b"original").unwrap(); let original = inspect(&path, "test", false).unwrap().0;
        let mut perm = fs::metadata(&path).unwrap().permissions(); perm.set_readonly(true); fs::set_permissions(&path, perm).unwrap();
        assert!(write_checked(&path, "test", &original.revision, b"ours").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        #[cfg(windows)] {
            let mut perm = fs::metadata(&path).unwrap().permissions(); perm.set_readonly(false); fs::set_permissions(&path, perm).unwrap();
            use std::os::windows::fs::OpenOptionsExt;
            let _lock = OpenOptions::new().read(true).share_mode(3).open(&path).unwrap();
            assert!(!inspect(&path, "test", false).unwrap().0.read_only, "write probe passes; replacement itself must fail without delete sharing");
            assert!(write_checked(&path, "test", &original.revision, b"ours").is_err());
            assert_eq!(fs::read(&path).unwrap(), b"original");
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }
    #[test]
    fn oversized_input_and_empty_write_are_rejected() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("bounded.ora");
        fs::write(&path, b"original").unwrap(); let original = inspect(&path, "test", false).unwrap().0;
        assert!(write_checked(&path, "test", &original.revision, &[]).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        File::options().write(true).open(&path).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert!(inspect(&path, "test", true).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn replacement_preserves_named_file_streams() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("streams.ora");
        fs::write(&path, b"original").unwrap();
        let stream = format!("{}:inksoul-test", path.display());
        fs::write(&stream, b"preserved metadata").unwrap();
        let original = inspect(&path, "test", false).unwrap().0;
        write_checked(&path, "test", &original.revision, b"new project").unwrap();
        assert_eq!(fs::read(&stream).unwrap(), b"preserved metadata");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
