//! On-demand native directory change watcher for active workbench views.
//! Starts zero threads on application boot; runs only while the workbench is active,
//! debounces burst writes (e.g. Photoshop Ctrl+S), and shuts down cleanly on leave/exit.
use crate::db::Database;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchFsChanged {
    pub scope: String,
    pub folder_id: Option<i64>,
}

#[derive(Clone, PartialEq, Eq)]
struct WatchTarget {
    scope: &'static str,
    folder_id: Option<i64>,
    path: PathBuf,
}

struct RunningWatcher {
    stop: Arc<AtomicBool>,
    #[cfg(windows)]
    wake_event: usize,
    handle: Option<JoinHandle<()>>,
    targets: Vec<WatchTarget>,
}

impl RunningWatcher {
    fn shutdown(&mut self) {
        self.stop.store(true, Ordering::Release);
        #[cfg(windows)]
        unsafe {
            if self.wake_event != 0 {
                let _ = windows_sys::Win32::System::Threading::SetEvent(
                    self.wake_event as *mut std::ffi::c_void,
                );
            }
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        #[cfg(windows)]
        unsafe {
            if self.wake_event != 0 {
                let _ = windows_sys::Win32::Foundation::CloseHandle(
                    self.wake_event as *mut std::ffi::c_void,
                );
                self.wake_event = 0;
            }
        }
    }
}

impl Drop for RunningWatcher {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Default)]
struct WatcherState {
    // Intent is independent of thread existence: an empty workbench is active
    // and must start observing its first configured directory immediately.
    active: bool,
    running: Option<RunningWatcher>,
}

impl WatcherState {
    fn reconcile(
        &mut self,
        targets: Vec<WatchTarget>,
        spawn: impl FnOnce(Vec<WatchTarget>) -> Option<RunningWatcher>,
    ) {
        if !self.active || targets.is_empty() {
            if let Some(mut running) = self.running.take() {
                running.shutdown();
            }
            return;
        }
        if self.running.as_ref().is_some_and(|running| {
            running.targets == targets
                && !running.stop.load(Ordering::Acquire)
                && running
                    .handle
                    .as_ref()
                    .is_none_or(|handle| !handle.is_finished())
        }) {
            return;
        }
        if let Some(mut old) = self.running.take() {
            old.shutdown();
        }
        self.running = spawn(targets);
    }
}

#[derive(Default)]
pub struct Watcher {
    inner: Mutex<WatcherState>,
}

fn collect_targets(db: &Database, app_dir: &Path) -> Vec<WatchTarget> {
    let mut targets = Vec::new();
    // Editable notes always retain watch slots before read-only collections.
    if let Ok(roots) = crate::free_notes::configured_roots(db, app_dir) {
        for (_, root) in roots {
            if root.is_dir() {
                targets.push(WatchTarget {
                    scope: "free-notes",
                    folder_id: None,
                    path: root,
                });
            }
        }
    }
    if let Ok(folders) = crate::workspace_files::folders(db) {
        for f in folders {
            let path = PathBuf::from(&f.path);
            if path.is_dir() {
                targets.push(WatchTarget {
                    scope: "files",
                    folder_id: Some(f.id),
                    path,
                });
            }
        }
    }
    if let Ok(folders) = crate::screenshot_gallery::folders(db) {
        for f in folders {
            let path = PathBuf::from(&f.path);
            if path.is_dir() {
                targets.push(WatchTarget {
                    scope: "gallery",
                    folder_id: Some(f.id),
                    path,
                });
            }
        }
    }
    // Windows WaitForMultipleObjects supports up to MAXIMUM_WAIT_OBJECTS (64).
    // Reserve one slot for the stop/wake event.
    targets.truncate(60);
    targets
}

impl Watcher {
    pub fn set_active(&self, app: &AppHandle, db: &Database, app_dir: &Path, active: bool) {
        let mut state = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        state.active = active;
        let targets = if active {
            collect_targets(db, app_dir)
        } else {
            Vec::new()
        };
        let app = app.clone();
        state.reconcile(targets, |targets| {
            spawn_watcher(
                Box::new(move |event| {
                    let _ = app.emit("workbench-fs-changed", event);
                }),
                targets,
            )
        });
    }

    pub fn refresh_if_active(&self, app: &AppHandle, db: &Database, app_dir: &Path) {
        // Check and refresh under one lock so a concurrent leave cannot restart
        // the watcher after set_active(false) has already stopped it.
        let mut state = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        if !state.active {
            return;
        }
        let targets = collect_targets(db, app_dir);
        let app = app.clone();
        state.reconcile(targets, |targets| {
            spawn_watcher(
                Box::new(move |event| {
                    let _ = app.emit("workbench-fs-changed", event);
                }),
                targets,
            )
        });
    }

    pub fn stop(&self) {
        let mut state = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        state.active = false;
        state.reconcile(Vec::new(), |_| None);
    }
}

#[cfg(windows)]
fn spawn_watcher(
    emit: Box<dyn Fn(WorkbenchFsChanged) + Send>,
    targets: Vec<WatchTarget>,
) -> Option<RunningWatcher> {
    use std::{collections::HashMap, ffi::c_void, os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Storage::FileSystem::{
            FindCloseChangeNotification, FindFirstChangeNotificationW, FindNextChangeNotification,
            FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME,
            FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE,
        },
        System::Threading::{CreateEventW, WaitForMultipleObjects},
    };

    let wake_raw = unsafe { CreateEventW(ptr::null(), 1, 0, ptr::null()) };
    if wake_raw.is_null() {
        return None;
    }
    let wake_event = wake_raw as usize;
    let stop = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop);
    let targets_clone = targets.clone();

    let handle = thread::Builder::new()
        .name("m2shelf-workbench-watch".into())
        .spawn(move || {
            let filter = FILE_NOTIFY_CHANGE_FILE_NAME
                | FILE_NOTIFY_CHANGE_DIR_NAME
                | FILE_NOTIFY_CHANGE_SIZE
                | FILE_NOTIFY_CHANGE_LAST_WRITE;

            let mut handles: Vec<*mut c_void> = vec![wake_event as *mut c_void];
            let mut active_targets: Vec<WatchTarget> = Vec::new();

            for target in &targets_clone {
                let wide: Vec<u16> = target
                    .path
                    .as_os_str()
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                let h = unsafe { FindFirstChangeNotificationW(wide.as_ptr(), 1, filter) };
                if !h.is_null() && h != INVALID_HANDLE_VALUE {
                    handles.push(h);
                    active_targets.push(target.clone());
                }
            }

            if active_targets.is_empty() {
                stop_clone.store(true, Ordering::Release);
                return;
            }

            let mut pending: HashMap<(&'static str, Option<i64>), Instant> = HashMap::new();
            let debounce = Duration::from_millis(350);

            while !stop_clone.load(Ordering::Acquire) {
                let wait_ms: u32 = if pending.is_empty() { 1500 } else { 150 };
                let wait_result = unsafe {
                    WaitForMultipleObjects(handles.len() as u32, handles.as_ptr(), 0, wait_ms)
                };
                if stop_clone.load(Ordering::Acquire) {
                    break;
                }
                if wait_result == WAIT_OBJECT_0 {
                    break;
                }
                if wait_result > WAIT_OBJECT_0
                    && wait_result < WAIT_OBJECT_0 + (handles.len() as u32)
                {
                    let idx = (wait_result - WAIT_OBJECT_0) as usize;
                    if let Some(target) = active_targets.get(idx - 1) {
                        pending.insert((target.scope, target.folder_id), Instant::now());
                    }
                    let ok = unsafe { FindNextChangeNotification(handles[idx]) };
                    if ok == 0 {
                        // Directory may have been removed or unmounted; drop this handle cleanly.
                        unsafe {
                            FindCloseChangeNotification(handles[idx]);
                        }
                        handles.remove(idx);
                        active_targets.remove(idx - 1);
                        if active_targets.is_empty() {
                            break;
                        }
                    }
                } else if wait_result != WAIT_TIMEOUT {
                    thread::sleep(Duration::from_millis(250));
                }

                let now = Instant::now();
                let ready: Vec<(&'static str, Option<i64>)> = pending
                    .iter()
                    .filter(|(_, at)| now.duration_since(**at) >= debounce)
                    .map(|(k, _)| *k)
                    .collect();
                for (scope, folder_id) in ready {
                    pending.remove(&(scope, folder_id));
                    emit(WorkbenchFsChanged {
                        scope: scope.to_string(),
                        folder_id,
                    });
                }
            }

            for h in handles.into_iter().skip(1) {
                unsafe {
                    FindCloseChangeNotification(h);
                }
            }
            stop_clone.store(true, Ordering::Release);
        })
        .ok();

    if handle.is_none() {
        unsafe {
            CloseHandle(wake_raw);
        }
        return None;
    }

    Some(RunningWatcher {
        stop,
        wake_event,
        handle,
        targets,
    })
}

#[cfg(not(windows))]
fn spawn_watcher(
    _emit: Box<dyn Fn(WorkbenchFsChanged) + Send>,
    targets: Vec<WatchTarget>,
) -> Option<RunningWatcher> {
    Some(RunningWatcher {
        stop: Arc::new(AtomicBool::new(false)),
        handle: None,
        targets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture() -> (tempfile::TempDir, Database, PathBuf, PathBuf) {
        let parent = std::env::current_dir()
            .unwrap()
            .join("target/workbench-watcher-tests");
        fs::create_dir_all(&parent).unwrap();
        let temp = tempfile::Builder::new()
            .prefix("synthetic-")
            .tempdir_in(parent)
            .unwrap();
        let app = temp.path().join("app");
        let notes = temp.path().join("notes");
        fs::create_dir(&app).unwrap();
        fs::create_dir(&notes).unwrap();
        let db = Database::new(app.join("test.db"));
        db.migrate().unwrap();
        (temp, db, app, notes)
    }

    #[test]
    fn free_notes_keep_first_slot_when_other_folders_exceed_handle_limit() {
        let (temp, db, app, notes) = fixture();
        crate::free_notes::set_directory(&db, &app, Some(notes.to_string_lossy().into_owned()))
            .unwrap();
        let conn = db.connect().unwrap();
        for index in 0..64 {
            let path = temp.path().join(format!("project-{index}"));
            fs::create_dir(&path).unwrap();
            conn.execute(
                "INSERT INTO workspace_folders(path,alias) VALUES(?1,'synthetic')",
                [path.to_string_lossy().as_ref()],
            )
            .unwrap();
        }
        let targets = collect_targets(&db, &app);
        assert_eq!(targets.len(), 60);
        assert_eq!(targets[0].scope, "free-notes");
        assert_eq!(targets[0].path, fs::canonicalize(notes).unwrap());
        assert_eq!(
            targets
                .iter()
                .filter(|target| target.scope == "free-notes")
                .count(),
            1
        );
    }

    #[test]
    fn inactive_state_never_spawns_and_stop_clears_active_intent() {
        let watcher = Watcher::default();
        {
            let mut state = watcher.inner.lock().unwrap();
            state.reconcile(
                vec![WatchTarget {
                    scope: "free-notes",
                    folder_id: None,
                    path: PathBuf::from("synthetic"),
                }],
                |_| panic!("inactive watcher spawned"),
            );
            state.active = true;
        }
        watcher.stop();
        let state = watcher.inner.lock().unwrap();
        assert!(!state.active);
        assert!(state.running.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn active_empty_workbench_starts_native_watch_after_first_directory_is_configured() {
        let (_temp, db, app, notes) = fixture();
        let mut state = WatcherState {
            active: true,
            running: None,
        };
        state.reconcile(collect_targets(&db, &app), |_| {
            panic!("empty workbench spawned")
        });
        assert!(state.active);
        assert!(state.running.is_none());
        crate::free_notes::set_directory(&db, &app, Some(notes.to_string_lossy().into_owned()))
            .unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        state.reconcile(collect_targets(&db, &app), |targets| {
            spawn_watcher(
                Box::new(move |event| {
                    let _ = tx.send(event);
                }),
                targets,
            )
        });
        assert!(state.running.is_some());
        // Retry a bounded number of writes while the OS notification handles
        // initialize. This tests real Win32 change delivery, not a fake thread.
        let mut event = None;
        for index in 0..10 {
            fs::write(notes.join(format!("probe-{index}.md")), b"synthetic").unwrap();
            if let Ok(received) = rx.recv_timeout(Duration::from_millis(600)) {
                event = Some(received);
                break;
            }
        }
        let event = event.expect("newly configured note directory was not watched");
        assert_eq!(event.scope, "free-notes");
        assert_eq!(event.folder_id, None);
        state.active = false;
        state.reconcile(Vec::new(), |_| panic!("inactive watcher spawned"));
        assert!(state.running.is_none());
    }
}
