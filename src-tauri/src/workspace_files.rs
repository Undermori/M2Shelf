//! Read-only project folders. No recursive indexing, source mutation, shell interpolation,
//! file URLs or external image decoder. Thumbnails use an isolated application cache.
use crate::{
    collection::Target,
    db::{AppResult, Database},
};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Cursor, Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{Condvar, Mutex},
    time::{Duration, Instant},
};

const MAX_FOLDERS: i64 = 128;
const MAX_ENTRIES: usize = 20_000;
const MAX_RECURSIVE_ENTRIES: usize = 5_000;
const MAX_RECURSIVE_DEPTH: usize = 8;
const MAX_IMAGE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PSD_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PDF_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PDF_RANGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES: usize = 128 * 1024;
static READS: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());
struct Permit;
impl Permit {
    fn acquire() -> AppResult<Self> {
        let count = READS.0.lock().map_err(|_| "WORKSPACE_READ_FAILED")?;
        let (mut count, wait) = READS
            .1
            .wait_timeout_while(count, Duration::from_secs(20), |n| *n >= 4)
            .map_err(|_| "WORKSPACE_READ_FAILED")?;
        if wait.timed_out() && *count >= 4 {
            return Err("WORKSPACE_LIMIT".into());
        }
        *count += 1;
        Ok(Self)
    }
}
impl Drop for Permit {
    fn drop(&mut self) {
        if let Ok(mut count) = READS.0.lock() {
            *count = count.saturating_sub(1);
            READS.1.notify_one();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFolder {
    pub id: i64,
    pub path: String,
    pub alias: String,
    pub note: String,
    pub target: Option<Target>,
    pub node_id: Option<i64>,
    pub created_at: String,
    pub pinned: bool,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub folder_id: i64,
    pub folder_alias: String,
    pub relative_path: String,
    pub parent_dir: String,
    pub file_name: String,
    pub extension: String,
    pub file_size: u64,
    pub modified_at: String,
    pub kind: String,
    pub can_open_default: bool,
    pub revision: String,
    pub starred: bool,
    pub note: String,
    pub tags: Vec<String>,
    pub meta_updated_at: Option<String>,
}

#[derive(Debug, Clone, Default)]
struct FileMetaRow {
    starred: bool,
    note: String,
    tags: Vec<String>,
    updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileMeta {
    pub folder_id: i64,
    pub relative_path: String,
    pub starred: bool,
    pub note: String,
    pub tags: Vec<String>,
    pub meta_updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTextPreview {
    pub text: String,
    pub encoding: String,
    pub total_bytes: u64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilePreviewInfo {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub psd: Option<crate::psd_preview::PsdInfo>,
    pub starred: bool,
    pub note: String,
    pub tags: Vec<String>,
    pub meta_updated_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceStarTarget {
    pub folder_id: i64,
    pub relative_path: String,
    pub expected_meta_updated_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDragItem {
    pub folder_id: i64,
    pub relative_path: String,
    pub revision: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceBreadcrumb {
    pub name: String,
    pub relative_path: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceListing {
    pub folder_id: i64,
    pub relative_dir: String,
    pub entries: Vec<WorkspaceEntry>,
    pub breadcrumbs: Vec<WorkspaceBreadcrumb>,
    pub total: usize,
    pub truncated: bool,
}

fn sql<T>(r: rusqlite::Result<T>) -> AppResult<T> {
    r.map_err(|_| "WORKSPACE_READ_FAILED".into())
}
fn target(node: Option<i64>, book: Option<i64>) -> Option<Target> {
    node.map(Target::Node).or_else(|| book.map(Target::Book))
}
fn validate_target(c: &Connection, t: Option<Target>) -> AppResult<()> {
    if let Some(t) = t {
        let node = crate::collection::validate(c, t)?;
        if matches!(t, Target::Node(_)) {
            crate::collection::validate_metadata_node(c, node)?;
        }
    }
    Ok(())
}
const PINNED_FOLDERS_KEY: &str = "workspace_pinned_folders";

pub(crate) fn read_pinned_ids(c: &Connection) -> Vec<i64> {
    let raw: Option<String> = c
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [PINNED_FOLDERS_KEY],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let Some(raw) = raw else {
        return Vec::new();
    };
    let parsed: Vec<i64> = serde_json::from_str(&raw).unwrap_or_default();
    let mut ids = Vec::with_capacity(parsed.len());
    for id in parsed {
        if id > 0 && !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

fn write_pinned_ids(c: &Connection, ids: &[i64]) -> AppResult<()> {
    if ids.is_empty() {
        sql(c.execute("DELETE FROM settings WHERE key=?1", [PINNED_FOLDERS_KEY]))?;
    } else {
        let encoded = serde_json::to_string(ids).map_err(|_| "WORKSPACE_READ_FAILED")?;
        sql(c.execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![PINNED_FOLDERS_KEY, encoded],
        ))?;
    }
    Ok(())
}

fn sort_folders_with_pins(
    mut rows: Vec<WorkspaceFolder>,
    pinned_ids: &[i64],
) -> Vec<WorkspaceFolder> {
    for f in &mut rows {
        f.pinned = pinned_ids.contains(&f.id);
    }
    rows.sort_by_key(|f| {
        pinned_ids
            .iter()
            .position(|&pid| pid == f.id)
            .map(|idx| (0_u8, idx))
            .unwrap_or((1_u8, usize::MAX))
    });
    rows
}

fn folder_row(r: &Row<'_>) -> rusqlite::Result<WorkspaceFolder> {
    Ok(WorkspaceFolder {
        id: r.get(0)?,
        path: r.get(1)?,
        alias: r.get(2)?,
        note: r.get(3)?,
        target: target(r.get(4)?, r.get(5)?),
        node_id: None,
        created_at: r.get(6)?,
        pinned: false,
    })
}
const FOLDERS: &str = "SELECT id,path,alias,note,node_id,book_id,created_at FROM workspace_folders";
fn visible_folder(c: &Connection, mut f: WorkspaceFolder) -> WorkspaceFolder {
    f.target = f.target.filter(|t| validate_target(c, Some(*t)).is_ok());
    f.node_id = f
        .target
        .and_then(|t| crate::collection::validate(c, t).ok());
    f
}
fn folder(c: &Connection, id: i64) -> AppResult<WorkspaceFolder> {
    let mut f = sql(c
        .query_row(&format!("{FOLDERS} WHERE id=?1"), [id], folder_row)
        .optional())?
    .ok_or("WORKSPACE_NOT_FOUND")?;
    f.pinned = read_pinned_ids(c).contains(&f.id);
    Ok(visible_folder(c, f))
}
fn folders_conn(c: &Connection) -> AppResult<Vec<WorkspaceFolder>> {
    let mut s = sql(c.prepare(&format!("{FOLDERS} ORDER BY created_at DESC,id DESC")))?;
    let result = sql(sql(s.query_map([], folder_row))?.collect::<rusqlite::Result<Vec<_>>>())?;
    let visible: Vec<WorkspaceFolder> = result.into_iter().map(|f| visible_folder(c, f)).collect();
    let pinned_ids = read_pinned_ids(c);
    Ok(sort_folders_with_pins(visible, &pinned_ids))
}
pub fn folders(db: &Database) -> AppResult<Vec<WorkspaceFolder>> {
    db.read_snapshot(folders_conn)
}
fn plain(path: &Path, directory: bool) -> AppResult<()> {
    crate::collection_backup::plain(path, directory).map_err(|_| "WORKSPACE_PATH".into())
}
fn sensitive(path: &Path) -> bool {
    path.components().any(|c| match c {
        Component::Normal(n) => matches!(
            n.to_string_lossy().to_lowercase().as_str(),
            "windows"
                | "program files"
                | "program files (x86)"
                | "programdata"
                | "appdata"
                | ".ssh"
                | ".aws"
                | ".azure"
                | ".gnupg"
                | ".codex"
                | ".git"
                | ".git-codex-local"
                | "system volume information"
                | "$recycle.bin"
                | "m2shelf-production-key"
        ),
        _ => false,
    })
}
fn safe_root(db: &Database, path: &Path) -> AppResult<PathBuf> {
    if !path.is_absolute()
        || path.as_os_str().len() > 32768
        || sensitive(path)
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        || path
            .components()
            .filter(|c| matches!(c, Component::Normal(_)))
            .count()
            < 1
    {
        return Err("WORKSPACE_PATH".into());
    }
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)|std::path::Prefix::VerbatimDisk(_)|std::path::Prefix::UNC(_,_)|std::path::Prefix::VerbatimUNC(_,_)))
    {
        return Err("WORKSPACE_PATH".into());
    }
    plain(path, true)?;
    let root = fs::canonicalize(path).map_err(|_| "WORKSPACE_PATH")?;
    if sensitive(&root) {
        return Err("WORKSPACE_PATH".into());
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        let root_name = crate::db::display_path(&root)
            .replace('/', "\\")
            .to_lowercase();
        let profile = profile.to_string_lossy().replace('/', "\\").to_lowercase();
        if profile == root_name
            || profile.starts_with(&(root_name.trim_end_matches('\\').to_owned() + "\\"))
        {
            return Err("WORKSPACE_PATH".into());
        }
    }
    if let Some(parent) = db.path().parent() {
        if let Ok(app) = fs::canonicalize(parent) {
            if root.starts_with(&app) || app.starts_with(&root) {
                return Err("WORKSPACE_PATH".into());
            }
        }
    }
    if overlaps_cover_cache(db, &root)? {
        return Err("WORKSPACE_PATH".into());
    }
    Ok(root)
}
pub(crate) fn overlaps_cover_cache(db: &Database, path: &Path) -> AppResult<bool> {
    let parent = db.path().parent().ok_or("WORKSPACE_PATH")?;
    let cache = db.poster_cache_root(&parent.join("cache/covers"))?;
    crate::cache::paths_overlap_checked(path, &cache).map_err(|_| "WORKSPACE_PATH".into())
}
fn relative_parts(relative: &str, allow_root: bool) -> AppResult<Vec<&str>> {
    if relative.is_empty() && allow_root {
        return Ok(Vec::new());
    }
    if relative.len() > 4096 || relative.contains(['\0', ':']) || Path::new(relative).is_absolute()
    {
        return Err("WORKSPACE_PATH".into());
    }
    let parts: Vec<_> = relative.split(['/', '\\']).collect();
    if parts
        .iter()
        .any(|p| p.is_empty() || *p == "." || *p == ".." || p.ends_with(['.', ' ']))
    {
        return Err("WORKSPACE_PATH".into());
    }
    Ok(parts)
}
fn safe_path(root: &Path, relative: &str, directory: bool) -> AppResult<PathBuf> {
    let mut path = root.to_path_buf();
    for part in relative_parts(relative, directory)? {
        // Validate each parent before touching its child, rather than discovering a
        // linked ancestor only after an outside target has already been inspected.
        plain(&path, true)?;
        path.push(part);
        if sensitive(&path) {
            return Err("WORKSPACE_PATH".into());
        }
    }
    if sensitive(&path) {
        return Err("WORKSPACE_PATH".into());
    }
    plain(&path, directory)?;
    let resolved = fs::canonicalize(&path).map_err(|_| "WORKSPACE_PATH")?;
    if !resolved.starts_with(root) {
        return Err("WORKSPACE_PATH".into());
    }
    Ok(resolved)
}
fn safe_any_path(root: &Path, relative: &str) -> AppResult<PathBuf> {
    let mut path = root.to_path_buf();
    for part in relative_parts(relative, true)? {
        plain(&path, true)?;
        path.push(part);
        if sensitive(&path) {
            return Err("WORKSPACE_PATH".into());
        }
    }
    let metadata = fs::symlink_metadata(&path).map_err(|_| "WORKSPACE_PATH")?;
    safe_path(root, relative, metadata.is_dir())
}
fn text_limit(s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max || s.len() > max * 4 || s.contains('\0') {
        Err("WORKSPACE_LIMIT".into())
    } else {
        Ok(())
    }
}
pub fn import(db: &Database, path: String) -> AppResult<WorkspaceFolder> {
    let root = safe_root(db, Path::new(&path))?;
    // Check this directory is readable without recursively visiting project contents.
    fs::read_dir(&root).map_err(|_| "WORKSPACE_READ_FAILED")?;
    let path = crate::db::display_path(&root);
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let existing: Option<i64> = sql(tx
        .query_row(
            "SELECT id FROM workspace_folders WHERE path=?1 COLLATE NOCASE",
            [&path],
            |r| r.get(0),
        )
        .optional())?;
    let id = if let Some(id) = existing {
        id
    } else {
        if sql(
            tx.query_row("SELECT count(*) FROM workspace_folders", [], |r| {
                r.get::<_, i64>(0)
            }),
        )? >= MAX_FOLDERS
        {
            return Err("WORKSPACE_LIMIT".into());
        }
        let alias: String = root
            .file_name()
            .ok_or("WORKSPACE_PATH")?
            .to_string_lossy()
            .chars()
            .take(240)
            .collect();
        sql(tx.execute(
            "INSERT INTO workspace_folders(path,alias) VALUES(?1,?2)",
            params![path, alias],
        ))?;
        tx.last_insert_rowid()
    };
    let result = folder(&tx, id)?;
    sql(tx.commit())?;
    Ok(result)
}
pub fn update(
    db: &Database,
    id: i64,
    alias: String,
    note: String,
    t: Option<Target>,
) -> AppResult<WorkspaceFolder> {
    let alias = alias.trim();
    text_limit(alias, 240)?;
    text_limit(&note, 10000)?;
    if alias.is_empty() {
        return Err("WORKSPACE_LIMIT".into());
    }
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    validate_target(&tx, t)?;
    let (node, book) = match t {
        Some(Target::Node(n)) => (Some(n), None),
        Some(Target::Book(b)) => (None, Some(b)),
        None => (None, None),
    };
    if sql(tx.execute(
        "UPDATE workspace_folders SET alias=?1,note=?2,node_id=?3,book_id=?4 WHERE id=?5",
        params![alias, note, node, book, id],
    ))? != 1
    {
        return Err("WORKSPACE_NOT_FOUND".into());
    }
    let result = folder(&tx, id)?;
    sql(tx.commit())?;
    Ok(result)
}
pub fn remove(db: &Database, id: i64) -> AppResult<()> {
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    if sql(tx.execute("DELETE FROM workspace_folders WHERE id=?1", [id]))? != 1 {
        return Err("WORKSPACE_NOT_FOUND".into());
    }
    let mut pinned_ids = read_pinned_ids(&tx);
    let before = pinned_ids.len();
    pinned_ids.retain(|&pid| pid != id);
    if pinned_ids.len() != before {
        write_pinned_ids(&tx, &pinned_ids)?;
    }
    sql(tx.commit())?;
    Ok(())
}
pub fn set_pinned(db: &Database, id: i64, pinned: bool) -> AppResult<Vec<WorkspaceFolder>> {
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let exists: bool = sql(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM workspace_folders WHERE id=?1)",
        [id],
        |r| r.get(0),
    ))?;
    if !exists {
        return Err("WORKSPACE_NOT_FOUND".into());
    }
    let mut existing_stmt = sql(tx.prepare("SELECT id FROM workspace_folders"))?;
    let existing: std::collections::HashSet<i64> =
        sql(sql(existing_stmt.query_map([], |r| r.get::<_, i64>(0)))?
            .collect::<rusqlite::Result<std::collections::HashSet<_>>>())?;
    drop(existing_stmt);
    let mut pinned_ids: Vec<i64> = read_pinned_ids(&tx)
        .into_iter()
        .filter(|pid| *pid != id && existing.contains(pid))
        .collect();
    if pinned {
        pinned_ids.insert(0, id);
    }
    write_pinned_ids(&tx, &pinned_ids)?;
    let list = folders_conn(&tx)?;
    sql(tx.commit())?;
    Ok(list)
}
fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn blocked(ext: &str) -> bool {
    matches!(
        ext,
        "" | "exe"
            | "msi"
            | "msp"
            | "mst"
            | "bat"
            | "cmd"
            | "ps1"
            | "msh"
            | "msh1"
            | "msh2"
            | "psm1"
            | "psd1"
            | "ps1xml"
            | "psc1"
            | "psc2"
            | "vbs"
            | "vbe"
            | "vb"
            | "vba"
            | "js"
            | "jse"
            | "ws"
            | "wsc"
            | "wsf"
            | "wsh"
            | "hta"
            | "chm"
            | "php"
            | "lua"
            | "ahk"
            | "au3"
            | "scr"
            | "com"
            | "pif"
            | "reg"
            | "lnk"
            | "cpl"
            | "msc"
            | "inf"
            | "ins"
            | "isp"
            | "scf"
            | "sct"
            | "url"
            | "website"
            | "application"
            | "appref-ms"
            | "appx"
            | "appxbundle"
            | "msix"
            | "msixbundle"
            | "msu"
            | "diagcab"
            | "settingcontent-ms"
            | "search-ms"
            | "searchconnector-ms"
            | "library-ms"
            | "gadget"
            | "jar"
            | "py"
            | "pyw"
            | "pyc"
            | "pyo"
            | "rb"
            | "pl"
            | "sh"
            | "bash"
            | "zsh"
            | "fish"
            | "command"
            | "workflow"
            | "webloc"
            | "desktop"
            | "run"
            | "bin"
            | "dll"
            | "ocx"
    )
}
fn kind(ext: &str, directory: bool) -> &'static str {
    if directory {
        return "FOLDER";
    }
    match ext {
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "avif" => "IMAGE",
        "psd" | "psb" => "PSD",
        "doc" | "docx" | "odt" | "rtf" | "txt" | "md" | "markdown" | "pdf" | "xls" | "xlsx"
        | "ods" | "ppt" | "pptx" | "odp" | "csv" => "DOCUMENT",
        "ass" | "ssa" | "srt" | "vtt" | "sub" | "idx" => "SUBTITLE",
        "mp3" | "flac" | "wav" | "ogg" | "m4a" | "aac" | "opus" | "aiff" | "ape" | "alac"
        | "wma" => "AUDIO",
        "mp4" | "mkv" | "avi" | "mov" | "m4v" | "webm" | "ts" | "m2ts" | "wmv" => "VIDEO",
        "ai" | "eps" | "indd" | "aep" | "aepx" | "prproj" | "drp" | "blend" | "c4d" | "sketch"
        | "fig" | "xcf" | "kra" | "aup3" | "sesx" | "veg" | "sln" | "csproj" => "PROJECT",
        "zip" | "7z" | "rar" | "tar" | "gz" | "bz2" | "xz" => "ARCHIVE",
        _ => "OTHER",
    }
}
fn revision(meta: &fs::Metadata) -> String {
    let mut h = Sha256::new();
    h.update(meta.len().to_le_bytes());
    h.update(crate::comics::modified(meta));
    if let Ok(created) = meta.created() {
        h.update(format!("{created:?}"));
    }
    format!("{:x}", h.finalize())
}
fn registered_root(db: &Database, id: i64) -> AppResult<(WorkspaceFolder, PathBuf)> {
    let f = folder(&db.connect()?, id)?;
    let root = safe_root(db, Path::new(&f.path))?;
    Ok((f, root))
}
fn load_folder_meta(c: &Connection, folder_id: i64) -> AppResult<HashMap<String, FileMetaRow>> {
    let mut stmt = sql(c.prepare(
        "SELECT lower(relative_path), starred, note, tags, updated_at FROM workspace_file_meta WHERE folder_id=?1",
    ))?;
    let rows = sql(stmt.query_map([folder_id], |r| {
        let key: String = r.get(0)?;
        let starred: i64 = r.get(1)?;
        let note: String = r.get(2)?;
        let tags_raw: String = r.get(3)?;
        let updated_at: Option<String> = r.get(4)?;
        let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
        Ok((
            key,
            FileMetaRow {
                starred: starred != 0,
                note,
                tags,
                updated_at,
            },
        ))
    }))?;
    let mut map = HashMap::new();
    for row in rows {
        let (k, v) = sql(row)?;
        map.insert(k, v);
    }
    Ok(map)
}

fn load_single_meta(c: &Connection, folder_id: i64, relative: &str) -> AppResult<FileMetaRow> {
    let row = sql(c
        .query_row(
            "SELECT starred, note, tags, updated_at FROM workspace_file_meta WHERE folder_id=?1 AND relative_path=?2 COLLATE NOCASE",
            params![folder_id, relative],
            |r| {
                let starred: i64 = r.get(0)?;
                let note: String = r.get(1)?;
                let tags_raw: String = r.get(2)?;
                let updated_at: Option<String> = r.get(3)?;
                Ok(FileMetaRow {
                    starred: starred != 0,
                    note,
                    tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                    updated_at,
                })
            },
        )
        .optional())?;
    Ok(row.unwrap_or_default())
}

fn clean_file_tags(tags: Vec<String>) -> AppResult<Vec<String>> {
    let mut out = Vec::new();
    let mut total_chars = 0usize;
    for raw in tags {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let len = trimmed.chars().count();
        if len > 60 || trimmed.contains('\0') {
            return Err("WORKSPACE_LIMIT".into());
        }
        if !out
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(trimmed))
        {
            total_chars += len;
            if out.len() >= 20 || total_chars > 800 {
                return Err("WORKSPACE_LIMIT".into());
            }
            out.push(trimmed.to_string());
        }
    }
    Ok(out)
}

fn next_meta_stamp(previous: Option<&str>) -> String {
    let mut now = chrono::Utc::now();
    let candidate = now.to_rfc3339_opts(chrono::SecondsFormat::Nanos, true);
    if previous == Some(candidate.as_str()) {
        now += chrono::Duration::nanoseconds(1);
        return now.to_rfc3339_opts(chrono::SecondsFormat::Nanos, true);
    }
    candidate
}

pub fn update_file_meta(
    db: &Database,
    folder_id: i64,
    relative_path: String,
    starred: bool,
    note: String,
    tags: Vec<String>,
    expected_meta_updated_at: Option<String>,
) -> AppResult<WorkspaceFileMeta> {
    let (_, root) = registered_root(db, folder_id)?;
    let normalized = relative_parts(&relative_path, false)?.join("/");
    let _ = safe_any_path(&root, &normalized)?;
    text_limit(&note, 4000)?;
    let cleaned_tags = clean_file_tags(tags)?;
    let tags_json = serde_json::to_string(&cleaned_tags).map_err(|_| "WORKSPACE_LIMIT")?;
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let existing = load_single_meta(&tx, folder_id, &normalized)?;
    if let Some(ref expected) = expected_meta_updated_at {
        if existing.updated_at.as_deref().unwrap_or("") != expected.as_str() {
            return Err("WORKSPACE_META_CONFLICT".into());
        }
    }
    let meta_updated_at = if !starred && note.trim().is_empty() && cleaned_tags.is_empty() {
        sql(tx.execute(
            "DELETE FROM workspace_file_meta WHERE folder_id=?1 AND relative_path=?2 COLLATE NOCASE",
            params![folder_id, normalized],
        ))?;
        None
    } else {
        let stamp = next_meta_stamp(existing.updated_at.as_deref());
        sql(tx.execute(
            "INSERT INTO workspace_file_meta(folder_id, relative_path, starred, note, tags, updated_at)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(folder_id, relative_path) DO UPDATE SET
               starred=excluded.starred,
               note=excluded.note,
               tags=excluded.tags,
               updated_at=excluded.updated_at",
            params![folder_id, normalized, i64::from(starred), note, tags_json, stamp],
        ))?;
        Some(stamp)
    };
    sql(tx.commit())?;
    Ok(WorkspaceFileMeta {
        folder_id,
        relative_path: normalized,
        starred,
        note,
        tags: cleaned_tags,
        meta_updated_at,
    })
}

pub fn batch_update_starred(
    db: &Database,
    items: Vec<WorkspaceStarTarget>,
    starred: bool,
) -> AppResult<Vec<WorkspaceFileMeta>> {
    if items.len() > 200 {
        return Err("WORKSPACE_LIMIT".into());
    }
    if items.is_empty() {
        return Ok(Vec::new());
    }
    let mut c = db.connect()?;
    let tx = sql(c.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let mut root_cache: HashMap<i64, PathBuf> = HashMap::new();
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let root = if let Some(cached) = root_cache.get(&item.folder_id) {
            cached.clone()
        } else {
            let f = folder(&tx, item.folder_id)?;
            let r = safe_root(db, Path::new(&f.path))?;
            root_cache.insert(item.folder_id, r.clone());
            r
        };
        let normalized = relative_parts(&item.relative_path, false)?.join("/");
        let _ = safe_any_path(&root, &normalized)?;
        let existing = load_single_meta(&tx, item.folder_id, &normalized)?;
        if let Some(ref expected) = item.expected_meta_updated_at {
            if existing.updated_at.as_deref().unwrap_or("") != expected.as_str() {
                return Err("WORKSPACE_META_CONFLICT".into());
            }
        }
        let tags_json = serde_json::to_string(&existing.tags).map_err(|_| "WORKSPACE_LIMIT")?;
        let meta_updated_at = if !starred
            && existing.note.trim().is_empty()
            && existing.tags.is_empty()
        {
            sql(tx.execute(
                "DELETE FROM workspace_file_meta WHERE folder_id=?1 AND relative_path=?2 COLLATE NOCASE",
                params![item.folder_id, normalized],
            ))?;
            None
        } else {
            let stamp = next_meta_stamp(existing.updated_at.as_deref());
            sql(tx.execute(
                "INSERT INTO workspace_file_meta(folder_id, relative_path, starred, note, tags, updated_at)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(folder_id, relative_path) DO UPDATE SET
                   starred=excluded.starred,
                   note=excluded.note,
                   tags=excluded.tags,
                   updated_at=excluded.updated_at",
                params![item.folder_id, normalized, i64::from(starred), existing.note, tags_json, stamp],
            ))?;
            Some(stamp)
        };
        out.push(WorkspaceFileMeta {
            folder_id: item.folder_id,
            relative_path: normalized,
            starred,
            note: existing.note,
            tags: existing.tags,
            meta_updated_at,
        });
    }
    sql(tx.commit())?;
    Ok(out)
}

fn sort_entries(entries: &mut [WorkspaceEntry], sort: &str, descending: bool) {
    entries.sort_by(|a, b| {
        let folder_order = (b.kind == "FOLDER").cmp(&(a.kind == "FOLDER"));
        if !folder_order.is_eq() {
            return folder_order;
        }
        // In TYPE sort, PSD stays ahead of other file types and .psd stays before .psb in both directions.
        if sort == "TYPE" {
            let psd_order = (b.kind == "PSD").cmp(&(a.kind == "PSD"));
            if !psd_order.is_eq() {
                return psd_order;
            }
            if a.kind == "PSD" && b.kind == "PSD" {
                let ext_order = (a.extension != "psd").cmp(&(b.extension != "psd"));
                if !ext_order.is_eq() {
                    return ext_order;
                }
            }
        }
        let order = match sort {
            "TYPE" => a
                .kind
                .cmp(&b.kind)
                .then_with(|| a.extension.cmp(&b.extension)),
            "SIZE" => a.file_size.cmp(&b.file_size),
            "MODIFIED" => a.modified_at.cmp(&b.modified_at),
            _ => crate::db::natural_cmp(&a.file_name, &b.file_name),
        }
        .then_with(|| crate::db::natural_cmp(&a.file_name, &b.file_name))
        .then_with(|| a.relative_path.cmp(&b.relative_path));
        if descending {
            order.reverse()
        } else {
            order
        }
    });
}

#[cfg(test)]
pub fn list(
    db: &Database,
    id: i64,
    relative: String,
    sort: String,
    descending: bool,
) -> AppResult<WorkspaceListing> {
    list_with_options(db, id, relative, sort, descending, false)
}

pub fn list_with_options(
    db: &Database,
    id: i64,
    relative: String,
    sort: String,
    descending: bool,
    recursive: bool,
) -> AppResult<WorkspaceListing> {
    if !matches!(sort.as_str(), "NAME" | "TYPE" | "SIZE" | "MODIFIED") {
        return Err("WORKSPACE_LIMIT".into());
    }
    let (f, root) = registered_root(db, id)?;
    let meta_map = db.read_snapshot(|c| load_folder_meta(c, id))?;
    let parts = relative_parts(&relative, true)?;
    let dir = safe_path(&root, &relative, true)?;
    let relative = parts.join("/");
    let mut breadcrumbs = vec![WorkspaceBreadcrumb {
        name: f.alias.clone(),
        relative_path: String::new(),
    }];
    let mut current = String::new();
    for part in parts {
        if !current.is_empty() {
            current.push('/');
        }
        current.push_str(part);
        breadcrumbs.push(WorkspaceBreadcrumb {
            name: part.into(),
            relative_path: current.clone(),
        });
    }
    let start = Instant::now();
    let mut entries = Vec::new();
    let mut truncated = false;

    if !recursive {
        for (n, e) in fs::read_dir(&dir)
            .map_err(|_| "WORKSPACE_READ_FAILED")?
            .enumerate()
        {
            if n >= MAX_ENTRIES || start.elapsed() > Duration::from_secs(15) {
                return Err("WORKSPACE_LIMIT".into());
            }
            let e = e.map_err(|_| "WORKSPACE_READ_FAILED")?;
            let path = e.path();
            let meta = fs::symlink_metadata(&path).map_err(|_| "WORKSPACE_READ_FAILED")?;
            if sensitive(&path) || plain(&path, meta.is_dir()).is_err() {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let relative_path = if relative.is_empty() {
                name.clone()
            } else {
                format!("{relative}/{name}")
            };
            // Reparse points and platform-special filename spellings are not actionable entries.
            if relative_parts(&relative_path, false).is_err() {
                continue;
            }
            let ext = if meta.is_dir() {
                String::new()
            } else {
                extension(&path)
            };
            let custom = meta_map
                .get(&relative_path.to_lowercase())
                .cloned()
                .unwrap_or_default();
            entries.push(WorkspaceEntry {
                folder_id: id,
                folder_alias: f.alias.clone(),
                relative_path,
                parent_dir: relative.clone(),
                file_name: name,
                file_size: if meta.is_dir() { 0 } else { meta.len() },
                modified_at: crate::comics::modified(&meta),
                kind: kind(&ext, meta.is_dir()).into(),
                can_open_default: meta.is_file() && !blocked(&ext),
                revision: revision(&meta),
                extension: ext,
                starred: custom.starred,
                note: custom.note,
                tags: custom.tags,
                meta_updated_at: custom.updated_at,
            });
        }
    } else {
        let mut stack: Vec<(PathBuf, String, usize)> = vec![(dir.clone(), relative.clone(), 0)];
        let mut visited = 0usize;
        while let Some((cur_dir, cur_rel, depth)) = stack.pop() {
            if start.elapsed() > Duration::from_secs(8)
                || entries.len() >= MAX_RECURSIVE_ENTRIES
                || visited >= MAX_ENTRIES
            {
                truncated = true;
                break;
            }
            let Ok(read_dir) = fs::read_dir(&cur_dir) else {
                continue;
            };
            for e in read_dir.flatten() {
                visited += 1;
                if entries.len() >= MAX_RECURSIVE_ENTRIES || visited >= MAX_ENTRIES {
                    truncated = true;
                    break;
                }
                let path = e.path();
                let Ok(meta) = fs::symlink_metadata(&path) else {
                    continue;
                };
                if sensitive(&path) || plain(&path, meta.is_dir()).is_err() {
                    continue;
                }
                let name = e.file_name().to_string_lossy().into_owned();
                let relative_path = if cur_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{cur_rel}/{name}")
                };
                if relative_parts(&relative_path, false).is_err() {
                    continue;
                }
                if meta.is_dir() {
                    if depth < MAX_RECURSIVE_DEPTH {
                        stack.push((path, relative_path, depth + 1));
                    }
                    continue;
                }
                let ext = extension(&path);
                let custom = meta_map
                    .get(&relative_path.to_lowercase())
                    .cloned()
                    .unwrap_or_default();
                entries.push(WorkspaceEntry {
                    folder_id: id,
                    folder_alias: f.alias.clone(),
                    relative_path,
                    parent_dir: cur_rel.clone(),
                    file_name: name,
                    file_size: meta.len(),
                    modified_at: crate::comics::modified(&meta),
                    kind: kind(&ext, false).into(),
                    can_open_default: !blocked(&ext),
                    revision: revision(&meta),
                    extension: ext,
                    starred: custom.starred,
                    note: custom.note,
                    tags: custom.tags,
                    meta_updated_at: custom.updated_at,
                });
            }
        }
    }

    if registered_root(db, id)?.1 != root || safe_path(&root, &relative, true)? != dir {
        return Err("WORKSPACE_CHANGED".into());
    }
    sort_entries(&mut entries, &sort, descending);
    Ok(WorkspaceListing {
        folder_id: id,
        relative_dir: relative,
        total: entries.len(),
        entries,
        breadcrumbs,
        truncated,
    })
}

pub fn list_virtual(
    db: &Database,
    mode: String,
    query: String,
    sort: String,
    descending: bool,
) -> AppResult<Vec<WorkspaceEntry>> {
    if !matches!(mode.as_str(), "STARRED" | "RECENT_PROJECTS" | "SEARCH") {
        return Err("WORKSPACE_LIMIT".into());
    }
    let needle = query.trim().to_lowercase();
    let all_folders = folders(db)?;
    let mut out = Vec::new();
    let start = Instant::now();

    if mode == "STARRED" {
        let rows: Vec<(i64, String, FileMetaRow)> = db.read_snapshot(|c| {
            let mut stmt = sql(c.prepare(
                "SELECT folder_id, relative_path, starred, note, tags, updated_at FROM workspace_file_meta WHERE starred=1 ORDER BY updated_at DESC LIMIT 500",
            ))?;
            let mapped = sql(stmt.query_map([], |r| {
                let tags_raw: String = r.get(4)?;
                let updated_at: Option<String> = r.get(5)?;
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    FileMetaRow {
                        starred: r.get::<_, i64>(2)? != 0,
                        note: r.get(3)?,
                        tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                        updated_at,
                    },
                ))
            }))?;
            sql(mapped.collect::<rusqlite::Result<Vec<_>>>())
        })?;
        let folder_map: HashMap<i64, WorkspaceFolder> =
            all_folders.into_iter().map(|f| (f.id, f)).collect();
        for (fid, rel, custom) in rows {
            let Some(f) = folder_map.get(&fid) else {
                continue;
            };
            let Ok(root) = safe_root(db, Path::new(&f.path)) else {
                continue;
            };
            let Ok(path) = safe_any_path(&root, &rel) else {
                continue;
            };
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if sensitive(&path) || plain(&path, meta.is_dir()).is_err() {
                continue;
            }
            let file_name = path
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| rel.clone());
            let parent_dir = rel
                .rsplit_once('/')
                .map(|(p, _)| p.to_string())
                .unwrap_or_default();
            if !needle.is_empty()
                && !file_name.to_lowercase().contains(&needle)
                && !custom.note.to_lowercase().contains(&needle)
                && !custom
                    .tags
                    .iter()
                    .any(|t| t.to_lowercase().contains(&needle))
                && !f.alias.to_lowercase().contains(&needle)
            {
                continue;
            }
            let ext = if meta.is_dir() {
                String::new()
            } else {
                extension(&path)
            };
            out.push(WorkspaceEntry {
                folder_id: fid,
                folder_alias: f.alias.clone(),
                relative_path: rel,
                parent_dir,
                file_name,
                file_size: if meta.is_dir() { 0 } else { meta.len() },
                modified_at: crate::comics::modified(&meta),
                kind: kind(&ext, meta.is_dir()).into(),
                can_open_default: meta.is_file() && !blocked(&ext),
                revision: revision(&meta),
                extension: ext,
                starred: custom.starred,
                note: custom.note,
                tags: custom.tags,
                meta_updated_at: custom.updated_at,
            });
        }
        sort_entries(&mut out, &sort, descending);
        return Ok(out);
    }

    // RECENT_PROJECTS or global SEARCH across all registered workspace folders with per-folder fair budget
    let folder_count = all_folders.len().max(1);
    let per_folder_limit = (400usize / folder_count).clamp(40, 200);
    for f in all_folders {
        if start.elapsed() > Duration::from_secs(6) {
            break;
        }
        let Ok(listing) = list_with_options(db, f.id, String::new(), "MODIFIED".into(), true, true)
        else {
            continue;
        };
        let mut picked = 0usize;
        for entry in listing.entries {
            if mode == "RECENT_PROJECTS"
                && !matches!(entry.kind.as_str(), "PSD" | "PROJECT" | "IMAGE")
            {
                continue;
            }
            if !needle.is_empty()
                && !entry.file_name.to_lowercase().contains(&needle)
                && !entry.parent_dir.to_lowercase().contains(&needle)
                && !entry.note.to_lowercase().contains(&needle)
                && !entry
                    .tags
                    .iter()
                    .any(|t| t.to_lowercase().contains(&needle))
                && !entry.folder_alias.to_lowercase().contains(&needle)
            {
                continue;
            }
            out.push(entry);
            picked += 1;
            if picked >= per_folder_limit {
                break;
            }
        }
    }
    if mode == "RECENT_PROJECTS" {
        sort_entries(&mut out, "MODIFIED", true);
        out.truncate(120);
    } else {
        sort_entries(&mut out, &sort, descending);
        out.truncate(200);
    }
    Ok(out)
}
struct CheckedSource {
    root: PathBuf,
    path: PathBuf,
    metadata: fs::Metadata,
    file: fs::File,
}
fn source(
    db: &Database,
    id: i64,
    relative: &str,
    expected: Option<&str>,
) -> AppResult<CheckedSource> {
    let (_, root) = registered_root(db, id)?;
    let path = safe_path(&root, relative, false)?;
    let metadata = fs::metadata(&path).map_err(|_| "WORKSPACE_PATH")?;
    if expected.is_some_and(|expected| expected != revision(&metadata)) {
        return Err("WORKSPACE_CHANGED".into());
    }
    let file = crate::comic_reader::checked_file(
        &path,
        &root,
        metadata.len(),
        &crate::comics::modified(&metadata),
    )
    .map_err(|_| "WORKSPACE_CHANGED")?;
    Ok(CheckedSource {
        root,
        path,
        metadata,
        file,
    })
}
pub(crate) fn open_checked_file(
    db: &Database,
    id: i64,
    relative: &str,
) -> AppResult<(fs::File, PathBuf, PathBuf, u64, String)> {
    let s = source(db, id, relative, None)?;
    let size = s.metadata.len();
    let ext = extension(&s.path);
    Ok((s.file, s.path, s.root, size, ext))
}
fn recheck(db: &Database, id: i64, relative: &str, s: &CheckedSource) -> AppResult<()> {
    if registered_root(db, id)?.1 != s.root || safe_path(&s.root, relative, false)? != s.path {
        return Err("WORKSPACE_CHANGED".into());
    }
    crate::comic_reader::validate_file_handle(
        &s.file,
        &s.path,
        &s.root,
        s.metadata.len(),
        &crate::comics::modified(&s.metadata),
    )
    .map_err(|_| "WORKSPACE_CHANGED".into())
}
pub fn thumbnail(db: &Database, id: i64, relative: String, expected: String) -> AppResult<Vec<u8>> {
    let _permit = Permit::acquire()?;
    let mut s = source(db, id, &relative, Some(&expected))?;
    let file_kind = kind(&extension(&s.path), false);
    if file_kind == "PSD" {
        if s.metadata.len() == 0 || s.metadata.len() > MAX_PSD_BYTES {
            return Err("WORKSPACE_LIMIT".into());
        }
        let mut header_sig = [0u8; 4];
        s.file
            .read_exact(&mut header_sig)
            .map_err(|_| "WORKSPACE_FORMAT")?;
        if &header_sig != b"8BPS" {
            return Err("WORKSPACE_FORMAT".into());
        }
        recheck(db, id, &relative, &s)?;
        let cache = crate::workbench_cache::Cache::open(db).ok();
        let cache_key = crate::workbench_cache::key(
            "workspace-psd",
            &format!("{id}:{}", s.path.display()),
            &expected,
        );
        if let Some(output) = cache.as_ref().and_then(|cache| cache.get(&cache_key)) {
            recheck(db, id, &relative, &s)?;
            return Ok(output);
        }
        let (decoded, _) =
            crate::psd_preview::decode_preview(&mut s.file, s.metadata.len(), false)?;
        let output = crate::workbench_cache::encode(decoded).map_err(|_| "WORKSPACE_FORMAT")?;
        recheck(db, id, &relative, &s)?;
        if let Some(cache) = cache {
            let _ = cache.put(&cache_key, &output);
        }
        return Ok(output);
    }
    if file_kind == "VIDEO" {
        if s.metadata.len() == 0 {
            return Err("WORKSPACE_LIMIT".into());
        }
        recheck(db, id, &relative, &s)?;
        let cache = crate::workbench_cache::Cache::open(db).ok();
        let cache_key = crate::workbench_cache::key(
            "workspace-video",
            &format!("{id}:{}", s.path.display()),
            &expected,
        );
        if let Some(output) = cache.as_ref().and_then(|cache| cache.get(&cache_key)) {
            recheck(db, id, &relative, &s)?;
            return Ok(output);
        }
        let display = crate::db::display_path(&s.path);
        let decoded = crate::video_preview::extract_thumbnail(Path::new(&display), 512)?;
        let output = crate::workbench_cache::encode(decoded).map_err(|_| "WORKSPACE_FORMAT")?;
        recheck(db, id, &relative, &s)?;
        if let Some(cache) = cache {
            let _ = cache.put(&cache_key, &output);
        }
        return Ok(output);
    }
    if file_kind != "IMAGE" {
        return Err("WORKSPACE_FORMAT".into());
    }
    if s.metadata.len() == 0 || s.metadata.len() > MAX_IMAGE_BYTES {
        return Err("WORKSPACE_LIMIT".into());
    }
    // Validate a bounded signature/header and the current opened source even on cache hits.
    let mut bytes = Vec::new();
    s.file
        .by_ref()
        .take(256 * 1024)
        .read_to_end(&mut bytes)
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    recheck(db, id, &relative, &s)?;
    let cache = crate::workbench_cache::Cache::open(db).ok();
    let cache_key = crate::workbench_cache::key(
        "workspace",
        &format!("{id}:{}", s.path.display()),
        &format!("{expected}:{:x}", Sha256::digest(&bytes)),
    );
    if crate::screenshot_gallery::dimensions(&bytes).is_ok() {
        if let Some(output) = cache.as_ref().and_then(|cache| cache.get(&cache_key)) {
            recheck(db, id, &relative, &s)?;
            return Ok(output);
        }
    }
    s.file
        .by_ref()
        .take(MAX_IMAGE_BYTES + 1 - bytes.len() as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    if bytes.len() as u64 != s.metadata.len() {
        return Err("WORKSPACE_CHANGED".into());
    }
    recheck(db, id, &relative, &s)?;
    let (mime, _, _) = crate::screenshot_gallery::dimensions(&bytes).map_err(|e| {
        if e == "SCREENSHOT_LIMIT" {
            "WORKSPACE_LIMIT"
        } else {
            "WORKSPACE_FORMAT"
        }
    })?;
    let output = if mime == "image/avif" {
        // The configured image crate has no AVIF decoder. The same bounded binary and
        // all-ispe validation as the gallery lets the WebView decode its supported AVIF.
        bytes
    } else {
        let mut reader = image::ImageReader::new(Cursor::new(&bytes))
            .with_guessed_format()
            .map_err(|_| "WORKSPACE_FORMAT")?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(96 * 1024 * 1024);
        limits.max_image_width = Some(32768);
        limits.max_image_height = Some(32768);
        reader.limits(limits);
        let decoded = reader.decode().map_err(|_| "WORKSPACE_FORMAT")?;
        crate::workbench_cache::encode(decoded).map_err(|_| "WORKSPACE_FORMAT")?
    };
    recheck(db, id, &relative, &s)?;
    if let Some(cache) = cache {
        let _ = cache.put(&cache_key, &output);
    }
    Ok(output)
}

fn encode_preview_raster(img: image::DynamicImage) -> AppResult<Vec<u8>> {
    use image::{codecs::jpeg::JpegEncoder, codecs::png::PngEncoder, ImageEncoder};
    let img = if img.width().max(img.height()) > 2560 {
        img.resize(2560, 2560, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let mut out = Vec::new();
    if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        PngEncoder::new_with_quality(
            &mut out,
            image::codecs::png::CompressionType::Fast,
            image::codecs::png::FilterType::Sub,
        )
        .write_image(
            rgba.as_raw(),
            rgba.width(),
            rgba.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|_| "WORKSPACE_FORMAT")?;
    } else {
        let rgb = img.to_rgb8();
        JpegEncoder::new_with_quality(&mut out, 92)
            .encode(
                rgb.as_raw(),
                rgb.width(),
                rgb.height(),
                image::ExtendedColorType::Rgb8,
            )
            .map_err(|_| "WORKSPACE_FORMAT")?;
    }
    Ok(out)
}

pub fn preview_image(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
) -> AppResult<Vec<u8>> {
    let _permit = Permit::acquire()?;
    let mut s = source(db, id, &relative, Some(&expected))?;
    let file_kind = kind(&extension(&s.path), false);
    if file_kind == "PSD" {
        if s.metadata.len() == 0 || s.metadata.len() > MAX_PSD_BYTES {
            return Err("WORKSPACE_LIMIT".into());
        }
        let (decoded, _) = crate::psd_preview::decode_preview(&mut s.file, s.metadata.len(), true)?;
        recheck(db, id, &relative, &s)?;
        return encode_preview_raster(decoded);
    }
    if file_kind == "VIDEO" {
        if s.metadata.len() == 0 {
            return Err("WORKSPACE_LIMIT".into());
        }
        recheck(db, id, &relative, &s)?;
        let display = crate::db::display_path(&s.path);
        let decoded = crate::video_preview::extract_thumbnail(Path::new(&display), 1280)?;
        recheck(db, id, &relative, &s)?;
        return encode_preview_raster(decoded);
    }
    if file_kind != "IMAGE" {
        return Err("WORKSPACE_FORMAT".into());
    }
    if s.metadata.len() == 0 || s.metadata.len() > MAX_IMAGE_BYTES {
        return Err("WORKSPACE_LIMIT".into());
    }
    let mut bytes = Vec::new();
    s.file
        .by_ref()
        .take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    if bytes.len() as u64 != s.metadata.len() {
        return Err("WORKSPACE_CHANGED".into());
    }
    recheck(db, id, &relative, &s)?;
    let _ = crate::screenshot_gallery::dimensions(&bytes).map_err(|e| {
        if e == "SCREENSHOT_LIMIT" {
            "WORKSPACE_LIMIT"
        } else {
            "WORKSPACE_FORMAT"
        }
    })?;
    Ok(bytes)
}

pub fn inspect_file(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
) -> AppResult<WorkspaceFilePreviewInfo> {
    let _permit = Permit::acquire()?;
    let mut s = source(db, id, &relative, Some(&expected))?;
    let normalized = relative_parts(&relative, false)?.join("/");
    let meta = db.read_snapshot(|c| load_single_meta(c, id, &normalized))?;
    let file_kind = kind(&extension(&s.path), false);
    let mut width = None;
    let mut height = None;
    let mut psd = None;
    if file_kind == "PSD" {
        if let Ok(info) = crate::psd_preview::inspect(&mut s.file) {
            width = Some(info.width);
            height = Some(info.height);
            psd = Some(info);
        }
    } else if file_kind == "IMAGE" && s.metadata.len() <= MAX_IMAGE_BYTES {
        let mut head = Vec::new();
        if s.file
            .by_ref()
            .take(256 * 1024)
            .read_to_end(&mut head)
            .is_ok()
        {
            if let Ok((_, w, h)) = crate::screenshot_gallery::dimensions(&head) {
                width = Some(w);
                height = Some(h);
            }
        }
    }
    recheck(db, id, &relative, &s)?;
    Ok(WorkspaceFilePreviewInfo {
        width,
        height,
        psd,
        starred: meta.starred,
        note: meta.note,
        tags: meta.tags,
        meta_updated_at: meta.updated_at,
    })
}

fn is_text_previewable(ext: &str) -> bool {
    matches!(
        ext,
        "txt"
            | "md"
            | "markdown"
            | "ass"
            | "ssa"
            | "srt"
            | "vtt"
            | "csv"
            | "tsv"
            | "json"
            | "xml"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "cfg"
            | "conf"
            | "log"
            | "nfo"
            | "css"
            | "html"
            | "htm"
            | "svg"
            | "js"
            | "ts"
            | "tsx"
            | "jsx"
            | "rs"
            | "py"
            | "c"
            | "cpp"
            | "h"
            | "hpp"
            | "java"
            | "go"
            | "sql"
            | "sh"
            | "ps1"
            | "bat"
            | "cmd"
            | "rtf"
    )
}

pub fn read_text_preview(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
) -> AppResult<WorkspaceTextPreview> {
    let _permit = Permit::acquire()?;
    let mut s = source(db, id, &relative, Some(&expected))?;
    let ext = extension(&s.path);
    if !is_text_previewable(&ext) {
        return Err("WORKSPACE_FORMAT".into());
    }
    let total_bytes = s.metadata.len();
    let mut raw = Vec::new();
    s.file
        .by_ref()
        .take(MAX_TEXT_PREVIEW_BYTES as u64)
        .read_to_end(&mut raw)
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    recheck(db, id, &relative, &s)?;
    let truncated = (raw.len() as u64) < total_bytes;
    let (text, encoding) = if raw.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (
            String::from_utf8_lossy(&raw[3..]).into_owned(),
            "UTF-8".to_string(),
        )
    } else if raw.starts_with(&[0xFF, 0xFE]) {
        let (cow, _) = encoding_rs::UTF_16LE.decode_without_bom_handling(&raw[2..]);
        (cow.into_owned(), "UTF-16LE".to_string())
    } else if raw.starts_with(&[0xFE, 0xFF]) {
        let (cow, _) = encoding_rs::UTF_16BE.decode_without_bom_handling(&raw[2..]);
        (cow.into_owned(), "UTF-16BE".to_string())
    } else if let Ok(valid) = std::str::from_utf8(&raw) {
        (valid.to_string(), "UTF-8".to_string())
    } else {
        // Fallback through GB18030 -> Shift_JIS -> UTF-8 lossy
        let (gb, _, gb_bad) = encoding_rs::GB18030.decode(&raw);
        if !gb_bad {
            (gb.into_owned(), "GB18030".to_string())
        } else {
            let (sjis, _, sjis_bad) = encoding_rs::SHIFT_JIS.decode(&raw);
            if !sjis_bad {
                (sjis.into_owned(), "Shift_JIS".to_string())
            } else {
                (
                    String::from_utf8_lossy(&raw).into_owned(),
                    "UTF-8".to_string(),
                )
            }
        }
    };
    Ok(WorkspaceTextPreview {
        text: text.replace('\0', ""),
        encoding,
        total_bytes,
        truncated,
    })
}

pub fn read_pdf_range(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
    begin: u64,
    end: u64,
) -> AppResult<Vec<u8>> {
    let _permit = Permit::acquire()?;
    let mut s = source(db, id, &relative, Some(&expected))?;
    if extension(&s.path) != "pdf" {
        return Err("WORKSPACE_FORMAT".into());
    }
    let total = s.metadata.len();
    if total == 0 || total > MAX_PDF_BYTES {
        return Err("WORKSPACE_LIMIT".into());
    }
    let mut magic = [0u8; 5];
    s.file
        .read_exact(&mut magic)
        .map_err(|_| "WORKSPACE_FORMAT")?;
    if &magic != b"%PDF-" {
        return Err("WORKSPACE_FORMAT".into());
    }
    if begin >= end || end > total || (end - begin) > MAX_PDF_RANGE_BYTES as u64 {
        return Err("WORKSPACE_LIMIT".into());
    }
    s.file
        .seek(SeekFrom::Start(begin))
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    let mut out = vec![0u8; (end - begin) as usize];
    s.file
        .read_exact(&mut out)
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    recheck(db, id, &relative, &s)?;
    Ok(out)
}

pub fn copy_image_to_clipboard(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
) -> AppResult<()> {
    let bytes = preview_image(db, id, relative, expected)?;
    let mut reader = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|_| "WORKSPACE_FORMAT")?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(128 * 1024 * 1024);
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    reader.limits(limits);
    let img = reader.decode().map_err(|_| "WORKSPACE_FORMAT")?;
    crate::workbench_clipboard::copy_image(&img)
}

pub(crate) fn read_for_cover(
    db: &Database,
    id: i64,
    relative: String,
    expected: String,
) -> AppResult<Vec<u8>> {
    let bytes = preview_image(db, id, relative, expected)?;
    if bytes.len() > 24 * 1024 * 1024 {
        return Err("WORKSPACE_LIMIT".into());
    }
    Ok(bytes)
}

pub(crate) fn drag_sources_batch(
    db: &Database,
    items: Vec<WorkspaceDragItem>,
) -> AppResult<Vec<crate::workspace_drag::Source>> {
    if items.is_empty() || items.len() > crate::workspace_drag::MAX_FILES {
        return Err("WORKSPACE_LIMIT".into());
    }
    let mut sources = Vec::with_capacity(items.len());
    for item in items {
        sources.push(drag_source(
            db,
            item.folder_id,
            &item.relative_path,
            &item.revision,
        )?);
    }
    Ok(sources)
}
fn open_checked<F>(db: &Database, id: i64, relative: &str, open: F) -> AppResult<()>
where
    F: FnOnce(&Path) -> AppResult<()>,
{
    let s = source(db, id, relative, None)?;
    if blocked(&extension(&s.path)) {
        return Err("WORKSPACE_OPEN_BLOCKED".into());
    }
    recheck(db, id, relative, &s)?;
    open(Path::new(&crate::db::display_path(&s.path)))
}
pub fn open(db: &Database, id: i64, relative: String) -> AppResult<()> {
    open_checked(
        db,
        id,
        &relative,
        crate::player::open_with_default_application,
    )
    .map_err(|e| {
        if e.starts_with("WORKSPACE_") {
            e
        } else {
            "WORKSPACE_OPEN_FAILED".into()
        }
    })
}
pub fn reveal(db: &Database, id: i64, relative: String) -> AppResult<()> {
    let (_, root) = registered_root(db, id)?;
    let path = safe_any_path(&root, &relative)?;
    if path.is_file() {
        let s = source(db, id, &relative, None)?;
        recheck(db, id, &relative, &s)?;
    }
    crate::player::reveal(Path::new(&crate::db::display_path(&path)))
        .map_err(|_| "WORKSPACE_OPEN_FAILED".into())
}
pub fn copy_path(db: &Database, id: i64, relative: String) -> AppResult<String> {
    let (_, root) = registered_root(db, id)?;
    let path = safe_any_path(&root, &relative)?;
    Ok(crate::db::display_path(&path))
}

pub(crate) fn drag_source(
    db: &Database,
    id: i64,
    relative: &str,
    expected: &str,
) -> AppResult<crate::workspace_drag::Source> {
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("WORKSPACE_CHANGED".into());
    }
    // Unlike opening, exporting accepts every ordinary file, including PSD and
    // project formats. It never executes it, and directories remain excluded.
    let s = source(db, id, relative, Some(expected))?;
    let pinned = crate::workspace_drag::Source::checked(
        s.path.clone(),
        &s.root,
        s.metadata.len(),
        &crate::comics::modified(&s.metadata),
    )?;
    recheck(db, id, relative, &s)?;
    Ok(pinned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use tempfile::TempDir;

    #[test]
    fn round10_drag_checks_registration_revision_and_ordinary_file_without_writes() {
        let (_temp, db, root, id) = fixture();
        let path = root.join("设计 [01].psd");
        fs::write(&path, b"synthetic project").unwrap();
        fs::create_dir(root.join("folder")).unwrap();
        let expected = revision(&fs::metadata(&path).unwrap());
        {
            let _pinned = drag_source(&db, id, "设计 [01].psd", &expected).unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"synthetic project");
            #[cfg(windows)]
            assert!(fs::remove_file(&path).is_err());
        }
        assert!(drag_source(&db, id, "设计 [01].psd", &"0".repeat(64)).is_err());
        assert!(drag_source(&db, id, "folder", &expected).is_err());
        assert!(drag_source(&db, id, "../outside.psd", &expected).is_err());
        assert!(drag_source(&db, id, "design.psd:secret", &expected).is_err());
        remove(&db, id).unwrap();
        assert!(drag_source(&db, id, "设计 [01].psd", &expected).is_err());
        assert_eq!(fs::read(path).unwrap(), b"synthetic project");
    }

    fn fixture() -> (TempDir, Database, PathBuf, i64) {
        // The real user profile, application data and project sources are never fixtures.
        let parent = std::env::current_dir()
            .unwrap()
            .join("target/workspace-files-tests");
        fs::create_dir_all(&parent).unwrap();
        let temp = tempfile::Builder::new()
            .prefix("synthetic-")
            .tempdir_in(parent)
            .unwrap();
        let app = temp.path().join("app");
        let projects = temp.path().join("projects");
        fs::create_dir(&app).unwrap();
        fs::create_dir(&projects).unwrap();
        let db = Database::new(app.join("test.db"));
        db.migrate().unwrap();
        let id = import(&db, projects.to_string_lossy().into_owned())
            .unwrap()
            .id;
        (temp, db, projects, id)
    }
    fn listing(db: &Database, id: i64, relative: &str) -> WorkspaceListing {
        list(db, id, relative.into(), "NAME".into(), false).unwrap()
    }
    fn png(path: &Path, w: u32, h: u32) {
        image::RgbaImage::from_pixel(w, h, image::Rgba([20, 80, 200, 255]))
            .save_with_format(path, image::ImageFormat::Png)
            .unwrap();
    }

    #[test]
    fn round11_thumbnails_cache_without_redecoding_and_reject_changed_or_removed_sources() {
        let (_temp, db, root, id) = fixture();
        let path = root.join("poster.png");
        png(&path, 64, 36);
        let original = fs::read(&path).unwrap();
        let entry = listing(&db, id, "").entries.remove(0);
        let before = crate::workbench_cache::encode_count();
        let first =
            thumbnail(&db, id, entry.relative_path.clone(), entry.revision.clone()).unwrap();
        assert_eq!(
            crate::screenshot_gallery::dimensions(&first).unwrap().0,
            "image/jpeg"
        );
        assert_eq!(crate::workbench_cache::encode_count(), before + 1);
        assert_eq!(
            thumbnail(&db, id, entry.relative_path.clone(), entry.revision.clone()).unwrap(),
            first
        );
        assert_eq!(crate::workbench_cache::encode_count(), before + 1);
        assert_eq!(fs::read(&path).unwrap(), original);
        png(&path, 128, 72);
        assert!(thumbnail(&db, id, entry.relative_path, entry.revision).is_err());
        let current = listing(&db, id, "").entries.remove(0);
        assert_eq!(
            crate::screenshot_gallery::dimensions(
                &thumbnail(
                    &db,
                    id,
                    current.relative_path.clone(),
                    current.revision.clone()
                )
                .unwrap()
            )
            .unwrap()
            .1,
            128
        );
        remove(&db, id).unwrap();
        assert!(thumbnail(&db, id, current.relative_path, current.revision).is_err());
    }

    #[test]
    fn round11_synthetic_4k_triangle_and_warm_cache_timings_preserve_source() {
        let (_temp, db, root, id) = fixture();
        let path = root.join("synthetic-4k.jpg");
        let pixels = image::RgbImage::from_fn(3840, 2160, |x, y| {
            image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8])
        });
        let decoded = image::DynamicImage::ImageRgb8(pixels);
        decoded
            .save_with_format(&path, image::ImageFormat::Jpeg)
            .unwrap();
        let before = Sha256::digest(fs::read(&path).unwrap());
        let started = Instant::now();
        let old = decoded.resize(768, 768, image::imageops::FilterType::Lanczos3);
        let mut old_bytes = Cursor::new(Vec::new());
        old.write_to(&mut old_bytes, image::ImageFormat::Png)
            .unwrap();
        let old_micros = started.elapsed().as_micros();
        let started = Instant::now();
        let encoded = crate::workbench_cache::encode(decoded).unwrap();
        let triangle_micros = started.elapsed().as_micros();
        let entry = listing(&db, id, "").entries.remove(0);
        let started = Instant::now();
        let first =
            thumbnail(&db, id, entry.relative_path.clone(), entry.revision.clone()).unwrap();
        let cold_micros = started.elapsed().as_micros();
        let encodes = crate::workbench_cache::encode_count();
        let mut warm = Vec::new();
        for _ in 0..5 {
            let started = Instant::now();
            assert_eq!(
                thumbnail(&db, id, entry.relative_path.clone(), entry.revision.clone()).unwrap(),
                first
            );
            warm.push(started.elapsed().as_micros());
        }
        warm.sort_unstable();
        assert_eq!(crate::workbench_cache::encode_count(), encodes);
        assert_eq!(Sha256::digest(fs::read(path).unwrap()), before);
        println!("ROUND11_SYNTHETIC_4K debug=true old_lanczos_png_us={old_micros} triangle_jpeg_us={triangle_micros} old_bytes={} new_bytes={} cold_checked_request_us={cold_micros} warm_checked_median_us={} warm_encodes=0 source_sha256_unchanged=true",old_bytes.get_ref().len(),encoded.len(),warm[2]);
    }

    #[test]
    fn direct_children_have_kinds_natural_sort_and_unicode_breadcrumbs() {
        let (_temp, db, root, id) = fixture();
        fs::create_dir(root.join("素材_日本語_한국어")).unwrap();
        fs::create_dir(root.join("BGM")).unwrap();
        for name in [
            "cover10.psd",
            "cover2.psd",
            "稿件.md",
            "sound.flac",
            "字幕.ass",
            "edit.prproj",
            "assets.zip",
            "clip.mkv",
        ] {
            fs::write(root.join(name), name).unwrap();
        }
        png(&root.join("poster.jpg"), 32, 18);
        let page = listing(&db, id, "");
        assert_eq!(page.total, 11);
        assert!(page.entries[..2].iter().all(|e| e.kind == "FOLDER"));
        assert!(
            page.entries
                .iter()
                .position(|e| e.file_name == "cover2.psd")
                .unwrap()
                < page
                    .entries
                    .iter()
                    .position(|e| e.file_name == "cover10.psd")
                    .unwrap()
        );
        for (name, kind) in [
            ("cover2.psd", "PSD"),
            ("poster.jpg", "IMAGE"),
            ("稿件.md", "DOCUMENT"),
            ("sound.flac", "AUDIO"),
            ("字幕.ass", "SUBTITLE"),
            ("edit.prproj", "PROJECT"),
            ("assets.zip", "ARCHIVE"),
            ("clip.mkv", "VIDEO"),
        ] {
            let item = page.entries.iter().find(|e| e.file_name == name).unwrap();
            assert_eq!(item.kind, kind);
            assert!(item.can_open_default);
        }
        fs::create_dir(root.join("素材_日本語_한국어/inner")).unwrap();
        let child = listing(&db, id, "素材_日本語_한국어/inner");
        assert_eq!(child.breadcrumbs.len(), 3);
        assert_eq!(child.breadcrumbs[1].relative_path, "素材_日本語_한국어");
        assert_eq!(child.relative_dir, "素材_日本語_한국어/inner");
        for sort in ["TYPE", "SIZE", "MODIFIED"] {
            let sorted = list(&db, id, "".into(), sort.into(), true).unwrap();
            assert!(sorted.entries[..2].iter().all(|e| e.kind == "FOLDER"));
            assert_eq!(sorted.total, page.total);
        }
        fs::write(root.join("backup.psb"), "psb").unwrap();
        for descending in [false, true] {
            let by_type = list(&db, id, "".into(), "TYPE".into(), descending).unwrap();
            let non_folders: Vec<_> = by_type
                .entries
                .iter()
                .filter(|e| e.kind != "FOLDER")
                .collect();
            assert!(non_folders[..3].iter().all(|e| e.kind == "PSD"));
            assert!(non_folders[3..].iter().all(|e| e.kind != "PSD"));
            if !descending {
                assert_eq!(non_folders[0].file_name, "cover2.psd");
                assert_eq!(non_folders[1].file_name, "cover10.psd");
                assert_eq!(non_folders[2].file_name, "backup.psb");
            }
        }
        assert!(list(&db, id, "".into(), "name; DROP TABLE nodes".into(), false).is_err());
    }
    #[test]
    fn traversal_streams_and_special_spellings_never_reach_open_callback() {
        let (_temp, db, root, id) = fixture();
        fs::write(root.join("safe.txt"), "source").unwrap();
        for relative in [
            "../outside.txt",
            "..\\outside.txt",
            "/outside.txt",
            "\\\\server\\share\\x.txt",
            "C:\\x.txt",
            "safe.txt:stream",
            "safe.txt.",
            "safe.txt ",
            "./safe.txt",
            "inner//safe.txt",
            "",
            "safe.txt\0.exe",
        ] {
            let reached = RefCell::new(false);
            assert!(
                open_checked(&db, id, relative, |_| {
                    *reached.borrow_mut() = true;
                    Ok(())
                })
                .is_err(),
                "{relative}"
            );
            assert!(!*reached.borrow());
            if !relative.is_empty() {
                assert!(copy_path(&db, id, relative.into()).is_err(), "{relative}");
            }
        }
        assert!(source(&db, id, "missing.txt", None).is_err());
        assert!(import(&db, root.parent().unwrap().to_string_lossy().into_owned()).is_err());
    }
    #[test]
    fn executables_and_scripts_are_listed_but_rejected_and_safe_documents_are_literal() {
        let (_temp, db, root, id) = fixture();
        let dangerous = [
            "EXE",
            "msi",
            "msp",
            "bat",
            "cmd",
            "ps1",
            "msh",
            "msh1",
            "msh2",
            "pyc",
            "pyo",
            "psm1",
            "vbs",
            "vbe",
            "js",
            "jse",
            "wsf",
            "wsh",
            "hta",
            "scr",
            "com",
            "pif",
            "reg",
            "lnk",
            "cpl",
            "url",
            "scf",
            "appref-ms",
            "jar",
            "py",
        ];
        for ext in dangerous {
            let name = format!("blocked.{ext}");
            fs::write(root.join(&name), "synthetic inert test").unwrap();
            let reached = RefCell::new(false);
            let result = open_checked(&db, id, &name, |_| {
                *reached.borrow_mut() = true;
                Ok(())
            });
            assert_eq!(result.unwrap_err(), "WORKSPACE_OPEN_BLOCKED");
            assert!(!*reached.borrow());
        }
        assert!(listing(&db, id, "")
            .entries
            .iter()
            .all(|e| !e.can_open_default));
        let name = "构思 [draft] & 日本語 한국어.psd";
        fs::write(root.join(name), "synthetic PSD fixture").unwrap();
        let received = RefCell::new(None);
        open_checked(&db, id, name, |p| {
            *received.borrow_mut() = Some(p.to_path_buf());
            Ok(())
        })
        .unwrap();
        assert_eq!(
            received.into_inner().unwrap(),
            PathBuf::from(copy_path(&db, id, name.into()).unwrap())
        );
        assert_eq!(
            fs::read_to_string(root.join(name)).unwrap(),
            "synthetic PSD fixture"
        );
    }
    #[test]
    fn thumbnails_validate_signature_revision_limits_and_registration_without_source_writes() {
        let (_temp, db, root, id) = fixture();
        let path = root.join("image.jpg");
        png(&path, 1600, 900); // A PNG named JPG must use binary format evidence.
        let original = fs::read(&path).unwrap();
        let item = listing(&db, id, "").entries.remove(0);
        let thumb = thumbnail(&db, id, item.relative_path.clone(), item.revision.clone()).unwrap();
        assert_eq!(
            crate::comic_reader::image_dimensions(&thumb).unwrap(),
            (768, 432)
        );
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(
            thumbnail(&db, id, item.relative_path.clone(), "stale".into()).unwrap_err(),
            "WORKSPACE_CHANGED"
        );
        fs::write(root.join("fake.png"), b"not a picture").unwrap();
        let fake = listing(&db, id, "")
            .entries
            .into_iter()
            .find(|e| e.file_name == "fake.png")
            .unwrap();
        assert_eq!(
            thumbnail(&db, id, fake.relative_path, fake.revision).unwrap_err(),
            "WORKSPACE_FORMAT"
        );
        remove(&db, id).unwrap();
        assert_eq!(
            thumbnail(&db, id, item.relative_path, item.revision).unwrap_err(),
            "WORKSPACE_NOT_FOUND"
        );
        assert_eq!(fs::read(&path).unwrap(), original);
    }
    #[test]
    fn import_is_idempotent_metadata_only_and_removal_keeps_every_source_byte() {
        let (_temp, db, root, id) = fixture();
        fs::write(root.join("script.md"), b"# Creative source\n").unwrap();
        update(
            &db,
            id,
            "Custom project".into(),
            "private context".into(),
            None,
        )
        .unwrap();
        let imported = import(&db, root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(imported.id, id);
        assert_eq!(imported.alias, "Custom project");
        assert_eq!(imported.note, "private context");
        assert_eq!(folders(&db).unwrap().len(), 1);
        remove(&db, id).unwrap();
        assert!(folders(&db).unwrap().is_empty());
        assert_eq!(
            fs::read(root.join("script.md")).unwrap(),
            b"# Creative source\n"
        );
        assert!(root.is_dir());
    }
    #[test]
    fn project_registration_and_cover_cache_exclude_each_other_without_creating_files() {
        let (temp, db, root, id) = fixture();
        let configured = temp.path().join("configured-cache");
        fs::create_dir(&configured).unwrap();
        let child = configured.join("child");
        fs::create_dir(&child).unwrap();
        db.connect()
            .unwrap()
            .execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES('cover_cache_directory',?1)",
                [configured.to_string_lossy()],
            )
            .unwrap();
        assert!(import(&db, configured.to_string_lossy().into_owned()).is_err());
        assert!(import(&db, child.to_string_lossy().into_owned()).is_err());
        assert_eq!(folders(&db).unwrap()[0].id, id);
        let protected = db.read_only_source_paths().unwrap();
        assert!(crate::cache::validate_cache_location(&root, protected.clone()).is_err());
        assert!(
            crate::cache::validate_cache_location(&root.join("new-cache"), protected.clone())
                .is_err()
        );
        assert!(
            crate::cache::validate_cache_location(root.parent().unwrap(), protected.clone())
                .is_err()
        );
        assert!(crate::cache::validate_cache_location(&configured, protected).is_ok());
        assert!(!root.join("new-cache").exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        // Database restoration can introduce an overlap without using the importer.
        // Every active cache operation must reject that state before initialization.
        db.connect()
            .unwrap()
            .execute(
                "INSERT INTO workspace_folders(path,alias) VALUES(?1,'Restored project')",
                [configured.to_string_lossy()],
            )
            .unwrap();
        assert!(crate::cache::validate_cache_location(
            &configured,
            db.read_only_source_paths().unwrap()
        )
        .is_err());
        assert_eq!(fs::read_dir(&configured).unwrap().count(), 1);
        assert!(!configured.join(".m2shelf-cover-cache").exists());
    }
    #[test]
    fn migration38_preserves_existing_gallery_and_settings_and_is_idempotent() {
        let (_temp, db, _root, _id) = fixture();
        let c = db.connect().unwrap();
        c.execute_batch("DROP TABLE workspace_file_meta; DROP TABLE workspace_folders; DROP TABLE mpv_playback_sessions; DELETE FROM mediashelf_schema_migrations WHERE version>=38;
            INSERT INTO screenshot_folders(path,alias,note) VALUES('synthetic-offline','shots','retained note');
            INSERT INTO screenshot_images(folder_id,relative_path,file_name,file_size,modified_at,revision,mime,width,height,note,tags,starred) VALUES(1,'scene.png','scene.png',100,'stamp','rev','image/png',32,18,'kept','[\"tag\"]',1);
            INSERT OR REPLACE INTO settings(key,value) VALUES('round9-synthetic','keep');").unwrap();
        drop(c);
        db.migrate().unwrap();
        db.migrate().unwrap();
        let c = db.connect().unwrap();
        assert_eq!(
            c.query_row(
                "SELECT note||':'||tags||':'||starred FROM screenshot_images",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "kept:[\"tag\"]:1"
        );
        assert_eq!(
            c.query_row(
                "SELECT value FROM settings WHERE key='round9-synthetic'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "keep"
        );
        assert_eq!(
            c.query_row(
                "SELECT max(version) FROM mediashelf_schema_migrations",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            40
        );
        assert!(c
            .query_row("PRAGMA foreign_key_check", [], |_| Ok(()))
            .optional()
            .unwrap()
            .is_none());
    }

    #[test]
    fn studio_v2_flat_view_file_meta_virtual_and_text_preview_work() {
        let (_temp, db, root, id) = fixture();
        fs::create_dir_all(root.join("sub/nested")).unwrap();
        fs::write(
            root.join("sub/nested/script.ass"),
            "[Script Info]\nTitle: 合成测试字幕",
        )
        .unwrap();
        fs::write(root.join("sub/project.prproj"), b"<PremiereData/>").unwrap();
        png(&root.join("top.png"), 64, 48);

        let flat = list_with_options(&db, id, String::new(), "NAME".into(), false, true).unwrap();
        let script = flat
            .entries
            .iter()
            .find(|e| e.relative_path == "sub/nested/script.ass")
            .unwrap();
        assert_eq!(script.parent_dir, "sub/nested");
        let top = flat
            .entries
            .iter()
            .find(|e| e.relative_path == "top.png")
            .unwrap();
        assert!(top.parent_dir.is_empty());

        let meta = update_file_meta(
            &db,
            id,
            "sub/nested/script.ass".into(),
            true,
            "核心台词稿".into(),
            vec!["字幕".into(), "已核".into()],
            None,
        )
        .unwrap();
        assert!(meta.starred);
        assert!(meta.meta_updated_at.is_some());
        assert_eq!(meta.note, "核心台词稿");
        assert_eq!(meta.tags, vec!["字幕", "已核"]);
        // CAS mismatch must reject stale meta writes
        assert_eq!(
            update_file_meta(
                &db,
                id,
                "sub/nested/script.ass".into(),
                false,
                "stale".into(),
                vec![],
                Some("stale-stamp".into()),
            )
            .unwrap_err(),
            "WORKSPACE_META_CONFLICT"
        );
        // TYPE descending must keep .psd ahead of .psb
        fs::write(root.join("alpha.psb"), b"8BPS").unwrap();
        fs::write(root.join("zeta.psd"), b"8BPS").unwrap();
        let type_desc =
            list_with_options(&db, id, String::new(), "TYPE".into(), true, false).unwrap();
        let psd_pos = type_desc
            .entries
            .iter()
            .position(|e| e.file_name == "zeta.psd")
            .unwrap();
        let psb_pos = type_desc
            .entries
            .iter()
            .position(|e| e.file_name == "alpha.psb")
            .unwrap();
        assert!(psd_pos < psb_pos);

        let starred = list_virtual(
            &db,
            "STARRED".into(),
            String::new(),
            "MODIFIED".into(),
            true,
        )
        .unwrap();
        assert_eq!(starred.len(), 1);
        assert_eq!(starred[0].relative_path, "sub/nested/script.ass");
        assert!(starred[0].starred);

        // Batch star executes in a single transaction
        let batch_res = batch_update_starred(
            &db,
            vec![
                WorkspaceStarTarget {
                    folder_id: id,
                    relative_path: "sub/project.prproj".into(),
                    expected_meta_updated_at: Some(String::new()),
                },
                WorkspaceStarTarget {
                    folder_id: id,
                    relative_path: "top.png".into(),
                    expected_meta_updated_at: Some(String::new()),
                },
            ],
            true,
        )
        .unwrap();
        assert_eq!(batch_res.len(), 2);
        assert!(batch_res
            .iter()
            .all(|m| m.starred && m.meta_updated_at.is_some()));
        let starred_after_batch = list_virtual(
            &db,
            "STARRED".into(),
            String::new(),
            "MODIFIED".into(),
            true,
        )
        .unwrap();
        assert_eq!(starred_after_batch.len(), 3);

        let recent_projects = list_virtual(
            &db,
            "RECENT_PROJECTS".into(),
            String::new(),
            "MODIFIED".into(),
            true,
        )
        .unwrap();
        assert!(recent_projects
            .iter()
            .any(|e| e.relative_path == "sub/project.prproj"));

        let searched = list_virtual(
            &db,
            "SEARCH".into(),
            "核心台词".into(),
            "MODIFIED".into(),
            true,
        )
        .unwrap();
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].relative_path, "sub/nested/script.ass");

        let preview = read_text_preview(
            &db,
            id,
            "sub/nested/script.ass".into(),
            script.revision.clone(),
        )
        .unwrap();
        assert!(preview.text.contains("合成测试字幕"));
        assert!(!preview.truncated);

        let cover_bytes = read_for_cover(&db, id, "top.png".into(), top.revision.clone()).unwrap();
        assert!(!cover_bytes.is_empty());
    }
    #[test]
    fn descendant_links_are_rejected_without_following_them() {
        let (temp, db, root, id) = fixture();
        let outside = temp.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("private.txt"), "outside fixture").unwrap();
        #[cfg(windows)]
        let link = std::os::windows::fs::symlink_dir(&outside, root.join("linked"));
        #[cfg(not(windows))]
        let link = std::os::unix::fs::symlink(&outside, root.join("linked"));
        if link.is_err() {
            return;
        } // OS privilege may prohibit fixture symlinks.
        assert!(listing(&db, id, "").entries.is_empty());
        assert!(list(&db, id, "linked".into(), "NAME".into(), false).is_err());
        assert!(copy_path(&db, id, "linked/private.txt".into()).is_err());
        let expected = revision(&fs::metadata(outside.join("private.txt")).unwrap());
        assert!(drag_source(&db, id, "linked/private.txt", &expected).is_err());
        assert!(open_checked(&db, id, "linked/private.txt", |_| panic!(
            "must not open link target"
        ))
        .is_err());
        assert_eq!(
            fs::read_to_string(outside.join("private.txt")).unwrap(),
            "outside fixture"
        );
    }
    #[test]
    fn pinning_folders_persists_sorts_and_cleans_up_on_remove() {
        let (temp, db, _first_root, id1) = fixture();
        let second_root = temp.path().join("project_two");
        let third_root = temp.path().join("project_three");
        fs::create_dir(&second_root).unwrap();
        fs::create_dir(&third_root).unwrap();
        let id2 = import(&db, second_root.to_string_lossy().into_owned())
            .unwrap()
            .id;
        let id3 = import(&db, third_root.to_string_lossy().into_owned())
            .unwrap()
            .id;

        let initial = folders(&db).unwrap();
        assert_eq!(
            initial.iter().map(|f| f.id).collect::<Vec<_>>(),
            vec![id3, id2, id1]
        );
        assert!(initial.iter().all(|f| !f.pinned));

        let after_pin1 = set_pinned(&db, id1, true).unwrap();
        assert_eq!(
            after_pin1
                .iter()
                .map(|f| (f.id, f.pinned))
                .collect::<Vec<_>>(),
            vec![(id1, true), (id3, false), (id2, false)]
        );

        let after_pin2 = set_pinned(&db, id2, true).unwrap();
        assert_eq!(
            after_pin2
                .iter()
                .map(|f| (f.id, f.pinned))
                .collect::<Vec<_>>(),
            vec![(id2, true), (id1, true), (id3, false)]
        );

        // Fresh read persists order and pinned flags.
        let reloaded = folders(&db).unwrap();
        assert_eq!(
            reloaded
                .iter()
                .map(|f| (f.id, f.pinned))
                .collect::<Vec<_>>(),
            vec![(id2, true), (id1, true), (id3, false)]
        );

        // Unpin restores creation order for unpinned items.
        let after_unpin2 = set_pinned(&db, id2, false).unwrap();
        assert_eq!(
            after_unpin2
                .iter()
                .map(|f| (f.id, f.pinned))
                .collect::<Vec<_>>(),
            vec![(id1, true), (id3, false), (id2, false)]
        );

        // Removing a pinned folder cleans up persisted pin entry.
        remove(&db, id1).unwrap();
        let conn = db.connect().unwrap();
        assert!(read_pinned_ids(&conn).is_empty());
        drop(conn);
        assert_eq!(
            folders(&db)
                .unwrap()
                .iter()
                .map(|f| f.id)
                .collect::<Vec<_>>(),
            vec![id3, id2]
        );

        assert_eq!(
            set_pinned(&db, 999_999, true).err().as_deref(),
            Some("WORKSPACE_NOT_FOUND")
        );
    }
}
