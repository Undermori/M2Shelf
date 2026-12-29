//! Independent local Markdown notes stored inside a user-configured notes folder.
//! Strictly isolated from library_roots, screenshot_folders, workspace_folders,
//! application data, cover cache, reparse points, and sensitive system paths.
use crate::{
    cache,
    collection_backup::{plain, replace},
    db::{AppResult, Database},
};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    time::{Duration, Instant},
};

pub(crate) const SETTING_KEY: &str = "free_notes_directory";
pub(crate) const DIRECTORIES_SETTING_KEY: &str = "free_notes_directories";
const MAX_NOTE_FOLDERS: usize = 20;
const MAX_DELETE_FOLDER_ENTRIES: usize = 500;
const MAX_NOTES: usize = 5_000;
const MAX_SCANNED_ENTRIES: usize = 12_000;
const MAX_DEPTH: usize = 8;
const MAX_NOTE_BYTES: usize = 2 * 1024 * 1024;
const MAX_ASSET_BYTES: usize = 16 * 1024 * 1024;
const MAX_TITLE_CHARS: usize = 120;
pub(crate) const EXTERNAL_READONLY_ROOT_KEY: &str = "external-readonly";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeNoteFolderInfo {
    pub root_key: String,
    pub directory: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeNoteSummary {
    pub relative_path: String,
    pub title: String,
    pub subfolder: String,
    pub excerpt: String,
    pub modified_at: String,
    pub file_size: u64,
    pub revision: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeNotesListing {
    pub root_key: String,
    pub directory: Option<String>,
    pub name: String,
    pub subfolders: Vec<String>,
    pub items: Vec<FreeNoteSummary>,
    pub total: usize,
    pub truncated: bool,
    pub unavailable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeNoteDocument {
    pub root_key: String,
    pub read_only: bool,
    pub encoding: String,
    pub relative_path: String,
    pub title: String,
    pub subfolder: String,
    pub body: String,
    pub modified_at: String,
    pub revision: String,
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

fn protected_roots(db: &Database, app_dir: &Path) -> AppResult<Vec<PathBuf>> {
    let mut roots = db.read_only_source_paths()?;
    roots.push(app_dir.to_path_buf());
    if let Ok(cover_cache) = db.poster_cache_root(&app_dir.join("cache/covers")) {
        roots.push(cover_cache);
    }
    Ok(roots)
}

pub(crate) fn validate_root(db: &Database, app_dir: &Path, path: &Path) -> AppResult<PathBuf> {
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
        return Err("FREE_NOTE_PATH".into());
    }
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(Component::Prefix(p))
            if matches!(
                p.kind(),
                std::path::Prefix::Disk(_)
                    | std::path::Prefix::VerbatimDisk(_)
                    | std::path::Prefix::UNC(_, _)
                    | std::path::Prefix::VerbatimUNC(_, _)
            )
    ) {
        return Err("FREE_NOTE_PATH".into());
    }
    for ancestor in path.ancestors() {
        plain(ancestor, true).map_err(|_| "FREE_NOTE_PATH")?;
    }
    let canonical = fs::canonicalize(path).map_err(|_| "FREE_NOTE_PATH")?;
    if sensitive(&canonical) {
        return Err("FREE_NOTE_PATH".into());
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        let root_name = crate::db::display_path(&canonical)
            .replace('/', "\\")
            .to_lowercase();
        let profile = profile.to_string_lossy().replace('/', "\\").to_lowercase();
        if profile == root_name
            || profile.starts_with(&(root_name.trim_end_matches('\\').to_owned() + "\\"))
        {
            return Err("FREE_NOTE_PATH".into());
        }
    }
    for root in protected_roots(db, app_dir)? {
        if cache::paths_overlap_checked(&canonical, &root).map_err(|_| "FREE_NOTE_PATH")? {
            return Err("FREE_NOTE_PATH".into());
        }
    }
    Ok(canonical)
}

fn relative_parts(relative: &str, allow_empty: bool) -> AppResult<Vec<&str>> {
    let trimmed = relative.trim();
    if trimmed.is_empty() {
        return if allow_empty {
            Ok(Vec::new())
        } else {
            Err("FREE_NOTE_PATH".into())
        };
    }
    if trimmed.len() > 2048 || trimmed.contains(['\0', ':']) || Path::new(trimmed).is_absolute() {
        return Err("FREE_NOTE_PATH".into());
    }
    let parts: Vec<&str> = trimmed.split(['/', '\\']).collect();
    if parts.len() > MAX_DEPTH + 1
        || parts.iter().any(|p| {
            p.is_empty()
                || *p == "."
                || *p == ".."
                || p.ends_with(['.', ' '])
                || p.starts_with(".m2shelf-freenote-")
                || p.contains(['<', '>', '"', '|', '?', '*'])
        })
    {
        return Err("FREE_NOTE_PATH".into());
    }
    Ok(parts)
}

fn sanitize_segment(name: &str) -> AppResult<String> {
    let cleaned: String = name.trim().chars().filter(|c| !c.is_control()).collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_TITLE_CHARS
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*', '\0'])
        || trimmed.starts_with(".m2shelf-freenote-")
    {
        return Err("FREE_NOTE_INVALID_NAME".into());
    }
    let upper = trimmed.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return Err("FREE_NOTE_INVALID_NAME".into());
    }
    Ok(trimmed)
}

fn ensure_md_extension(path: &Path) -> AppResult<()> {
    if path
        .extension()
        .and_then(|s| s.to_str())
        .is_none_or(|s| !s.eq_ignore_ascii_case("md"))
    {
        return Err("FREE_NOTE_PATH".into());
    }
    Ok(())
}

fn safe_existing_path(root: &Path, relative: &str, is_dir: bool) -> AppResult<PathBuf> {
    let parts = relative_parts(relative, is_dir)?;
    let mut path = root.to_path_buf();
    for part in parts {
        plain(&path, true).map_err(|_| "FREE_NOTE_PATH")?;
        path.push(part);
        if sensitive(&path) {
            return Err("FREE_NOTE_PATH".into());
        }
    }
    plain(&path, is_dir).map_err(|_| "FREE_NOTE_NOT_FOUND")?;
    let resolved = fs::canonicalize(&path).map_err(|_| "FREE_NOTE_NOT_FOUND")?;
    if !resolved.starts_with(root) {
        return Err("FREE_NOTE_PATH".into());
    }
    if !is_dir {
        ensure_md_extension(&resolved)?;
    }
    Ok(resolved)
}

fn file_revision(meta: &fs::Metadata, bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(meta.len().to_le_bytes());
    h.update(crate::comics::modified(meta).as_bytes());
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn strip_ascii_extension<'a>(value: &'a str, extension: &str) -> &'a str {
    let Some(offset) = value.len().checked_sub(extension.len()) else {
        return value;
    };
    // get() rejects tails starting within a UTF-8 character. A matching ASCII
    // suffix proves offset is also a valid boundary for the prefix.
    if value
        .get(offset..)
        .is_some_and(|tail| tail.eq_ignore_ascii_case(extension))
    {
        &value[..offset]
    } else {
        value
    }
}

fn note_title(relative: &str) -> String {
    strip_ascii_extension(relative.rsplit('/').next().unwrap_or(relative), ".md").to_string()
}

fn input_title(title: &str) -> &str {
    let title = title.trim();
    let markdown = strip_ascii_extension(title, ".md");
    if markdown.len() != title.len() {
        markdown
    } else {
        strip_ascii_extension(title, ".txt")
    }
}

fn read_note_bytes(path: &Path) -> AppResult<(fs::Metadata, Vec<u8>)> {
    let file = fs::File::open(path).map_err(|_| "FREE_NOTE_IO")?;
    let meta = file.metadata().map_err(|_| "FREE_NOTE_IO")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("FREE_NOTE_PATH".into());
        }
    }
    if !meta.is_file() {
        return Err("FREE_NOTE_PATH".into());
    }
    if meta.len() > MAX_NOTE_BYTES as u64 {
        return Err("FREE_NOTE_LIMIT".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_NOTE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "FREE_NOTE_IO")?;
    if bytes.len() > MAX_NOTE_BYTES {
        return Err("FREE_NOTE_LIMIT".into());
    }
    Ok((meta, bytes))
}

/// Legacy encodings are display-only. Detection is best effort; no decoded
/// legacy text is ever permitted to replace its source.
fn decode_note(bytes: &[u8]) -> (String, bool, &'static str) {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return (text.to_owned(), false, "UTF-8");
    }
    for (bom, codec) in [
        (&[0xff, 0xfe][..], encoding_rs::UTF_16LE),
        (&[0xfe, 0xff][..], encoding_rs::UTF_16BE),
    ] {
        if let Some(content) = bytes.strip_prefix(bom) {
            return (
                codec.decode_without_bom_handling(content).0.into_owned(),
                true,
                codec.name(),
            );
        }
    }
    let gb = encoding_rs::GB18030.decode_without_bom_handling_and_without_replacement(bytes);
    let sjis = encoding_rs::SHIFT_JIS.decode_without_bom_handling_and_without_replacement(bytes);
    // Prefer positive kana evidence; retain GB18030 for ambiguous CJK input.
    let kana = |text: &str| {
        text.chars()
            .filter(|c| ('\u{3040}'..='\u{30ff}').contains(c))
            .count()
    };
    if let Some(ref text) = sjis {
        if gb.as_ref().is_none_or(|other| kana(text) > kana(other)) {
            return (text.to_string(), true, "Shift_JIS");
        }
    }
    if let Some(text) = gb {
        return (text.into_owned(), true, "GB18030");
    }
    // Keep damaged input inspectable without pretending its encoding is UTF-8.
    (
        encoding_rs::UTF_8.decode(bytes).0.into_owned(),
        true,
        "unknown",
    )
}

fn note_subfolder(relative: &str) -> String {
    match relative.rsplit_once('/') {
        Some((dir, _)) => dir.to_string(),
        None => String::new(),
    }
}

fn strip_markdown_line(line: &str) -> String {
    let mut s = line.trim();
    // Skip horizontal rules and fenced code delimiters
    if s.starts_with("```") || s == "---" || s == "***" || s == "___" {
        return String::new();
    }
    // Strip leading heading markers (#) and blockquote markers (>)
    while let Some(rest) = s.strip_prefix('#').or_else(|| s.strip_prefix('>')) {
        s = rest.trim_start();
    }
    // Strip task list / bullet prefixes
    for prefix in [
        "- [ ] ", "- [x] ", "- [X] ", "* [ ] ", "* [x] ", "* [X] ", "- ", "* ", "+ ",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim_start();
            break;
        }
    }
    // Strip inline formatting syntax markers cleanly without dropping content text
    let mut cleaned = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if (ch == '*' || ch == '_' || ch == '~' || ch == '=')
            && i + 1 < chars.len()
            && chars[i + 1] == ch
        {
            i += 2;
            continue;
        }
        if ch == '`' {
            i += 1;
            continue;
        }
        cleaned.push(ch);
        i += 1;
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn make_excerpt(body: &str) -> String {
    body.lines()
        .map(strip_markdown_line)
        .filter(|line| !line.is_empty())
        .take(3)
        .collect::<Vec<_>>()
        .join(" · ")
        .chars()
        .take(180)
        .collect()
}

fn folder_display_name(path: &Path) -> String {
    path.file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| crate::db::display_path(path))
}

fn root_key_from_str(raw: &str) -> String {
    let trimmed = raw.strip_prefix(r"\\?\").unwrap_or(raw).replace('\\', "/");
    let identity = if trimmed.len() > 3 {
        trimmed.trim_end_matches('/').to_string()
    } else {
        trimmed
    };
    #[cfg(windows)]
    let identity = identity.to_lowercase();
    format!("{:x}", Sha256::digest(identity.as_bytes()))
}

fn root_key(root: &Path) -> String {
    let identity = crate::db::display_path(root).replace('\\', "/");
    #[cfg(windows)]
    let identity = identity.to_lowercase();
    format!("{:x}", Sha256::digest(identity.as_bytes()))
}

pub fn get_directories(db: &Database) -> AppResult<Vec<String>> {
    let c = db.connect()?;
    let multi: Option<String> = c
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [DIRECTORIES_SETTING_KEY],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| "FREE_NOTE_IO")?;
    let mut dirs = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if let Some(raw_json) = multi.filter(|s| !s.trim().is_empty()) {
        if let Ok(parsed) = serde_json::from_str::<Vec<String>>(&raw_json) {
            for item in parsed {
                let trimmed = item.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let key = root_key_from_str(trimmed);
                if seen.insert(key) {
                    dirs.push(trimmed.to_string());
                }
            }
        }
    }
    if dirs.is_empty() {
        let single: Option<String> = c
            .query_row(
                "SELECT value FROM settings WHERE key=?1",
                [SETTING_KEY],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| "FREE_NOTE_IO")?;
        if let Some(value) = single
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            dirs.push(value);
        }
    }
    Ok(dirs)
}

fn save_directories(db: &Database, dirs: &[String]) -> AppResult<()> {
    let mut c = db.connect()?;
    let tx = c.transaction().map_err(|_| "FREE_NOTE_IO")?;
    if dirs.is_empty() {
        tx.execute(
            "DELETE FROM settings WHERE key=?1",
            [DIRECTORIES_SETTING_KEY],
        )
        .map_err(|_| "FREE_NOTE_IO")?;
        tx.execute("DELETE FROM settings WHERE key=?1", [SETTING_KEY])
            .map_err(|_| "FREE_NOTE_IO")?;
    } else {
        let encoded = serde_json::to_string(dirs).map_err(|_| "FREE_NOTE_IO")?;
        tx.execute(
            "INSERT INTO settings(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![DIRECTORIES_SETTING_KEY, encoded],
        )
        .map_err(|_| "FREE_NOTE_IO")?;
        tx.execute(
            "INSERT INTO settings(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![SETTING_KEY, &dirs[0]],
        )
        .map_err(|_| "FREE_NOTE_IO")?;
    }
    tx.commit().map_err(|_| "FREE_NOTE_IO")?;
    Ok(())
}

pub fn get_directory(db: &Database) -> AppResult<Option<String>> {
    Ok(get_directories(db)?.into_iter().next())
}

pub fn set_directory(
    db: &Database,
    app_dir: &Path,
    directory: Option<String>,
) -> AppResult<Option<String>> {
    match directory
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        None => {
            save_directories(db, &[])?;
            Ok(None)
        }
        Some(raw) => {
            let root = validate_root(db, app_dir, Path::new(&raw))?;
            fs::read_dir(&root).map_err(|_| "FREE_NOTE_PATH")?;
            let display = crate::db::display_path(&root);
            save_directories(db, std::slice::from_ref(&display))?;
            Ok(Some(display))
        }
    }
}

pub fn add_folder(
    db: &Database,
    app_dir: &Path,
    directory: String,
) -> AppResult<FreeNoteFolderInfo> {
    let raw = directory.trim();
    if raw.is_empty() {
        return Err("FREE_NOTE_PATH".into());
    }
    let root = validate_root(db, app_dir, Path::new(raw))?;
    fs::read_dir(&root).map_err(|_| "FREE_NOTE_PATH")?;
    let display = crate::db::display_path(&root);
    let new_key = root_key(&root);
    let mut existing = get_directories(db)?;
    if existing.len() >= MAX_NOTE_FOLDERS {
        return Err("FREE_NOTE_LIMIT".into());
    }
    for entry in &existing {
        let existing_path = Path::new(entry);
        let existing_key = fs::canonicalize(existing_path)
            .map(|c| root_key(&c))
            .unwrap_or_else(|_| root_key_from_str(entry));
        if existing_key == new_key {
            return Err("FREE_NOTE_FOLDER_EXISTS".into());
        }
        if cache::paths_overlap_checked(&root, existing_path).unwrap_or(false) {
            return Err("FREE_NOTE_FOLDER_OVERLAP".into());
        }
    }
    existing.push(display.clone());
    save_directories(db, &existing)?;
    Ok(FreeNoteFolderInfo {
        root_key: new_key,
        name: folder_display_name(&root),
        directory: display,
    })
}

pub fn remove_folder(db: &Database, expected_root_key: &str) -> AppResult<()> {
    let key = expected_root_key.trim();
    if key.is_empty() {
        return Err("FREE_NOTE_ROOT_CHANGED".into());
    }
    let existing = get_directories(db)?;
    let mut next = Vec::with_capacity(existing.len());
    let mut removed = false;
    for entry in existing {
        let canonical_match = fs::canonicalize(Path::new(&entry))
            .ok()
            .is_some_and(|c| root_key(&c) == key);
        let raw_match = root_key_from_str(&entry) == key;
        if canonical_match || raw_match {
            removed = true;
            continue;
        }
        next.push(entry);
    }
    if removed {
        save_directories(db, &next)?;
    }
    Ok(())
}

pub(crate) fn configured_roots(db: &Database, app_dir: &Path) -> AppResult<Vec<(String, PathBuf)>> {
    let mut roots = Vec::new();
    for raw in get_directories(db)? {
        if let Ok(root) = validate_root(db, app_dir, Path::new(&raw)) {
            roots.push((crate::db::display_path(&root), root));
        }
    }
    Ok(roots)
}

pub(crate) fn configured_root(
    db: &Database,
    app_dir: &Path,
) -> AppResult<Option<(String, PathBuf)>> {
    let Some(raw) = get_directory(db)? else {
        return Ok(None);
    };
    let root = validate_root(db, app_dir, Path::new(&raw))?;
    Ok(Some((crate::db::display_path(&root), root)))
}

pub(crate) fn resolve_root_by_key(
    db: &Database,
    app_dir: &Path,
    expected: &str,
) -> AppResult<(String, PathBuf)> {
    if expected.is_empty() {
        return Err("FREE_NOTE_ROOT_CHANGED".into());
    }
    for (display, root) in configured_roots(db, app_dir)? {
        if root_key(&root) == expected {
            return Ok((display, root));
        }
    }
    Err("FREE_NOTE_ROOT_CHANGED".into())
}

/// Commands hold the shared lifecycle lock through this check and the complete
/// operation, preventing a simultaneous directory change from retargeting it.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn validate_root_key(db: &Database, app_dir: &Path, expected: &str) -> AppResult<()> {
    resolve_root_by_key(db, app_dir, expected).map(|_| ())
}

pub fn open_directory(db: &Database, app_dir: &Path) -> AppResult<()> {
    let Some((display, _)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    crate::player::reveal(Path::new(&display)).map_err(|_| "FREE_NOTE_IO".into())
}

pub fn open_folder_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    subfolder: Option<&str>,
) -> AppResult<()> {
    let (display, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    let target = match subfolder.map(str::trim).filter(|s| !s.is_empty()) {
        Some(sub) => {
            let normalized = relative_parts(sub, false)?.join("/");
            let resolved = safe_existing_path(&root, &normalized, true)?;
            crate::db::display_path(&resolved)
        }
        None => display,
    };
    crate::player::reveal(Path::new(&target)).map_err(|_| "FREE_NOTE_IO".into())
}

fn list_notes_in_root(
    display: String,
    root: PathBuf,
    query: &str,
    subfolder: Option<String>,
    sort: Option<&str>,
) -> FreeNotesListing {
    let needle = query.trim().to_lowercase();
    let folder_filter = subfolder
        .map(|s| s.trim().replace('\\', "/").trim_matches('/').to_string())
        .filter(|s| !s.is_empty());

    let start = Instant::now();
    let mut stack: Vec<(PathBuf, String, usize)> = vec![(root.clone(), String::new(), 0)];
    let mut subfolders = Vec::new();
    let mut items = Vec::new();
    let mut truncated = false;
    let mut visited = 0usize;

    while let Some((dir, rel_dir, depth)) = stack.pop() {
        if start.elapsed() > Duration::from_secs(6)
            || items.len() >= MAX_NOTES
            || visited >= MAX_SCANNED_ENTRIES
        {
            truncated = true;
            break;
        }
        let Ok(read_dir) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in read_dir.flatten() {
            visited += 1;
            if items.len() >= MAX_NOTES
                || visited >= MAX_SCANNED_ENTRIES
                || (visited.is_multiple_of(64) && start.elapsed() > Duration::from_secs(6))
            {
                truncated = true;
                break;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if sensitive(&path) || plain(&path, meta.is_dir()).is_err() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(".m2shelf-freenote-") || name.starts_with('.') {
                continue;
            }
            let rel_path = if rel_dir.is_empty() {
                name.clone()
            } else {
                format!("{rel_dir}/{name}")
            };
            if relative_parts(&rel_path, false).is_err() {
                continue;
            }
            if meta.is_dir() {
                if depth < MAX_DEPTH {
                    subfolders.push(rel_path.clone());
                    stack.push((path, rel_path, depth + 1));
                }
                continue;
            }
            if ensure_md_extension(&path).is_err() || meta.len() as usize > MAX_NOTE_BYTES {
                continue;
            }
            if let Some(ref filter) = folder_filter {
                if rel_dir != *filter && !rel_dir.starts_with(&format!("{filter}/")) {
                    continue;
                }
            }
            let Ok((meta, bytes)) = read_note_bytes(&path) else {
                continue;
            };
            let (body, _, _) = decode_note(&bytes);
            let title = note_title(&rel_path);
            if !needle.is_empty()
                && !title.to_lowercase().contains(&needle)
                && !body.to_lowercase().contains(&needle)
                && !rel_dir.to_lowercase().contains(&needle)
            {
                continue;
            }
            items.push(FreeNoteSummary {
                relative_path: rel_path,
                title,
                subfolder: rel_dir.clone(),
                excerpt: make_excerpt(&body),
                modified_at: crate::comics::modified(&meta),
                file_size: meta.len(),
                revision: file_revision(&meta, &bytes),
            });
        }
    }

    subfolders.sort_by(|a, b| crate::db::natural_cmp(a, b));
    if sort == Some("title") {
        items.sort_by(|a, b| {
            crate::db::natural_cmp(&a.title, &b.title)
                .then_with(|| a.relative_path.cmp(&b.relative_path))
        });
    } else {
        items.sort_by(|a, b| {
            b.modified_at
                .cmp(&a.modified_at)
                .then_with(|| crate::db::natural_cmp(&a.title, &b.title))
        });
    }
    let total = items.len();
    FreeNotesListing {
        root_key: root_key(&root),
        name: folder_display_name(&root),
        directory: Some(display),
        subfolders,
        items,
        total,
        truncated,
        unavailable: false,
    }
}

pub fn list_folders(
    db: &Database,
    app_dir: &Path,
    query: String,
    sort: Option<String>,
) -> AppResult<Vec<FreeNotesListing>> {
    let raw_dirs = get_directories(db)?;
    let mut listings = Vec::with_capacity(raw_dirs.len());
    for raw in raw_dirs {
        match validate_root(db, app_dir, Path::new(&raw)) {
            Ok(root) if fs::read_dir(&root).is_ok() => {
                let display = crate::db::display_path(&root);
                listings.push(list_notes_in_root(
                    display,
                    root,
                    &query,
                    None,
                    sort.as_deref(),
                ));
            }
            _ => {
                listings.push(FreeNotesListing {
                    root_key: root_key_from_str(&raw),
                    name: folder_display_name(Path::new(&raw)),
                    directory: Some(raw),
                    subfolders: Vec::new(),
                    items: Vec::new(),
                    total: 0,
                    truncated: false,
                    unavailable: true,
                });
            }
        }
    }
    Ok(listings)
}

pub fn list_notes(
    db: &Database,
    app_dir: &Path,
    query: String,
    subfolder: Option<String>,
    sort: Option<String>,
) -> AppResult<FreeNotesListing> {
    let Some((display, root)) = configured_root(db, app_dir)? else {
        return Ok(FreeNotesListing {
            root_key: String::new(),
            name: String::new(),
            directory: None,
            subfolders: Vec::new(),
            items: Vec::new(),
            total: 0,
            truncated: false,
            unavailable: false,
        });
    };
    Ok(list_notes_in_root(
        display,
        root,
        &query,
        subfolder,
        sort.as_deref(),
    ))
}

fn read_note_in_root(root: &Path, relative_path: &str) -> AppResult<FreeNoteDocument> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    let path = safe_existing_path(root, &normalized, false)?;
    let (meta, bytes) = read_note_bytes(&path)?;
    let (body, read_only, encoding) = decode_note(&bytes);
    Ok(FreeNoteDocument {
        root_key: root_key(root),
        read_only,
        encoding: encoding.to_string(),
        title: note_title(&normalized),
        subfolder: note_subfolder(&normalized),
        relative_path: normalized,
        body,
        modified_at: crate::comics::modified(&meta),
        revision: file_revision(&meta, &bytes),
    })
}

pub fn read_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
) -> AppResult<FreeNoteDocument> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    read_note_in_root(&root, relative_path)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn read_note(
    db: &Database,
    app_dir: &Path,
    relative_path: &str,
) -> AppResult<FreeNoteDocument> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    read_note_in_root(&root, relative_path)
}

fn atomic_write_markdown(destination: &Path, body: &str) -> AppResult<()> {
    if body.len() > MAX_NOTE_BYTES || body.contains('\0') {
        return Err("FREE_NOTE_LIMIT".into());
    }
    ensure_md_extension(destination)?;
    let parent = destination.parent().ok_or("FREE_NOTE_PATH")?;
    plain(parent, true).map_err(|_| "FREE_NOTE_PATH")?;
    if destination.exists() {
        plain(destination, false).map_err(|_| "FREE_NOTE_PATH")?;
    }
    let temporary = parent.join(format!(".m2shelf-freenote-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> AppResult<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|_| "FREE_NOTE_IO")?;
        file.write_all(body.as_bytes())
            .map_err(|_| "FREE_NOTE_IO")?;
        file.sync_all().map_err(|_| "FREE_NOTE_IO")?;
        drop(file);
        plain(parent, true).map_err(|_| "FREE_NOTE_PATH")?;
        replace(&temporary, destination).map_err(|_| "FREE_NOTE_IO".into())
    })();
    if temporary.exists() && plain(&temporary, false).is_ok() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

fn create_folder_in_root(
    root: &Path,
    parent_subfolder: &str,
    folder_name: &str,
) -> AppResult<String> {
    let clean_name = sanitize_segment(folder_name)?;
    let parent_parts = relative_parts(parent_subfolder, true)?;
    if parent_parts.len() >= MAX_DEPTH {
        return Err("FREE_NOTE_LIMIT".into());
    }
    let parent_rel = parent_parts.join("/");
    let parent_dir = if parent_rel.is_empty() {
        root.to_path_buf()
    } else {
        safe_existing_path(root, &parent_rel, true)?
    };
    let destination = parent_dir.join(&clean_name);
    if sensitive(&destination) {
        return Err("FREE_NOTE_PATH".into());
    }
    if destination.exists() {
        return Err("FREE_NOTE_EXISTS".into());
    }
    fs::create_dir(&destination).map_err(|_| "FREE_NOTE_IO")?;
    let canonical = fs::canonicalize(&destination).map_err(|_| "FREE_NOTE_PATH")?;
    if !canonical.starts_with(root) {
        return Err("FREE_NOTE_PATH".into());
    }
    Ok(if parent_rel.is_empty() {
        clean_name
    } else {
        format!("{parent_rel}/{clean_name}")
    })
}

pub fn create_folder_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    parent_subfolder: &str,
    folder_name: &str,
) -> AppResult<String> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    create_folder_in_root(&root, parent_subfolder, folder_name)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn create_folder(
    db: &Database,
    app_dir: &Path,
    parent_subfolder: &str,
    folder_name: &str,
) -> AppResult<String> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    create_folder_in_root(&root, parent_subfolder, folder_name)
}

fn delete_folder_in_root(root: &Path, subfolder: &str, allow_non_empty: bool) -> AppResult<()> {
    let normalized = relative_parts(subfolder, false)?.join("/");
    let target = safe_existing_path(root, &normalized, true)?;
    if target == root || !target.starts_with(root) || sensitive(&target) {
        return Err("FREE_NOTE_PATH".into());
    }
    let mut files: Vec<PathBuf> = Vec::new();
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(target.clone(), 0)];
    let mut scanned = 0usize;

    while let Some((dir, depth)) = stack.pop() {
        if depth > MAX_DEPTH + 2 {
            return Err("FREE_NOTE_LIMIT".into());
        }
        plain(&dir, true).map_err(|_| "FREE_NOTE_PATH")?;
        let entries = fs::read_dir(&dir).map_err(|_| "FREE_NOTE_IO")?;
        for entry in entries {
            let entry = entry.map_err(|_| "FREE_NOTE_IO")?;
            scanned += 1;
            if scanned > MAX_DELETE_FOLDER_ENTRIES {
                return Err("FREE_NOTE_LIMIT".into());
            }
            let path = entry.path();
            let meta = fs::symlink_metadata(&path).map_err(|_| "FREE_NOTE_IO")?;
            if sensitive(&path) || plain(&path, meta.is_dir()).is_err() {
                return Err("FREE_NOTE_PATH".into());
            }
            let canonical = fs::canonicalize(&path).map_err(|_| "FREE_NOTE_PATH")?;
            if !canonical.starts_with(&target) || sensitive(&canonical) {
                return Err("FREE_NOTE_PATH".into());
            }
            if meta.is_dir() {
                dirs.push(canonical.clone());
                stack.push((canonical, depth + 1));
            } else if meta.is_file() {
                files.push(canonical);
            } else {
                return Err("FREE_NOTE_PATH".into());
            }
        }
    }

    if (!files.is_empty() || !dirs.is_empty()) && !allow_non_empty {
        return Err("FREE_NOTE_FOLDER_NOT_EMPTY".into());
    }

    for file in &files {
        plain(file, false).map_err(|_| "FREE_NOTE_PATH")?;
        fs::remove_file(file).map_err(|_| "FREE_NOTE_IO")?;
    }
    for dir in dirs.iter().rev() {
        plain(dir, true).map_err(|_| "FREE_NOTE_PATH")?;
        fs::remove_dir(dir).map_err(|_| "FREE_NOTE_IO")?;
    }
    plain(&target, true).map_err(|_| "FREE_NOTE_PATH")?;
    fs::remove_dir(&target).map_err(|_| "FREE_NOTE_IO")?;
    Ok(())
}

pub fn delete_folder_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    subfolder: &str,
    allow_non_empty: bool,
) -> AppResult<()> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    delete_folder_in_root(&root, subfolder, allow_non_empty)
}

fn create_note_in_root(
    root: &Path,
    subfolder: &str,
    title: &str,
    initial_body: &str,
) -> AppResult<FreeNoteDocument> {
    if initial_body.len() > MAX_NOTE_BYTES || initial_body.contains('\0') {
        return Err("FREE_NOTE_LIMIT".into());
    }
    let clean_title = sanitize_segment(input_title(title))?;
    let folder_parts = relative_parts(subfolder, true)?;
    let folder_rel = folder_parts.join("/");
    let parent_dir = if folder_rel.is_empty() {
        root.to_path_buf()
    } else {
        safe_existing_path(root, &folder_rel, true)?
    };
    plain(&parent_dir, true).map_err(|_| "FREE_NOTE_PATH")?;
    let file_name = format!("{clean_title}.md");
    let destination = parent_dir.join(&file_name);
    let mut file = match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
    {
        Ok(f) => f,
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err("FREE_NOTE_EXISTS".into());
        }
        Err(_) => return Err("FREE_NOTE_IO".into()),
    };
    if let Err(err) = (|| -> AppResult<()> {
        file.write_all(initial_body.as_bytes())
            .map_err(|_| "FREE_NOTE_IO")?;
        file.sync_all().map_err(|_| "FREE_NOTE_IO")?;
        drop(file);
        plain(&destination, false).map_err(|_| "FREE_NOTE_PATH")?;
        Ok(())
    })() {
        let _ = fs::remove_file(&destination);
        return Err(err);
    }
    let rel_path = if folder_rel.is_empty() {
        file_name
    } else {
        format!("{folder_rel}/{file_name}")
    };
    read_note_in_root(root, &rel_path)
}

pub fn create_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    subfolder: &str,
    title: &str,
    initial_body: &str,
) -> AppResult<FreeNoteDocument> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    create_note_in_root(&root, subfolder, title, initial_body)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn create_note(
    db: &Database,
    app_dir: &Path,
    subfolder: &str,
    title: &str,
    initial_body: &str,
) -> AppResult<FreeNoteDocument> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    create_note_in_root(&root, subfolder, title, initial_body)
}

fn save_note_in_root(
    root: &Path,
    relative_path: &str,
    body: &str,
    expected_revision: &str,
) -> AppResult<FreeNoteDocument> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    let path = safe_existing_path(root, &normalized, false)?;
    let (meta, current_bytes) = read_note_bytes(&path)?;
    if std::str::from_utf8(&current_bytes).is_err() {
        return Err("FREE_NOTE_ENCODING".into());
    }
    let current_rev = file_revision(&meta, &current_bytes);
    if expected_revision.is_empty() || current_rev != expected_revision {
        return Err("FREE_NOTE_CONFLICT".into());
    }
    atomic_write_markdown(&path, body)?;
    let saved = read_note_in_root(root, &normalized)?;
    // An external editor may replace the file between our atomic write and its
    // receipt read. Never acknowledge different text as the submitted draft.
    if saved.read_only || saved.body != body {
        return Err("FREE_NOTE_CONFLICT".into());
    }
    Ok(saved)
}

pub fn save_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
    body: &str,
    expected_revision: &str,
) -> AppResult<FreeNoteDocument> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    save_note_in_root(&root, relative_path, body, expected_revision)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn save_note(
    db: &Database,
    app_dir: &Path,
    relative_path: &str,
    body: &str,
    expected_revision: &str,
) -> AppResult<FreeNoteDocument> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    save_note_in_root(&root, relative_path, body, expected_revision)
}

fn rename_note_in_root(
    root: &Path,
    relative_path: &str,
    new_title: &str,
) -> AppResult<FreeNoteDocument> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    let source = safe_existing_path(root, &normalized, false)?;
    let clean_title = sanitize_segment(input_title(new_title))?;
    let subfolder = note_subfolder(&normalized);
    let new_file_name = format!("{clean_title}.md");
    let new_rel = if subfolder.is_empty() {
        new_file_name.clone()
    } else {
        format!("{subfolder}/{new_file_name}")
    };
    if new_rel.eq_ignore_ascii_case(&normalized) && new_rel == normalized {
        return read_note_in_root(root, &normalized);
    }
    let parent = source.parent().ok_or("FREE_NOTE_PATH")?;
    let destination = parent.join(&new_file_name);
    if destination.exists() && !new_rel.eq_ignore_ascii_case(&normalized) {
        return Err("FREE_NOTE_EXISTS".into());
    }
    fs::rename(&source, &destination).map_err(|_| "FREE_NOTE_IO")?;
    read_note_in_root(root, &new_rel)
}

pub fn rename_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
    new_title: &str,
) -> AppResult<FreeNoteDocument> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    rename_note_in_root(&root, relative_path, new_title)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn rename_note(
    db: &Database,
    app_dir: &Path,
    relative_path: &str,
    new_title: &str,
) -> AppResult<FreeNoteDocument> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    rename_note_in_root(&root, relative_path, new_title)
}

fn delete_note_in_root(root: &Path, relative_path: &str, expected_revision: &str) -> AppResult<()> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    let path = safe_existing_path(root, &normalized, false)?;
    let (meta, current_bytes) = read_note_bytes(&path)?;
    if expected_revision.is_empty() || file_revision(&meta, &current_bytes) != expected_revision {
        return Err("FREE_NOTE_CONFLICT".into());
    }
    fs::remove_file(&path).map_err(|_| "FREE_NOTE_IO")?;
    Ok(())
}

pub fn delete_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
    expected_revision: &str,
) -> AppResult<()> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    delete_note_in_root(&root, relative_path, expected_revision)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn delete_note(
    db: &Database,
    app_dir: &Path,
    relative_path: &str,
    expected_revision: &str,
) -> AppResult<()> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    delete_note_in_root(&root, relative_path, expected_revision)
}

fn reveal_note_in_root(root: &Path, relative_path: &str) -> AppResult<()> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    let path = safe_existing_path(root, &normalized, false)?;
    crate::player::reveal(Path::new(&crate::db::display_path(&path)))
        .map_err(|_| "FREE_NOTE_IO".into())
}

pub fn reveal_note_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
) -> AppResult<()> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    reveal_note_in_root(&root, relative_path)
}

fn validate_external_note_in_root(root: &Path, relative_path: &str) -> AppResult<PathBuf> {
    let normalized = relative_parts(relative_path, false)?.join("/");
    if !normalized.to_ascii_lowercase().ends_with(".md") {
        return Err("FREE_NOTE_INVALID_NAME".into());
    }
    safe_existing_path(root, &normalized, false)
}

fn open_note_external_in_root(root: &Path, relative_path: &str) -> AppResult<()> {
    let path = validate_external_note_in_root(root, relative_path)?;
    crate::player::open_with_default_application(Path::new(&crate::db::display_path(&path)))
        .map_err(|_| "FREE_NOTE_IO".into())
}

pub fn open_note_external_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    relative_path: &str,
) -> AppResult<()> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    open_note_external_in_root(&root, relative_path)
}

fn percent_decode_utf8(raw: &str) -> AppResult<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("FREE_NOTE_ASSET".into());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| "FREE_NOTE_ASSET")?;
            let val = u8::from_str_radix(hex, 16).map_err(|_| "FREE_NOTE_ASSET")?;
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "FREE_NOTE_ASSET".into())
}

fn resolve_relative_asset(note_rel: &str, asset_raw: &str) -> AppResult<Vec<String>> {
    let stripped = asset_raw
        .trim()
        .trim_matches(|c| c == '<' || c == '>')
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if stripped.is_empty()
        || stripped.len() > 2048
        || stripped.starts_with(['/', '\\'])
        || stripped.contains([':', '\0', '<', '>', '"', '|', '?', '*'])
    {
        return Err("FREE_NOTE_ASSET".into());
    }
    let decoded = percent_decode_utf8(stripped)?;
    if decoded.starts_with(['/', '\\'])
        || decoded.contains([':', '\0', '<', '>', '"', '|', '?', '*'])
    {
        return Err("FREE_NOTE_ASSET".into());
    }
    let mut parts: Vec<String> = match note_rel.rsplit_once('/') {
        Some((dir, _)) if !dir.is_empty() => dir.split('/').map(ToOwned::to_owned).collect(),
        _ => Vec::new(),
    };
    for seg in decoded.split(['/', '\\']) {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if parts.pop().is_none() {
                return Err("FREE_NOTE_ASSET".into());
            }
            continue;
        }
        if seg.ends_with(['.', ' ']) || seg.starts_with(".m2shelf-freenote-") {
            return Err("FREE_NOTE_ASSET".into());
        }
        parts.push(seg.to_string());
    }
    if parts.is_empty() || parts.len() > MAX_DEPTH + 4 {
        return Err("FREE_NOTE_ASSET".into());
    }
    Ok(parts)
}

fn read_note_asset_in_root(
    root: &Path,
    note_relative_path: &str,
    asset_relative_path: &str,
) -> AppResult<Vec<u8>> {
    let note_norm = relative_parts(note_relative_path, false)?.join("/");
    let _ = safe_existing_path(root, &note_norm, false)?;
    let asset_parts = resolve_relative_asset(&note_norm, asset_relative_path)?;
    let mut path = root.to_path_buf();
    for seg in &asset_parts {
        plain(&path, true).map_err(|_| "FREE_NOTE_ASSET")?;
        path.push(seg);
        if sensitive(&path) {
            return Err("FREE_NOTE_ASSET".into());
        }
    }
    plain(&path, false).map_err(|_| "FREE_NOTE_ASSET")?;
    let resolved = fs::canonicalize(&path).map_err(|_| "FREE_NOTE_ASSET")?;
    if !resolved.starts_with(root) || sensitive(&resolved) {
        return Err("FREE_NOTE_ASSET".into());
    }
    let file = fs::File::open(&resolved).map_err(|_| "FREE_NOTE_ASSET")?;
    let meta = file.metadata().map_err(|_| "FREE_NOTE_ASSET")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("FREE_NOTE_ASSET".into());
        }
    }
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_ASSET_BYTES as u64 {
        return Err("FREE_NOTE_ASSET".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_ASSET_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "FREE_NOTE_ASSET")?;
    if bytes.is_empty() || bytes.len() > MAX_ASSET_BYTES {
        return Err("FREE_NOTE_ASSET".into());
    }
    crate::screenshot_gallery::dimensions(&bytes).map_err(|_| "FREE_NOTE_ASSET")?;
    Ok(bytes)
}

pub fn read_note_asset_for_root(
    db: &Database,
    app_dir: &Path,
    expected_root_key: &str,
    note_relative_path: &str,
    asset_relative_path: &str,
) -> AppResult<Vec<u8>> {
    let (_, root) = resolve_root_by_key(db, app_dir, expected_root_key)?;
    read_note_asset_in_root(&root, note_relative_path, asset_relative_path)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn read_note_asset(
    db: &Database,
    app_dir: &Path,
    note_relative_path: &str,
    asset_relative_path: &str,
) -> AppResult<Vec<u8>> {
    let Some((_, root)) = configured_root(db, app_dir)? else {
        return Err("FREE_NOTE_NOT_CONFIGURED".into());
    };
    read_note_asset_in_root(&root, note_relative_path, asset_relative_path)
}

pub fn read_external_file(path_str: &str) -> AppResult<FreeNoteDocument> {
    let trimmed = path_str.trim();
    let path = Path::new(trimmed);
    if trimmed.is_empty()
        || !path.is_absolute()
        || path.as_os_str().len() > 32768
        || sensitive(path)
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err("FREE_NOTE_PATH".into());
    }
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(Component::Prefix(p))
            if matches!(
                p.kind(),
                std::path::Prefix::Disk(_)
                    | std::path::Prefix::VerbatimDisk(_)
                    | std::path::Prefix::UNC(_, _)
                    | std::path::Prefix::VerbatimUNC(_, _)
            )
    ) {
        return Err("FREE_NOTE_PATH".into());
    }
    if let Some(parent) = path.parent() {
        for ancestor in parent.ancestors() {
            plain(ancestor, true).map_err(|_| "FREE_NOTE_PATH")?;
        }
    }
    plain(path, false).map_err(|_| "FREE_NOTE_NOT_FOUND")?;
    let resolved = fs::canonicalize(path).map_err(|_| "FREE_NOTE_NOT_FOUND")?;
    if sensitive(&resolved) {
        return Err("FREE_NOTE_PATH".into());
    }
    let ext = resolved
        .extension()
        .and_then(|s| s.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if !matches!(ext.as_str(), "md" | "markdown" | "txt") {
        return Err("FREE_NOTE_PATH".into());
    }
    let (meta, bytes) = read_note_bytes(&resolved)?;
    let (body, _, encoding) = decode_note(&bytes);
    let display = crate::db::display_path(&resolved);
    let file_name = resolved
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| display.clone());
    let title = strip_ascii_extension(&file_name, ".markdown");
    let title = strip_ascii_extension(title, ".md");
    let title = strip_ascii_extension(title, ".txt").to_string();
    Ok(FreeNoteDocument {
        root_key: EXTERNAL_READONLY_ROOT_KEY.into(),
        read_only: true,
        encoding: encoding.to_string(),
        relative_path: display,
        title,
        subfolder: resolved
            .parent()
            .map(crate::db::display_path)
            .unwrap_or_default(),
        body,
        modified_at: crate::comics::modified(&meta),
        revision: file_revision(&meta, &bytes),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_notes_crud_and_root_exclusion_work_atomically() {
        let parent = std::env::current_dir()
            .unwrap()
            .join("target/free-notes-tests");
        fs::create_dir_all(&parent).unwrap();
        let temp = tempfile::Builder::new()
            .prefix("synthetic-")
            .tempdir_in(parent)
            .unwrap();
        let app = temp.path().join("app");
        let media = temp.path().join("media");
        let notes_dir = temp.path().join("notes");
        for dir in [&app, &media, &notes_dir] {
            fs::create_dir(dir).unwrap();
        }
        let db = Database::new(app.join("test.db"));
        db.migrate().unwrap();
        db.connect()
            .unwrap()
            .execute(
                "INSERT INTO library_roots(path,display_name) VALUES(?1,'Media')",
                [media.to_str().unwrap()],
            )
            .unwrap();

        // Must reject library root and app data dir
        assert!(set_directory(&db, &app, Some(media.to_string_lossy().into())).is_err());
        assert!(set_directory(&db, &app, Some(app.to_string_lossy().into())).is_err());

        // Accept clean independent folder
        let set = set_directory(&db, &app, Some(notes_dir.to_string_lossy().into())).unwrap();
        assert!(set.is_some());

        let sub = create_folder(&db, &app, "", "灵感草稿").unwrap();
        assert_eq!(sub, "灵感草稿");
        let created = create_note(&db, &app, "灵感草稿", "配色笔记", "# 配色\n森下红").unwrap();
        assert_eq!(created.relative_path, "灵感草稿/配色笔记.md");
        assert_eq!(created.title, "配色笔记");

        // Conflict rejection on stale revision
        assert!(save_note(&db, &app, &created.relative_path, "new", "stale-rev").is_err());
        let saved = save_note(
            &db,
            &app,
            &created.relative_path,
            "# 配色\n森下红 #a13436",
            &created.revision,
        )
        .unwrap();
        assert!(saved.body.contains("#a13436"));

        let listed = list_notes(&db, &app, "森下红".into(), None, None).unwrap();
        assert_eq!(listed.items.len(), 1);
        assert_eq!(listed.subfolders, vec!["灵感草稿".to_string()]);

        let renamed = rename_note(&db, &app, &saved.relative_path, "最终配色").unwrap();
        assert_eq!(renamed.relative_path, "灵感草稿/最终配色.md");

        delete_note(&db, &app, &renamed.relative_path, &renamed.revision).unwrap();
        assert!(read_note(&db, &app, &renamed.relative_path).is_err());
    }
    fn notes_fixture() -> (tempfile::TempDir, Database, PathBuf, PathBuf) {
        let parent = std::env::current_dir()
            .unwrap()
            .join("target/free-notes-tests");
        fs::create_dir_all(&parent).unwrap();
        let temp = tempfile::Builder::new()
            .prefix("reliability-")
            .tempdir_in(parent)
            .unwrap();
        let app = temp.path().join("app");
        let notes = temp.path().join("notes");
        fs::create_dir(&app).unwrap();
        fs::create_dir(&notes).unwrap();
        let db = Database::new(app.join("test.db"));
        db.migrate().unwrap();
        set_directory(&db, &app, Some(notes.to_string_lossy().into_owned())).unwrap();
        (temp, db, app, notes)
    }

    #[test]
    fn free_notes_unicode_titles_and_ascii_extensions_never_split_utf8() {
        let (_temp, db, app, _notes) = notes_fixture();
        for (index, (title, expected)) in [
            ("规范v2", "规范v2"),
            ("📚草稿v2", "📚草稿v2"),
            ("计划.MD", "计划"),
            ("规范mD.Md", "规范mD"),
            ("手册.TXT", "手册"),
            ("文档.txt", "文档"),
        ]
        .into_iter()
        .enumerate()
        {
            assert_eq!(input_title(title), expected);
            assert_eq!(note_title(&format!("{expected}.MD")), expected);
            let created = create_note(&db, &app, "", title, "# 合成测试").unwrap();
            assert_eq!(created.title, expected);
            let renamed = rename_note(
                &db,
                &app,
                &created.relative_path,
                &format!("📖规范v{index}.mD"),
            )
            .unwrap();
            assert_eq!(renamed.title, format!("📖规范v{index}"));
        }
        assert_eq!(strip_ascii_extension("规范v2", ".md"), "规范v2");
        assert_eq!(strip_ascii_extension("📚", ".txt"), "📚");
        assert!(create_note(&db, &app, "", ".MD", "").is_err());
    }

    #[test]
    fn free_notes_legacy_encoding_is_readable_but_never_writable() {
        let (_temp, db, app, notes) = notes_fixture();
        for (file, text, codec, encoding) in [
            (
                "gbk.md",
                "# 中文规范\n保持原始字节",
                encoding_rs::GBK,
                "GB18030",
            ),
            (
                "sjis.md",
                "# 日本語のメモ\nこんにちは",
                encoding_rs::SHIFT_JIS,
                "Shift_JIS",
            ),
        ] {
            let (bytes, _, had_errors) = codec.encode(text);
            assert!(!had_errors);
            fs::write(notes.join(file), &bytes).unwrap();
            let doc = read_note(&db, &app, file).unwrap();
            assert!(doc.read_only);
            assert_eq!(doc.encoding, encoding);
            assert_eq!(doc.body, text);
            assert_eq!(
                save_note(&db, &app, file, "overwritten", &doc.revision).unwrap_err(),
                "FREE_NOTE_ENCODING"
            );
            assert_eq!(
                save_note(&db, &app, file, "overwritten", "").unwrap_err(),
                "FREE_NOTE_ENCODING"
            );
            assert_eq!(fs::read(notes.join(file)).unwrap(), bytes.as_ref());
        }
        let listed = list_notes(&db, &app, "こんにちは".into(), None, None).unwrap();
        assert_eq!(listed.items.len(), 1);
        assert_eq!(listed.items[0].relative_path, "sjis.md");
        let utf16 = [0xff, 0xfe, 0x41, 0x00];
        assert_eq!(decode_note(&utf16), ("A".into(), true, "UTF-16LE"));
        assert!(decode_note(&[0xff]).1);
        let utf8 = create_note(&db, &app, "", "UTF8", "# 安全").unwrap();
        assert!(!utf8.read_only);
        assert_eq!(utf8.encoding, "UTF-8");
    }

    #[test]
    fn free_notes_empty_revision_and_changed_root_fail_closed() {
        let (temp, db, app, notes) = notes_fixture();
        let created = create_note(&db, &app, "", "original", "original").unwrap();
        let listing = list_notes(&db, &app, "".into(), None, None).unwrap();
        assert_eq!(created.root_key, listing.root_key);
        validate_root_key(&db, &app, &created.root_key).unwrap();
        assert!(validate_root_key(&db, &app, "").is_err());
        assert_eq!(
            save_note(&db, &app, &created.relative_path, "wrong", "").unwrap_err(),
            "FREE_NOTE_CONFLICT"
        );
        assert_eq!(
            delete_note(&db, &app, &created.relative_path, "").unwrap_err(),
            "FREE_NOTE_CONFLICT"
        );
        assert_eq!(
            fs::read_to_string(notes.join(&created.relative_path)).unwrap(),
            "original"
        );
        let other = temp.path().join("other-notes");
        fs::create_dir(&other).unwrap();
        set_directory(&db, &app, Some(other.to_string_lossy().into_owned())).unwrap();
        assert_eq!(
            validate_root_key(&db, &app, &created.root_key).unwrap_err(),
            "FREE_NOTE_ROOT_CHANGED"
        );
    }

    #[test]
    fn free_notes_local_asset_and_external_readonly_respect_containment() {
        let (temp, db, app, notes) = notes_fixture();
        let sub = notes.join("sub");
        let assets = sub.join("images");
        fs::create_dir_all(&assets).unwrap();
        let img = image::RgbaImage::from_pixel(4, 4, image::Rgba([161, 52, 54, 255]));
        img.save(assets.join("sample frame.png")).unwrap();
        let note = create_note(
            &db,
            &app,
            "sub",
            "with-asset",
            "![shot](./images/sample%20frame.png)",
        )
        .unwrap();
        let bytes = read_note_asset(
            &db,
            &app,
            &note.relative_path,
            "./images/sample%20frame.png",
        )
        .unwrap();
        assert!(!bytes.is_empty());

        // Path escape and external scheme attempts must be rejected
        let outside = temp.path().join("outside.png");
        img.save(&outside).unwrap();
        assert_eq!(
            read_note_asset(&db, &app, &note.relative_path, "../../outside.png").unwrap_err(),
            "FREE_NOTE_ASSET"
        );
        assert_eq!(
            read_note_asset(&db, &app, &note.relative_path, "https://example.com/a.png")
                .unwrap_err(),
            "FREE_NOTE_ASSET"
        );

        // External standalone markdown opens read-only
        let standalone = temp.path().join("standalone.md");
        fs::write(&standalone, "# Standalone\n\nRead only copy").unwrap();
        let ext_doc = read_external_file(&standalone.to_string_lossy()).unwrap();
        assert!(ext_doc.read_only);
        assert_eq!(ext_doc.root_key, EXTERNAL_READONLY_ROOT_KEY);
        assert_eq!(ext_doc.title, "standalone");
        assert!(ext_doc.body.contains("Read only copy"));
        assert!(read_external_file(&outside.to_string_lossy()).is_err());
    }

    #[test]
    fn free_notes_multi_folder_management_and_safe_subfolder_delete() {
        let parent = std::env::current_dir()
            .unwrap()
            .join("target/free-notes-tests");
        fs::create_dir_all(&parent).unwrap();
        let temp = tempfile::Builder::new()
            .prefix("multi-folder-")
            .tempdir_in(parent)
            .unwrap();
        let app = temp.path().join("app");
        let dir_a = temp.path().join("StudioNotes");
        let dir_b = temp.path().join("ScriptIdeas");
        let nested_in_a = dir_a.join("Nested");
        for dir in [&app, &dir_a, &dir_b, &nested_in_a] {
            fs::create_dir(dir).unwrap();
        }
        let db = Database::new(app.join("test.db"));
        db.migrate().unwrap();

        // Add two independent local folders
        let info_a = add_folder(&db, &app, dir_a.to_string_lossy().into_owned()).unwrap();
        assert_eq!(info_a.name, "StudioNotes");
        let info_b = add_folder(&db, &app, dir_b.to_string_lossy().into_owned()).unwrap();
        assert_eq!(info_b.name, "ScriptIdeas");
        assert_ne!(info_a.root_key, info_b.root_key);

        // Reject duplicate and nested overlapping folders
        assert_eq!(
            add_folder(&db, &app, dir_a.to_string_lossy().into_owned()).unwrap_err(),
            "FREE_NOTE_FOLDER_EXISTS"
        );
        assert_eq!(
            add_folder(&db, &app, nested_in_a.to_string_lossy().into_owned()).unwrap_err(),
            "FREE_NOTE_FOLDER_OVERLAP"
        );

        // Create notes and subfolders independently per root_key
        let note_a = create_note_for_root(&db, &app, &info_a.root_key, "", "Alpha", "# A").unwrap();
        let sub_b = create_folder_for_root(&db, &app, &info_b.root_key, "", "Drafts").unwrap();
        assert_eq!(sub_b, "Drafts");
        let note_b =
            create_note_for_root(&db, &app, &info_b.root_key, "Drafts", "Beta", "# B").unwrap();
        assert_eq!(note_a.root_key, info_a.root_key);
        assert_eq!(note_b.root_key, info_b.root_key);
        assert_eq!(note_b.relative_path, "Drafts/Beta.md");

        let folders = list_folders(&db, &app, String::new(), None).unwrap();
        assert_eq!(folders.len(), 2);
        assert_eq!(folders[0].items.len(), 1);
        assert_eq!(folders[1].items.len(), 1);
        assert_eq!(folders[1].subfolders, vec!["Drafts".to_string()]);

        // Safe subfolder delete: reject root itself and non-empty unless confirmed
        assert_eq!(
            delete_folder_for_root(&db, &app, &info_b.root_key, "", true).unwrap_err(),
            "FREE_NOTE_PATH"
        );
        assert_eq!(
            delete_folder_for_root(&db, &app, &info_b.root_key, "../StudioNotes", true)
                .unwrap_err(),
            "FREE_NOTE_PATH"
        );
        assert_eq!(
            delete_folder_for_root(&db, &app, &info_b.root_key, "Drafts", false).unwrap_err(),
            "FREE_NOTE_FOLDER_NOT_EMPTY"
        );
        delete_folder_for_root(&db, &app, &info_b.root_key, "Drafts", true).unwrap();
        assert!(!dir_b.join("Drafts").exists());

        // Removing a folder unlinks only and never deletes files on disk
        remove_folder(&db, &info_a.root_key).unwrap();
        assert!(dir_a.join("Alpha.md").exists());
        assert_eq!(
            read_note_for_root(&db, &app, &info_a.root_key, "Alpha.md").unwrap_err(),
            "FREE_NOTE_ROOT_CHANGED"
        );
        let remaining = list_folders(&db, &app, String::new(), None).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].root_key, info_b.root_key);

        // Unavailable/missing folder on disk is still reported and removable
        fs::remove_dir_all(&dir_b).unwrap();
        let after_missing = list_folders(&db, &app, String::new(), None).unwrap();
        assert_eq!(after_missing.len(), 1);
        assert!(after_missing[0].unavailable);
        remove_folder(&db, &after_missing[0].root_key).unwrap();
        assert!(list_folders(&db, &app, String::new(), None)
            .unwrap()
            .is_empty());
        assert_eq!(get_directory(&db).unwrap(), None);
    }

    #[test]
    fn external_note_open_validation_rejects_traversal_and_non_markdown() {
        let (_temp, _db, _app, root) = notes_fixture();
        let md = root.join("Draft.md");
        let exe = root.join("tool.exe");
        fs::write(&md, "# ok").unwrap();
        fs::write(&exe, b"MZ").unwrap();

        let canonical_root = fs::canonicalize(&root).unwrap();
        assert!(validate_external_note_in_root(&canonical_root, "Draft.md").is_ok());
        assert!(validate_external_note_in_root(&canonical_root, "tool.exe").is_err());
        assert!(validate_external_note_in_root(&canonical_root, "../Draft.md").is_err());
        assert!(validate_external_note_in_root(&canonical_root, "Missing.md").is_err());
    }
}
