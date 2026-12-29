//! Streaming read-only audio transport (`m2audio://` with HTTP 206 Range), lossless metadata
//! inspection (FLAC/MP3/WAV/M4A/OGG/OPUS), embedded/folder artwork, CUE sheet tracks, and LRC lyrics.
//! Every access validates Root containment and Windows opened-handle identity; source media stays strictly read-only.

use crate::{
    db::{self, AppResult, Database},
    AppState,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        OnceLock,
    },
};
use tauri::{
    http::{header, Request, Response, StatusCode},
    Manager,
};

pub const MAX_AUDIO_PREVIEW_BYTES: u64 = 80 * 1024 * 1024;
pub const MAX_AUDIO_STREAM_BYTES: u64 = 4 * 1024 * 1024 * 1024;
pub const MAX_AUDIO_STREAM_CHUNK: u64 = 2 * 1024 * 1024;
const MAX_COVER_BYTES: usize = 8 * 1024 * 1024;
const MAX_SIDECAR_TEXT_BYTES: u64 = 512 * 1024;
const MAX_CUE_SCAN_FILES: usize = 32;
const MAX_LYRIC_LINES: usize = 2_000;
const MAX_CUE_TRACKS: usize = 199;

pub fn is_previewable_audio_extension(ext: &str) -> bool {
    matches!(
        ext.trim_start_matches('.').to_ascii_lowercase().as_str(),
        "mp3" | "flac" | "wav" | "m4a" | "aac" | "ogg" | "opus" | "webm"
    )
}

pub fn mime_for_audio_extension(ext: &str) -> &'static str {
    match ext.trim_start_matches('.').to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "ogg" => "audio/ogg",
        "opus" => "audio/opus",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSourceInput {
    pub source_kind: String,
    pub resource_file_id: Option<i64>,
    pub folder_id: Option<i64>,
    pub relative_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time: f64,
    pub text: String,
    pub translation: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioCueTrack {
    pub track_number: u32,
    pub title: String,
    pub performer: String,
    pub start_sec: f64,
    pub end_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackMetadata {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub duration_secs: Option<f64>,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u32>,
    pub bitrate_kbps: Option<u32>,
    pub channels: Option<u32>,
    pub codec: String,
    pub file_size: u64,
    pub has_cover: bool,
    pub lyrics: Vec<LyricLine>,
    pub cue_tracks: Vec<AudioCueTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedCueAlbum {
    pub album_title: String,
    pub album_performer: String,
    pub source_kind: String,
    pub resource_file_id: Option<i64>,
    pub folder_id: Option<i64>,
    pub relative_path: Option<String>,
    pub file_name: String,
    pub extension: String,
    pub file_size: u64,
    pub tracks: Vec<AudioCueTrack>,
}

struct OpenedAudio {
    file: File,
    path: PathBuf,
    root: PathBuf,
    size: u64,
    extension: String,
    file_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ProtocolTarget {
    AudioResource(i64),
    AudioWorkspace(i64, String),
    CoverResource(i64),
    CoverWorkspace(i64, String),
}

fn is_plain_non_reparse(path: &Path, expect_dir: bool) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() {
        return false;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return false;
        }
    }
    if expect_dir {
        meta.is_dir()
    } else {
        meta.is_file()
    }
}

fn dir_key(path: &Path) -> String {
    let normalized = crate::db::display_path(path)
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    #[cfg(windows)]
    {
        normalized.to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        normalized
    }
}

fn validate_contained_file(
    path: &Path,
    root: &Path,
    expected_size: Option<u64>,
    max_bytes: u64,
) -> AppResult<(File, PathBuf, PathBuf, u64)> {
    if !is_plain_non_reparse(path, false) {
        return Err("AUDIO_OUTSIDE_ROOT".into());
    }
    let canonical_root = fs::canonicalize(root).map_err(|_| "AUDIO_READ_FAILED")?;
    let resolved = fs::canonicalize(path).map_err(|_| "AUDIO_READ_FAILED")?;
    if !resolved.starts_with(&canonical_root) {
        return Err("AUDIO_OUTSIDE_ROOT".into());
    }
    let file = File::open(&resolved).map_err(|_| "AUDIO_READ_FAILED")?;
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
        let mut buffer = vec![0u16; 32_768];
        let length = unsafe {
            GetFinalPathNameByHandleW(
                file.as_raw_handle(),
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                0,
            )
        };
        if length == 0 || length as usize >= buffer.len() {
            return Err("AUDIO_READ_FAILED".into());
        }
        let actual = PathBuf::from(String::from_utf16_lossy(&buffer[..length as usize]));
        if !actual.starts_with(&canonical_root) {
            return Err("AUDIO_OUTSIDE_ROOT".into());
        }
    }
    let meta = file.metadata().map_err(|_| "AUDIO_READ_FAILED")?;
    if !meta.is_file() {
        return Err("AUDIO_READ_FAILED".into());
    }
    let len = meta.len();
    if len == 0 || len > max_bytes {
        return Err("AUDIO_PREVIEW_TOO_LARGE".into());
    }
    if let Some(expected) = expected_size {
        if expected > 0 && len != expected {
            return Err("AUDIO_FILE_CHANGED".into());
        }
    }
    Ok((file, resolved, canonical_root, len))
}

fn lookup_resource_audio_row(
    database: &Database,
    resource_file_id: i64,
) -> AppResult<(i64, String, String, String, i64, String)> {
    database.read_snapshot(|c| {
        let (node_id, absolute_path, file_name, extension, file_size): (
            i64,
            String,
            String,
            String,
            i64,
        ) = c
            .query_row(
                "SELECT node_id, absolute_path, file_name, extension, file_size FROM resource_files WHERE id=?1",
                [resource_file_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .map_err(|_| "AUDIO_NOT_FOUND".to_string())?;
        db::ensure_node_visible_conn(c, node_id)?;
        let root_path: String = c
            .query_row(
                "SELECT r.path FROM nodes n JOIN library_roots r ON r.id=n.library_root_id WHERE n.id=?1",
                [node_id],
                |r| r.get(0),
            )
            .map_err(|_| "AUDIO_NOT_FOUND".to_string())?;
        Ok((node_id, absolute_path, file_name, extension, file_size, root_path))
    })
}

fn open_resource_audio(
    database: &Database,
    resource_file_id: i64,
    max_bytes: u64,
) -> AppResult<OpenedAudio> {
    let (_node_id, absolute_path, file_name, extension, file_size, root_path) =
        lookup_resource_audio_row(database, resource_file_id)?;
    if !is_previewable_audio_extension(&extension) {
        return Err("AUDIO_UNSUPPORTED".into());
    }
    if file_size < 0 || file_size as u64 > max_bytes {
        return Err("AUDIO_PREVIEW_TOO_LARGE".into());
    }
    let (file, resolved, canonical_root, len) = validate_contained_file(
        Path::new(&absolute_path),
        Path::new(&root_path),
        Some(file_size as u64),
        max_bytes,
    )?;
    Ok(OpenedAudio {
        file,
        path: resolved,
        root: canonical_root,
        size: len,
        extension: extension.trim_start_matches('.').to_ascii_lowercase(),
        file_name,
    })
}

fn open_workspace_audio(
    database: &Database,
    folder_id: i64,
    relative_path: &str,
    max_bytes: u64,
) -> AppResult<OpenedAudio> {
    let (file, path, root, size, extension) =
        crate::workspace_files::open_checked_file(database, folder_id, relative_path)
            .map_err(|_| "AUDIO_READ_FAILED".to_string())?;
    if !is_previewable_audio_extension(&extension) {
        return Err("AUDIO_UNSUPPORTED".into());
    }
    if size == 0 || size > max_bytes {
        return Err("AUDIO_PREVIEW_TOO_LARGE".into());
    }
    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(OpenedAudio {
        file,
        path,
        root,
        size,
        extension,
        file_name,
    })
}

fn open_source(database: &Database, input: &AudioSourceInput) -> AppResult<OpenedAudio> {
    match input.source_kind.as_str() {
        "RESOURCE" => {
            let id = input.resource_file_id.ok_or("AUDIO_NOT_FOUND")?;
            if id <= 0 {
                return Err("AUDIO_NOT_FOUND".into());
            }
            open_resource_audio(database, id, MAX_AUDIO_STREAM_BYTES)
        }
        "WORKSPACE" => {
            let folder_id = input.folder_id.ok_or("AUDIO_NOT_FOUND")?;
            let rel = input.relative_path.as_deref().ok_or("AUDIO_NOT_FOUND")?;
            if folder_id <= 0 || rel.is_empty() {
                return Err("AUDIO_NOT_FOUND".into());
            }
            open_workspace_audio(database, folder_id, rel, MAX_AUDIO_STREAM_BYTES)
        }
        _ => Err("AUDIO_UNSUPPORTED".into()),
    }
}

/// Legacy compatibility IPC (capped at 80 MiB). Primary playback uses streaming `m2audio://`.
pub fn read_resource_audio(database: &Database, resource_file_id: i64) -> AppResult<Vec<u8>> {
    let opened = open_resource_audio(database, resource_file_id, MAX_AUDIO_PREVIEW_BYTES)?;
    let mut bytes = Vec::with_capacity(opened.size as usize);
    opened
        .file
        .take(MAX_AUDIO_PREVIEW_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "AUDIO_READ_FAILED")?;
    if bytes.len() as u64 > MAX_AUDIO_PREVIEW_BYTES {
        return Err("AUDIO_PREVIEW_TOO_LARGE".into());
    }
    Ok(bytes)
}

// ============================================================================
// HTTP 206 Range Parsing & `m2audio://` Custom Protocol
// ============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParsedRange {
    Range(u64, u64),
    Unsatisfiable,
}

fn parse_byte_range(header_val: &str, total: u64) -> Option<ParsedRange> {
    if total == 0 {
        return Some(ParsedRange::Unsatisfiable);
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_str, end_str) = first.split_once('-')?;
    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 {
            return Some(ParsedRange::Unsatisfiable);
        }
        let start = total.saturating_sub(suffix);
        let end = total - 1;
        return Some(ParsedRange::Range(start, end));
    }

    let start: u64 = start_str.parse().ok()?;
    if start >= total {
        return Some(ParsedRange::Unsatisfiable);
    }
    let end = if end_str.is_empty() {
        total - 1
    } else {
        let parsed: u64 = end_str.parse().ok()?;
        if parsed < start {
            return Some(ParsedRange::Unsatisfiable);
        }
        parsed.min(total - 1)
    };
    Some(ParsedRange::Range(start, end))
}

fn parse_protocol_request(request: &Request<Vec<u8>>) -> Option<ProtocolTarget> {
    if !matches!(request.method().as_str(), "GET" | "HEAD")
        || !request.body().is_empty()
        || request.uri().to_string().len() > 2048
    {
        return None;
    }
    let url = reqwest::Url::parse(&request.uri().to_string()).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    if !(matches!(url.scheme(), "http" | "https") && url.host_str() == Some("m2audio.localhost")
        || url.scheme() == "m2audio" && url.host_str() == Some("localhost"))
    {
        return None;
    }
    let segs: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
    let valid_cache_v =
        |v: &str| !v.is_empty() && v.len() <= 128 && !v.chars().any(char::is_control);
    let only_optional_v = || -> bool {
        let mut seen_v = false;
        for (k, v) in url.query_pairs() {
            if k == "v" && !seen_v && valid_cache_v(&v) {
                seen_v = true;
            } else {
                return false;
            }
        }
        true
    };
    let rel_param = || -> Option<String> {
        let mut p = None;
        let mut seen_v = false;
        for (k, v) in url.query_pairs() {
            if k == "p"
                && p.is_none()
                && !v.is_empty()
                && v.len() <= 1024
                && !v.chars().any(char::is_control)
            {
                p = Some(v.into_owned());
            } else if k == "v" && !seen_v && valid_cache_v(&v) {
                seen_v = true;
            } else {
                return None;
            }
        }
        p
    };
    match segs.as_slice() {
        ["resource", id_str] => {
            let id = id_str.parse::<i64>().ok()?;
            if id > 0 && id.to_string() == *id_str && only_optional_v() {
                Some(ProtocolTarget::AudioResource(id))
            } else {
                None
            }
        }
        ["workspace", id_str] => {
            let id = id_str.parse::<i64>().ok()?;
            if id > 0 && id.to_string() == *id_str {
                Some(ProtocolTarget::AudioWorkspace(id, rel_param()?))
            } else {
                None
            }
        }
        ["cover", "resource", id_str] => {
            let id = id_str.parse::<i64>().ok()?;
            if id > 0 && id.to_string() == *id_str && only_optional_v() {
                Some(ProtocolTarget::CoverResource(id))
            } else {
                None
            }
        }
        ["cover", "workspace", id_str] => {
            let id = id_str.parse::<i64>().ok()?;
            if id > 0 && id.to_string() == *id_str {
                Some(ProtocolTarget::CoverWorkspace(id, rel_param()?))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn empty_response(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn serve_audio_stream(
    mut opened: OpenedAudio,
    method_head: bool,
    range_header: Option<&str>,
) -> Response<Vec<u8>> {
    let total = opened.size;
    let mime = mime_for_audio_extension(&opened.extension);

    if method_head {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, total.to_string())
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(Vec::new())
            .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR));
    }

    if let Some(raw_range) = range_header {
        match parse_byte_range(raw_range, total) {
            Some(ParsedRange::Range(start, req_end)) => {
                let capped_end = req_end
                    .min(start.saturating_add(MAX_AUDIO_STREAM_CHUNK - 1))
                    .min(total - 1);
                let chunk_len = (capped_end - start + 1) as usize;
                if opened.file.seek(SeekFrom::Start(start)).is_err() {
                    return empty_response(StatusCode::INTERNAL_SERVER_ERROR);
                }
                let mut buf = vec![0u8; chunk_len];
                if opened.file.read_exact(&mut buf).is_err() {
                    return empty_response(StatusCode::INTERNAL_SERVER_ERROR);
                }
                return Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_TYPE, mime)
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CONTENT_LENGTH, chunk_len.to_string())
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{capped_end}/{total}"),
                    )
                    .header(header::CACHE_CONTROL, "no-store")
                    .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
                    .body(buf)
                    .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR));
            }
            Some(ParsedRange::Unsatisfiable) => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CACHE_CONTROL, "no-store")
                    .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
                    .body(Vec::new())
                    .unwrap_or_else(|_| empty_response(StatusCode::RANGE_NOT_SATISFIABLE));
            }
            None => {}
        }
    }

    // No Range header: stream small files in full (200) or first bounded chunk (206) for large files.
    if total <= MAX_AUDIO_STREAM_CHUNK {
        let mut buf = vec![0u8; total as usize];
        if opened.file.seek(SeekFrom::Start(0)).is_err()
            || opened.file.read_exact(&mut buf).is_err()
        {
            return empty_response(StatusCode::INTERNAL_SERVER_ERROR);
        }
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, total.to_string())
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(buf)
            .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR))
    } else {
        let end = MAX_AUDIO_STREAM_CHUNK - 1;
        let mut buf = vec![0u8; MAX_AUDIO_STREAM_CHUNK as usize];
        if opened.file.seek(SeekFrom::Start(0)).is_err()
            || opened.file.read_exact(&mut buf).is_err()
        {
            return empty_response(StatusCode::INTERNAL_SERVER_ERROR);
        }
        Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, MAX_AUDIO_STREAM_CHUNK.to_string())
            .header(header::CONTENT_RANGE, format!("bytes 0-{end}/{total}"))
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(buf)
            .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR))
    }
}

fn serve_cover_image(mut opened: OpenedAudio, method_head: bool) -> Response<Vec<u8>> {
    let Some((mime, bytes)) = extract_audio_cover(&mut opened) else {
        return empty_response(StatusCode::NOT_FOUND);
    };
    let len = bytes.len();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, len.to_string())
        .header(header::CACHE_CONTROL, "private, max-age=300")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(if method_head { Vec::new() } else { bytes })
        .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR))
}

fn serve_protocol(database: &Database, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(target) = parse_protocol_request(&request) else {
        return empty_response(StatusCode::BAD_REQUEST);
    };
    let method_head = request.method().as_str() == "HEAD";
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    match target {
        ProtocolTarget::AudioResource(id) => {
            match open_resource_audio(database, id, MAX_AUDIO_STREAM_BYTES) {
                Ok(opened) => serve_audio_stream(opened, method_head, range.as_deref()),
                Err(_) => empty_response(StatusCode::NOT_FOUND),
            }
        }
        ProtocolTarget::AudioWorkspace(folder_id, rel) => {
            match open_workspace_audio(database, folder_id, &rel, MAX_AUDIO_STREAM_BYTES) {
                Ok(opened) => serve_audio_stream(opened, method_head, range.as_deref()),
                Err(_) => empty_response(StatusCode::NOT_FOUND),
            }
        }
        ProtocolTarget::CoverResource(id) => {
            match open_resource_audio(database, id, MAX_AUDIO_STREAM_BYTES) {
                Ok(opened) => serve_cover_image(opened, method_head),
                Err(_) => empty_response(StatusCode::NOT_FOUND),
            }
        }
        ProtocolTarget::CoverWorkspace(folder_id, rel) => {
            match open_workspace_audio(database, folder_id, &rel, MAX_AUDIO_STREAM_BYTES) {
                Ok(opened) => serve_cover_image(opened, method_head),
                Err(_) => empty_response(StatusCode::NOT_FOUND),
            }
        }
    }
}

pub(crate) fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    struct Slot {
        gate: tauri::async_runtime::Mutex<()>,
    }
    static SLOTS: OnceLock<Vec<Slot>> = OnceLock::new();
    static NEXT: AtomicUsize = AtomicUsize::new(0);

    builder.register_asynchronous_uri_scheme_protocol("m2audio", |context, request, responder| {
        if context.webview_label() != "main" {
            responder.respond(empty_response(StatusCode::FORBIDDEN));
            return;
        }
        if parse_protocol_request(&request).is_none() {
            responder.respond(empty_response(StatusCode::BAD_REQUEST));
            return;
        }
        let Some(state) = context.app_handle().try_state::<AppState>() else {
            responder.respond(empty_response(StatusCode::SERVICE_UNAVAILABLE));
            return;
        };
        let database = state.database.clone();
        tauri::async_runtime::spawn(async move {
            let slots = SLOTS.get_or_init(|| {
                (0..4)
                    .map(|_| Slot {
                        gate: tauri::async_runtime::Mutex::new(()),
                    })
                    .collect()
            });
            let slot = &slots[NEXT.fetch_add(1, Ordering::Relaxed) % 4];
            let _permit = slot.gate.lock().await;
            let response =
                tauri::async_runtime::spawn_blocking(move || serve_protocol(&database, request))
                    .await
                    .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR));
            responder.respond(response);
        });
    })
}

// ============================================================================
// Pure-Rust Audio Metadata, Embedded Cover, LRC Lyrics & CUE Sheet Parsers
// ============================================================================

#[derive(Default)]
struct ParsedTags {
    title: String,
    artist: String,
    album: String,
    track_number: Option<u32>,
    disc_number: Option<u32>,
    duration_secs: Option<f64>,
    sample_rate: Option<u32>,
    bit_depth: Option<u32>,
    bitrate_kbps: Option<u32>,
    channels: Option<u32>,
    embedded_lyrics: Option<String>,
    cover: Option<(&'static str, Vec<u8>)>,
}

fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some("image/jpeg")
    } else if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        Some("image/png")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 26 && &bytes[0..2] == b"BM" {
        Some("image/bmp")
    } else {
        None
    }
}

fn parse_u32_prefix(raw: &str) -> Option<u32> {
    let head = raw.trim().split('/').next()?.trim();
    head.parse::<u32>().ok().filter(|&n| n > 0)
}

fn apply_vorbis_comments(data: &[u8], tags: &mut ParsedTags) {
    if data.len() < 8 {
        return;
    }
    let vendor_len = u32::from_le_bytes([data[0], data[1], data[2], data[3]]) as usize;
    let mut pos = 4usize.saturating_add(vendor_len);
    if pos + 4 > data.len() {
        return;
    }
    let count =
        u32::from_le_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
    pos += 4;
    for _ in 0..count.min(512) {
        if pos + 4 > data.len() {
            break;
        }
        let len =
            u32::from_le_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
        pos += 4;
        if pos.saturating_add(len) > data.len() {
            break;
        }
        if let Ok(entry) = std::str::from_utf8(&data[pos..pos + len]) {
            if let Some((k, v)) = entry.split_once('=') {
                let val = v.trim();
                if val.is_empty() {
                    pos += len;
                    continue;
                }
                match k.trim().to_ascii_uppercase().as_str() {
                    "TITLE" if tags.title.is_empty() => tags.title = val.to_string(),
                    "ARTIST" if tags.artist.is_empty() => tags.artist = val.to_string(),
                    "ALBUMARTIST" | "ALBUM ARTIST" if tags.artist.is_empty() => {
                        tags.artist = val.to_string()
                    }
                    "ALBUM" if tags.album.is_empty() => tags.album = val.to_string(),
                    "TRACKNUMBER" if tags.track_number.is_none() => {
                        tags.track_number = parse_u32_prefix(val)
                    }
                    "DISCNUMBER" if tags.disc_number.is_none() => {
                        tags.disc_number = parse_u32_prefix(val)
                    }
                    "LYRICS" | "UNSYNCEDLYRICS" | "UNSYNCED LYRICS"
                        if tags.embedded_lyrics.is_none() =>
                    {
                        tags.embedded_lyrics = Some(val.to_string())
                    }
                    _ => {}
                }
            }
        }
        pos += len;
    }
}

fn parse_flac_picture(data: &[u8]) -> Option<(u32, &'static str, Vec<u8>)> {
    if data.len() < 32 {
        return None;
    }
    let pic_type = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
    let mime_len = u32::from_be_bytes([data[4], data[5], data[6], data[7]]) as usize;
    let mut pos = 8usize.saturating_add(mime_len);
    if pos + 4 > data.len() {
        return None;
    }
    let desc_len =
        u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
    pos = pos.saturating_add(4 + desc_len + 16);
    if pos + 4 > data.len() {
        return None;
    }
    let img_len =
        u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
    pos += 4;
    if img_len == 0 || img_len > MAX_COVER_BYTES || pos.saturating_add(img_len) > data.len() {
        return None;
    }
    let img = &data[pos..pos + img_len];
    let mime = sniff_image_mime(img)?;
    Some((pic_type, mime, img.to_vec()))
}

fn parse_flac(file: &mut File, file_size: u64, want_cover: bool) -> ParsedTags {
    let mut tags = ParsedTags::default();
    if file.seek(SeekFrom::Start(0)).is_err() {
        return tags;
    }
    let mut magic = [0u8; 4];
    if file.read_exact(&mut magic).is_err() || &magic != b"fLaC" {
        return tags;
    }
    let mut best_cover_rank: u8 = 0;
    for _ in 0..128 {
        let mut hdr = [0u8; 4];
        if file.read_exact(&mut hdr).is_err() {
            break;
        }
        let is_last = (hdr[0] & 0x80) != 0;
        let block_type = hdr[0] & 0x7F;
        let block_len = ((hdr[1] as usize) << 16) | ((hdr[2] as usize) << 8) | (hdr[3] as usize);

        match block_type {
            0 if block_len >= 34 => {
                let mut si = [0u8; 34];
                if file.read_exact(&mut si).is_ok() {
                    let sr =
                        ((si[10] as u32) << 12) | ((si[11] as u32) << 4) | ((si[12] as u32) >> 4);
                    let ch = (((si[12] >> 1) & 0x07) as u32) + 1;
                    let bps = ((((si[12] & 0x01) as u32) << 4) | ((si[13] >> 4) as u32)) + 1;
                    let total_samples: u64 = (((si[13] & 0x0F) as u64) << 32)
                        | ((si[14] as u64) << 24)
                        | ((si[15] as u64) << 16)
                        | ((si[16] as u64) << 8)
                        | (si[17] as u64);
                    if sr > 0 {
                        tags.sample_rate = Some(sr);
                        tags.channels = Some(ch);
                        tags.bit_depth = Some(bps);
                        if total_samples > 0 {
                            let secs = total_samples as f64 / sr as f64;
                            tags.duration_secs = Some(secs);
                            if secs > 0.5 {
                                tags.bitrate_kbps =
                                    Some(((file_size as f64 * 8.0) / secs / 1000.0).round() as u32);
                            }
                        }
                    }
                }
                if block_len > 34
                    && file
                        .seek(SeekFrom::Current((block_len - 34) as i64))
                        .is_err()
                {
                    break;
                }
            }
            4 if block_len <= 2 * 1024 * 1024 && (block_len as u64) <= file_size => {
                let mut buf = vec![0u8; block_len];
                if file.read_exact(&mut buf).is_ok() {
                    apply_vorbis_comments(&buf, &mut tags);
                } else {
                    break;
                }
            }
            6 if want_cover
                && block_len <= MAX_COVER_BYTES + 4096
                && (block_len as u64) <= file_size =>
            {
                let mut buf = vec![0u8; block_len];
                if file.read_exact(&mut buf).is_ok() {
                    if let Some((pic_type, mime, bytes)) = parse_flac_picture(&buf) {
                        let rank = if pic_type == 3 { 2 } else { 1 };
                        if rank > best_cover_rank {
                            best_cover_rank = rank;
                            tags.cover = Some((mime, bytes));
                        }
                    }
                } else {
                    break;
                }
            }
            _ => {
                if file.seek(SeekFrom::Current(block_len as i64)).is_err() {
                    break;
                }
            }
        }
        if is_last {
            break;
        }
    }
    tags
}

fn decode_id3_text(encoding: u8, bytes: &[u8]) -> String {
    let raw = match encoding {
        0 => {
            // ISO-8859-1 or legacy CJK/Shift-JIS fallback if valid UTF-8 fails
            if let Ok(s) = std::str::from_utf8(bytes) {
                s.to_string()
            } else {
                let (decoded, _, _) = encoding_rs::WINDOWS_1252.decode(bytes);
                decoded.into_owned()
            }
        }
        1 => {
            // UTF-16 with BOM
            if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
                let (decoded, _, _) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
                decoded.into_owned()
            } else if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
                let (decoded, _, _) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
                decoded.into_owned()
            } else {
                let (decoded, _, _) = encoding_rs::UTF_16LE.decode(bytes);
                decoded.into_owned()
            }
        }
        2 => {
            let (decoded, _, _) = encoding_rs::UTF_16BE.decode(bytes);
            decoded.into_owned()
        }
        3 => String::from_utf8_lossy(bytes).into_owned(),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    };
    raw.trim_matches('\0').trim().to_string()
}

fn parse_mp3(file: &mut File, file_size: u64, want_cover: bool) -> ParsedTags {
    let mut tags = ParsedTags::default();
    if file.seek(SeekFrom::Start(0)).is_err() {
        return tags;
    }
    let mut header = [0u8; 10];
    let mut audio_start: u64 = 0;

    if file.read_exact(&mut header).is_ok() && &header[0..3] == b"ID3" {
        let ver = header[3];
        let tag_size = (((header[6] & 0x7F) as usize) << 21)
            | (((header[7] & 0x7F) as usize) << 14)
            | (((header[8] & 0x7F) as usize) << 7)
            | ((header[9] & 0x7F) as usize);
        audio_start = 10 + tag_size as u64;
        let max_avail = usize::try_from(file_size.saturating_sub(10)).unwrap_or(usize::MAX);
        let read_cap = tag_size.min(MAX_COVER_BYTES + 256 * 1024).min(max_avail);
        let mut buf = vec![0u8; read_cap];
        if file.read_exact(&mut buf).is_ok() {
            let mut pos = 0usize;
            if (header[5] & 0x40) != 0 && buf.len() >= 4 {
                // Skip extended header
                let ext_size = if ver == 4 {
                    (((buf[0] & 0x7F) as usize) << 21)
                        | (((buf[1] & 0x7F) as usize) << 14)
                        | (((buf[2] & 0x7F) as usize) << 7)
                        | ((buf[3] & 0x7F) as usize)
                } else {
                    (u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize)
                        .saturating_add(4)
                };
                pos = ext_size.min(buf.len());
            }
            let mut best_cover_rank = 0u8;
            while pos + 10 <= buf.len() {
                let frame_id = &buf[pos..pos + 4];
                if frame_id == [0, 0, 0, 0] || !frame_id.iter().all(|b| b.is_ascii_alphanumeric()) {
                    break;
                }
                let frame_size = if ver == 4 {
                    (((buf[pos + 4] & 0x7F) as usize) << 21)
                        | (((buf[pos + 5] & 0x7F) as usize) << 14)
                        | (((buf[pos + 6] & 0x7F) as usize) << 7)
                        | ((buf[pos + 7] & 0x7F) as usize)
                } else {
                    u32::from_be_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]])
                        as usize
                };
                pos += 10;
                if frame_size == 0 || pos.saturating_add(frame_size) > buf.len() {
                    break;
                }
                let payload = &buf[pos..pos + frame_size];
                match frame_id {
                    b"TIT2" if payload.len() > 1 && tags.title.is_empty() => {
                        tags.title = decode_id3_text(payload[0], &payload[1..]);
                    }
                    b"TPE1" if payload.len() > 1 && tags.artist.is_empty() => {
                        tags.artist = decode_id3_text(payload[0], &payload[1..]);
                    }
                    b"TPE2" if payload.len() > 1 && tags.artist.is_empty() => {
                        tags.artist = decode_id3_text(payload[0], &payload[1..]);
                    }
                    b"TALB" if payload.len() > 1 && tags.album.is_empty() => {
                        tags.album = decode_id3_text(payload[0], &payload[1..]);
                    }
                    b"TRCK" if payload.len() > 1 && tags.track_number.is_none() => {
                        tags.track_number =
                            parse_u32_prefix(&decode_id3_text(payload[0], &payload[1..]));
                    }
                    b"TPOS" if payload.len() > 1 && tags.disc_number.is_none() => {
                        tags.disc_number =
                            parse_u32_prefix(&decode_id3_text(payload[0], &payload[1..]));
                    }
                    b"USLT" if payload.len() > 5 && tags.embedded_lyrics.is_none() => {
                        let enc = payload[0];
                        let rest = &payload[4..];
                        let body = if enc == 1 || enc == 2 {
                            rest.chunks(2)
                                .position(|c| c == [0, 0])
                                .map(|i| &rest[(i + 1) * 2..])
                                .unwrap_or(rest)
                        } else {
                            rest.iter()
                                .position(|&b| b == 0)
                                .map(|i| &rest[i + 1..])
                                .unwrap_or(rest)
                        };
                        let text = decode_id3_text(enc, body);
                        if !text.is_empty() {
                            tags.embedded_lyrics = Some(text);
                        }
                    }
                    b"APIC" if want_cover && payload.len() > 4 => {
                        let enc = payload[0];
                        if let Some(mime_end) = payload[1..].iter().position(|&b| b == 0) {
                            let after_mime = 1 + mime_end + 1;
                            if after_mime < payload.len() {
                                let pic_type = payload[after_mime];
                                let desc_slice = &payload[after_mime + 1..];
                                let img_offset = if enc == 1 || enc == 2 {
                                    desc_slice
                                        .chunks(2)
                                        .position(|c| c == [0, 0])
                                        .map(|i| (i + 1) * 2)
                                } else {
                                    desc_slice.iter().position(|&b| b == 0).map(|i| i + 1)
                                };
                                if let Some(off) = img_offset {
                                    let img = &desc_slice[off..];
                                    if img.len() <= MAX_COVER_BYTES {
                                        if let Some(mime) = sniff_image_mime(img) {
                                            let rank = if pic_type == 3 { 2 } else { 1 };
                                            if rank > best_cover_rank {
                                                best_cover_rank = rank;
                                                tags.cover = Some((mime, img.to_vec()));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
                pos += frame_size;
            }
        }
    }

    // Scan first valid MPEG-1 Layer III frame for sample rate & bitrate.
    if file.seek(SeekFrom::Start(audio_start)).is_ok() {
        let mut scan = vec![0u8; 32_768];
        if let Ok(n) = file.read(&mut scan) {
            let slice = &scan[..n];
            const BITRATES_V1L3: [u32; 16] = [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
            ];
            const SAMPLE_RATES_V1: [u32; 4] = [44100, 48000, 32000, 0];
            for i in 0..slice.len().saturating_sub(4) {
                if slice[i] == 0xFF && (slice[i + 1] & 0xE0) == 0xE0 {
                    let version_bits = (slice[i + 1] >> 3) & 0x03;
                    let layer_bits = (slice[i + 1] >> 1) & 0x03;
                    let br_idx = ((slice[i + 2] >> 4) & 0x0F) as usize;
                    let sr_idx = ((slice[i + 2] >> 2) & 0x03) as usize;
                    let ch_mode = (slice[i + 3] >> 6) & 0x03;
                    if version_bits == 3
                        && layer_bits == 1
                        && br_idx > 0
                        && br_idx < 15
                        && sr_idx < 3
                    {
                        let br = BITRATES_V1L3[br_idx];
                        let sr = SAMPLE_RATES_V1[sr_idx];
                        tags.bitrate_kbps = Some(br);
                        tags.sample_rate = Some(sr);
                        tags.channels = Some(if ch_mode == 3 { 1 } else { 2 });
                        let audio_bytes = file_size.saturating_sub(audio_start);
                        if br > 0 && audio_bytes > 0 {
                            tags.duration_secs =
                                Some((audio_bytes as f64 * 8.0) / (br as f64 * 1000.0));
                        }
                        break;
                    }
                }
            }
        }
    }
    tags
}

fn parse_wav(file: &mut File) -> ParsedTags {
    let mut tags = ParsedTags::default();
    if file.seek(SeekFrom::Start(0)).is_err() {
        return tags;
    }
    let mut riff = [0u8; 12];
    if file.read_exact(&mut riff).is_err() || &riff[0..4] != b"RIFF" || &riff[8..12] != b"WAVE" {
        return tags;
    }
    let mut byte_rate: u32 = 0;
    let mut data_len: u64 = 0;
    for _ in 0..64 {
        let mut chdr = [0u8; 8];
        if file.read_exact(&mut chdr).is_err() {
            break;
        }
        let cid = &chdr[0..4];
        let clen = u32::from_le_bytes([chdr[4], chdr[5], chdr[6], chdr[7]]) as u64;
        if cid == b"fmt " && clen >= 16 {
            let mut fmt = [0u8; 16];
            if file.read_exact(&mut fmt).is_ok() {
                let channels = u16::from_le_bytes([fmt[2], fmt[3]]) as u32;
                let sample_rate = u32::from_le_bytes([fmt[4], fmt[5], fmt[6], fmt[7]]);
                byte_rate = u32::from_le_bytes([fmt[8], fmt[9], fmt[10], fmt[11]]);
                let bits = u16::from_le_bytes([fmt[14], fmt[15]]) as u32;
                if sample_rate > 0 {
                    tags.sample_rate = Some(sample_rate);
                }
                if channels > 0 {
                    tags.channels = Some(channels);
                }
                if bits > 0 {
                    tags.bit_depth = Some(bits);
                }
                if byte_rate > 0 {
                    tags.bitrate_kbps = Some((byte_rate * 8) / 1000);
                }
            }
            let skip = (clen - 16) + (clen % 2);
            if file.seek(SeekFrom::Current(skip as i64)).is_err() {
                break;
            }
        } else if cid == b"data" {
            data_len = clen;
            if file
                .seek(SeekFrom::Current((clen + (clen % 2)) as i64))
                .is_err()
            {
                break;
            }
        } else if file
            .seek(SeekFrom::Current((clen + (clen % 2)) as i64))
            .is_err()
        {
            break;
        }
    }
    if byte_rate > 0 && data_len > 0 {
        tags.duration_secs = Some(data_len as f64 / byte_rate as f64);
    }
    tags
}

fn parse_ogg(file: &mut File) -> ParsedTags {
    let mut tags = ParsedTags::default();
    if file.seek(SeekFrom::Start(0)).is_err() {
        return tags;
    }
    let mut head = vec![0u8; 65_536];
    let Ok(n) = file.read(&mut head) else {
        return tags;
    };
    let slice = &head[..n];
    if let Some(idx) = slice.windows(8).position(|w| w == b"OpusHead") {
        if idx + 19 <= slice.len() {
            tags.channels = Some(slice[idx + 9] as u32);
            tags.sample_rate = Some(48000);
        }
    } else if let Some(idx) = slice.windows(7).position(|w| w == b"\x01vorbis") {
        if idx + 16 <= slice.len() {
            tags.channels = Some(slice[idx + 11] as u32);
            let sr = u32::from_le_bytes([
                slice[idx + 12],
                slice[idx + 13],
                slice[idx + 14],
                slice[idx + 15],
            ]);
            if sr > 0 {
                tags.sample_rate = Some(sr);
            }
        }
    }
    if let Some(idx) = slice.windows(8).position(|w| w == b"OpusTags") {
        apply_vorbis_comments(&slice[idx + 8..], &mut tags);
    } else if let Some(idx) = slice.windows(7).position(|w| w == b"\x03vorbis") {
        apply_vorbis_comments(&slice[idx + 7..], &mut tags);
    }
    tags
}

fn find_mp4_atoms<'a>(data: &'a [u8], target: &[u8; 4]) -> Vec<&'a [u8]> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos + 8 <= data.len() {
        let size =
            u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
        let kind = &data[pos + 4..pos + 8];
        let atom_len = if size == 0 {
            data.len() - pos
        } else if size >= 8 && pos + size <= data.len() {
            size
        } else {
            break;
        };
        if kind == target {
            out.push(&data[pos + 8..pos + atom_len]);
        }
        pos += atom_len;
    }
    out
}

fn parse_m4a(file: &mut File, file_size: u64, want_cover: bool) -> ParsedTags {
    let mut tags = ParsedTags::default();
    if file.seek(SeekFrom::Start(0)).is_err() {
        return tags;
    }
    // Locate top-level `moov` box (bounded to 8 MiB + file size).
    let mut moov_buf: Option<Vec<u8>> = None;
    let mut cursor: u64 = 0;
    for _ in 0..64 {
        let mut hdr = [0u8; 8];
        if file.read_exact(&mut hdr).is_err() {
            break;
        }
        let size32 = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) as u64;
        let kind = &hdr[4..8];
        let (box_size, hdr_size) = if size32 == 1 {
            let mut ext = [0u8; 8];
            if file.read_exact(&mut ext).is_err() {
                break;
            }
            (u64::from_be_bytes(ext), 16u64)
        } else if size32 == 0 {
            break;
        } else {
            (size32, 8u64)
        };
        if box_size < hdr_size || cursor.saturating_add(box_size) > file_size {
            break;
        }
        let body_len = box_size - hdr_size;
        cursor = cursor.saturating_add(box_size);
        if kind == b"moov" && body_len <= (MAX_COVER_BYTES as u64 + 2 * 1024 * 1024) {
            let mut buf = vec![0u8; body_len as usize];
            if file.read_exact(&mut buf).is_ok() {
                moov_buf = Some(buf);
            }
            break;
        } else {
            let Ok(skip) = i64::try_from(body_len) else {
                break;
            };
            if file.seek(SeekFrom::Current(skip)).is_err() {
                break;
            }
        }
    }
    let Some(moov) = moov_buf else {
        return tags;
    };
    if let Some(mvhd) = find_mp4_atoms(&moov, b"mvhd").first() {
        if mvhd.len() >= 20 && mvhd[0] == 0 {
            let timescale = u32::from_be_bytes([mvhd[12], mvhd[13], mvhd[14], mvhd[15]]);
            let dur = u32::from_be_bytes([mvhd[16], mvhd[17], mvhd[18], mvhd[19]]);
            if timescale > 0 && dur > 0 {
                tags.duration_secs = Some(dur as f64 / timescale as f64);
            }
        } else if mvhd.len() >= 32 && mvhd[0] == 1 {
            let timescale = u32::from_be_bytes([mvhd[20], mvhd[21], mvhd[22], mvhd[23]]);
            let dur = u64::from_be_bytes([
                mvhd[24], mvhd[25], mvhd[26], mvhd[27], mvhd[28], mvhd[29], mvhd[30], mvhd[31],
            ]);
            if timescale > 0 && dur > 0 {
                tags.duration_secs = Some(dur as f64 / timescale as f64);
            }
        }
    }
    for udta in find_mp4_atoms(&moov, b"udta") {
        for meta in find_mp4_atoms(udta, b"meta") {
            if meta.len() < 4 {
                continue;
            }
            for ilst in find_mp4_atoms(&meta[4..], b"ilst") {
                let mut pos = 0usize;
                while pos + 8 <= ilst.len() {
                    let sz = u32::from_be_bytes([
                        ilst[pos],
                        ilst[pos + 1],
                        ilst[pos + 2],
                        ilst[pos + 3],
                    ]) as usize;
                    if sz < 8 || pos + sz > ilst.len() {
                        break;
                    }
                    let atom_id = &ilst[pos + 4..pos + 8];
                    let body = &ilst[pos + 8..pos + sz];
                    if let Some(data_atom) = find_mp4_atoms(body, b"data").first() {
                        if data_atom.len() > 8 {
                            let val = &data_atom[8..];
                            match atom_id {
                                b"\xa9nam" if tags.title.is_empty() => {
                                    tags.title = String::from_utf8_lossy(val).trim().to_string();
                                }
                                b"\xa9ART" | b"aART" if tags.artist.is_empty() => {
                                    tags.artist = String::from_utf8_lossy(val).trim().to_string();
                                }
                                b"\xa9alb" if tags.album.is_empty() => {
                                    tags.album = String::from_utf8_lossy(val).trim().to_string();
                                }
                                b"\xa9lyr" if tags.embedded_lyrics.is_none() => {
                                    let text = String::from_utf8_lossy(val).trim().to_string();
                                    if !text.is_empty() {
                                        tags.embedded_lyrics = Some(text);
                                    }
                                }
                                b"trkn" if val.len() >= 4 && tags.track_number.is_none() => {
                                    let n = u16::from_be_bytes([val[2], val[3]]) as u32;
                                    if n > 0 {
                                        tags.track_number = Some(n);
                                    }
                                }
                                b"disk" if val.len() >= 4 && tags.disc_number.is_none() => {
                                    let n = u16::from_be_bytes([val[2], val[3]]) as u32;
                                    if n > 0 {
                                        tags.disc_number = Some(n);
                                    }
                                }
                                b"covr"
                                    if want_cover
                                        && tags.cover.is_none()
                                        && val.len() <= MAX_COVER_BYTES =>
                                {
                                    if let Some(mime) = sniff_image_mime(val) {
                                        tags.cover = Some((mime, val.to_vec()));
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    pos += sz;
                }
            }
        }
    }
    tags
}

fn parse_audio_tags(opened: &mut OpenedAudio, want_cover: bool) -> ParsedTags {
    match opened.extension.as_str() {
        "flac" => parse_flac(&mut opened.file, opened.size, want_cover),
        "mp3" => parse_mp3(&mut opened.file, opened.size, want_cover),
        "wav" => parse_wav(&mut opened.file),
        "ogg" | "opus" => parse_ogg(&mut opened.file),
        "m4a" | "aac" => parse_m4a(&mut opened.file, opened.size, want_cover),
        _ => ParsedTags::default(),
    }
}

fn is_cover_image_ext(ext: &str) -> bool {
    matches!(ext, "jpg" | "jpeg" | "png" | "webp" | "bmp")
}

fn is_scan_subdirectory(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let compact: String = lower
        .chars()
        .filter(|c| {
            !matches!(
                c,
                ' ' | '_' | '-' | '.' | '[' | ']' | '(' | ')' | '【' | '】'
            )
        })
        .collect();
    matches!(
        compact.as_str(),
        "scans"
            | "scan"
            | "booklet"
            | "booklets"
            | "bk"
            | "jacket"
            | "jackets"
            | "cover"
            | "covers"
            | "artwork"
            | "artworks"
            | "art"
            | "images"
            | "image"
            | "img"
            | "pictures"
            | "picture"
            | "front"
            | "特典"
            | "扫图"
            | "掃圖"
            | "ブックレット"
    )
}

fn is_disc_or_format_subdir(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let compact: String = lower
        .chars()
        .filter(|c| !matches!(c, ' ' | '_' | '-' | '.'))
        .collect();
    if matches!(
        compact.as_str(),
        "flac"
            | "wav"
            | "mp3"
            | "alac"
            | "hires"
            | "lossless"
            | "audio"
            | "tracks"
            | "cd"
            | "disc"
            | "disk"
    ) {
        return true;
    }
    for prefix in ["cd", "disc", "disk"] {
        if let Some(rest) = compact.strip_prefix(prefix) {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    compact.len() <= 2 && !compact.is_empty() && compact.chars().all(|c| c.is_ascii_digit())
}

fn extract_catalog_codes(text: &str) -> Vec<String> {
    let mut codes = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                i += 1;
            }
            let alpha_len = i - start;
            if (2..=6).contains(&alpha_len) {
                let mut j = i;
                if j < bytes.len() && matches!(bytes[j], b'-' | b'_') {
                    j += 1;
                }
                let digit_start = j;
                while j < bytes.len() && bytes[j].is_ascii_digit() {
                    j += 1;
                }
                let digit_len = j - digit_start;
                if (3..=6).contains(&digit_len) {
                    let code = text[start..j].to_ascii_lowercase();
                    let compact = code.replace(['-', '_'], "");
                    if !codes.contains(&code) {
                        codes.push(code);
                    }
                    if !codes.contains(&compact) {
                        codes.push(compact);
                    }
                    i = j;
                    continue;
                }
            }
        } else {
            i += 1;
        }
    }
    codes
}

fn score_cover_candidate(
    path: &Path,
    tier_bonus: i32,
    preferred_stems: &[String],
    catalog_codes: &[String],
) -> i32 {
    let stem_raw = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let stem = stem_raw.trim().to_ascii_lowercase();
    let compact: String = stem
        .chars()
        .filter(|c| {
            !matches!(
                c,
                ' ' | '_' | '-' | '.' | '(' | ')' | '[' | ']' | '【' | '】'
            )
        })
        .collect();
    let tokens: Vec<String> = stem
        .split(|c: char| {
            !c.is_alphanumeric()
                && !('\u{4E00}'..='\u{9FFF}').contains(&c)
                && !('\u{3040}'..='\u{30FF}').contains(&c)
        })
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .collect();

    let mut score = tier_bonus;

    // 1. Negative keywords (back cover, tray, spine, disc surface, rip log, credits).
    const NEGATIVE_WORDS: &[&str] = &[
        "back",
        "rear",
        "tray",
        "inlay",
        "inside",
        "spine",
        "obi",
        "label",
        "matrix",
        "log",
        "rip",
        "cue",
        "credits",
        "tracklist",
        "裏",
        "背面",
        "盤面",
        "帯",
        "封底",
        "内页",
        "光盘",
    ];
    let has_negative = tokens.iter().any(|tok| {
        NEGATIVE_WORDS.contains(&tok.as_str())
            || matches!(
                tok.as_str(),
                "cd" | "disc" | "disk" | "cd1" | "cd2" | "cd3" | "disc1" | "disc2" | "disc3"
            )
    }) || NEGATIVE_WORDS
        .iter()
        .any(|w| w.len() >= 4 && stem.contains(w));
    if has_negative {
        score -= 220;
    }

    // 2. Strong front/cover keywords (MusicBee / Kodi / Navidrome standard).
    const STRONG_FRONT: &[&str] = &[
        "cover",
        "front",
        "folder",
        "jacket",
        "album",
        "albumart",
        "albumartsmall",
        "poster",
        "表紙",
        "封面",
        "ジャケット",
    ];
    if STRONG_FRONT.contains(&compact.as_str()) {
        score += 145;
    } else if tokens
        .iter()
        .any(|tok| STRONG_FRONT.contains(&tok.as_str()))
        || STRONG_FRONT.iter().any(|w| stem.contains(w))
    {
        score += 118;
    }

    // 3. Matching audio/CUE/directory stem or catalog code (e.g. GNCA-0149.jpg).
    if preferred_stems.iter().any(|s| s == &stem || s == &compact) {
        score += 112;
    } else if catalog_codes
        .iter()
        .any(|c| compact == *c || stem.starts_with(c) || compact.starts_with(c))
    {
        score += 92;
    }

    // 4. First booklet / scan page heuristics (00, 01, bk01, booklet01, p01).
    if matches!(
        compact.as_str(),
        "0" | "00"
            | "000"
            | "01"
            | "001"
            | "1"
            | "bk"
            | "bk0"
            | "bk00"
            | "bk01"
            | "bk1"
            | "booklet"
            | "booklet00"
            | "booklet01"
            | "booklet1"
            | "scan00"
            | "scan01"
            | "p00"
            | "p01"
            | "page00"
            | "page01"
            | "cover01"
            | "jacket01"
            | "front01"
    ) {
        score += 72;
    } else if compact.starts_with("bk")
        || compact.starts_with("booklet")
        || compact.starts_with("scan")
    {
        score += 18;
    }

    // 5. Fast header-only aspect-ratio preference: prefer square album art, penalize wide 2-page spreads & tiny icons.
    if let Ok((w, h)) = image::image_dimensions(path) {
        if w < 120 || h < 120 {
            score -= 150;
        } else if h > 0 {
            let ratio = w as f64 / h as f64;
            if (0.82..=1.28).contains(&ratio) {
                score += 45;
            } else if (0.60..0.82).contains(&ratio) {
                score += 18;
            } else if ratio > 1.65 {
                score -= 45;
            }
        }
    }

    score
}

fn collect_cover_candidates(
    dir: &Path,
    canonical_root: &Path,
    tier_bonus: i32,
    preferred_stems: &[String],
    catalog_codes: &[String],
    out: &mut Vec<(i32, String, PathBuf)>,
) {
    let Ok(canonical_dir) = fs::canonicalize(dir) else {
        return;
    };
    if !canonical_dir.starts_with(canonical_root) {
        return;
    }
    let Ok(entries) = fs::read_dir(&canonical_dir) else {
        return;
    };
    for entry in entries.flatten().take(256) {
        let p = entry.path();
        if !is_plain_non_reparse(&p, false) {
            continue;
        }
        let Ok(resolved) = fs::canonicalize(&p) else {
            continue;
        };
        if !resolved.starts_with(canonical_root) {
            continue;
        }
        let ext = resolved
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !is_cover_image_ext(&ext) {
            continue;
        }
        let score = score_cover_candidate(&resolved, tier_bonus, preferred_stems, catalog_codes);
        let sort_name = resolved
            .file_name()
            .map(|n| n.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        out.push((score, sort_name, resolved));
    }
}

fn find_folder_cover(audio_path: &Path, root: &Path) -> Option<(&'static str, Vec<u8>)> {
    let canonical_root = fs::canonicalize(root).ok()?;
    let dir = audio_path.parent()?;
    let canonical_dir = fs::canonicalize(dir).ok()?;
    if !canonical_dir.starts_with(&canonical_root) {
        return None;
    }

    let mut preferred_stems = Vec::new();
    let mut catalog_codes = Vec::new();
    if let Some(stem) = audio_path.file_stem().and_then(|s| s.to_str()) {
        let lower = stem.trim().to_ascii_lowercase();
        if !lower.is_empty() {
            catalog_codes.extend(extract_catalog_codes(&lower));
            preferred_stems.push(lower);
        }
    }
    if let Some(dir_name) = canonical_dir.file_name().and_then(|s| s.to_str()) {
        let lower = dir_name.trim().to_ascii_lowercase();
        if !lower.is_empty() {
            catalog_codes.extend(extract_catalog_codes(&lower));
            preferred_stems.push(lower);
        }
    }

    let mut candidates: Vec<(i32, String, PathBuf)> = Vec::new();
    // Ring 1: same directory as audio file.
    collect_cover_candidates(
        &canonical_dir,
        &canonical_root,
        100,
        &preferred_stems,
        &catalog_codes,
        &mut candidates,
    );

    // Ring 2: standard scan/booklet/cover subdirectories under current directory.
    if let Ok(entries) = fs::read_dir(&canonical_dir) {
        for entry in entries.flatten().take(64) {
            let p = entry.path();
            if is_plain_non_reparse(&p, true)
                && p.file_name()
                    .and_then(|s| s.to_str())
                    .is_some_and(is_scan_subdirectory)
            {
                collect_cover_candidates(
                    &p,
                    &canonical_root,
                    72,
                    &preferred_stems,
                    &catalog_codes,
                    &mut candidates,
                );
            }
        }
    }

    // Ring 3: if audio lives in a disc/format subdirectory (e.g. CD1 / Disc 1 / FLAC), inspect parent album dir.
    let dir_name = canonical_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if is_disc_or_format_subdir(dir_name) {
        if let Some(parent) = canonical_dir.parent() {
            if let Ok(canonical_parent) = fs::canonicalize(parent) {
                if canonical_parent.starts_with(&canonical_root)
                    && canonical_parent != canonical_root
                {
                    if let Some(pname) = canonical_parent.file_name().and_then(|s| s.to_str()) {
                        catalog_codes.extend(extract_catalog_codes(pname));
                    }
                    collect_cover_candidates(
                        &canonical_parent,
                        &canonical_root,
                        52,
                        &preferred_stems,
                        &catalog_codes,
                        &mut candidates,
                    );
                    if let Ok(entries) = fs::read_dir(&canonical_parent) {
                        for entry in entries.flatten().take(64) {
                            let p = entry.path();
                            if is_plain_non_reparse(&p, true)
                                && p.file_name()
                                    .and_then(|s| s.to_str())
                                    .is_some_and(is_scan_subdirectory)
                            {
                                collect_cover_candidates(
                                    &p,
                                    &canonical_root,
                                    42,
                                    &preferred_stems,
                                    &catalog_codes,
                                    &mut candidates,
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    for (_, _, chosen) in candidates.into_iter().take(6) {
        if let Ok((mut f, _, _, len)) =
            validate_contained_file(&chosen, root, None, MAX_COVER_BYTES as u64)
        {
            let mut buf = vec![0u8; len as usize];
            if f.read_exact(&mut buf).is_ok() {
                if let Some(mime) = sniff_image_mime(&buf) {
                    return Some((mime, buf));
                }
            }
        }
    }
    None
}

fn extract_audio_cover(opened: &mut OpenedAudio) -> Option<(&'static str, Vec<u8>)> {
    let tags = parse_audio_tags(opened, true);
    if let Some(cover) = tags.cover {
        return Some(cover);
    }
    find_folder_cover(&opened.path, &opened.root)
}

fn decode_text_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (s, _, _) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
        return s.into_owned();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (s, _, _) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
        return s.into_owned();
    }
    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return utf8.to_string();
    }
    // Heuristic between Shift-JIS (common in Japanese anime OST CUE/LRC) and GB18030.
    let (sjis, _, sjis_err) = encoding_rs::SHIFT_JIS.decode(bytes);
    let (gbk, _, gbk_err) = encoding_rs::GB18030.decode(bytes);
    if !sjis_err && gbk_err {
        sjis.into_owned()
    } else if sjis_err && !gbk_err {
        gbk.into_owned()
    } else {
        let has_kana = sjis.chars().any(|c| ('\u{3040}'..='\u{30FF}').contains(&c));
        if has_kana {
            sjis.into_owned()
        } else {
            gbk.into_owned()
        }
    }
}

fn read_contained_sidecar_text(path: &Path, root: &Path) -> Option<String> {
    let (mut f, _, _, len) =
        validate_contained_file(path, root, None, MAX_SIDECAR_TEXT_BYTES).ok()?;
    let mut buf = vec![0u8; len as usize];
    f.read_exact(&mut buf).ok()?;
    Some(decode_text_bytes(&buf))
}

pub fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut entries: Vec<(f64, String)> = Vec::new();
    for line in raw.lines() {
        let mut rest = line.trim();
        let mut stamps = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            let Some(close_idx) = after_open.find(']') else {
                break;
            };
            let tag = &after_open[..close_idx];
            if let Some(secs) = parse_lrc_timestamp(tag) {
                stamps.push(secs);
                rest = &after_open[close_idx + 1..];
            } else {
                break;
            }
        }
        if stamps.is_empty() {
            continue;
        }
        let text = rest.trim();
        if text.is_empty() {
            continue;
        }
        for time in stamps {
            entries.push((time, text.to_string()));
            if entries.len() >= MAX_LYRIC_LINES * 2 {
                break;
            }
        }
        if entries.len() >= MAX_LYRIC_LINES * 2 {
            break;
        }
    }
    entries.sort_by(|a, b| a.0.total_cmp(&b.0));

    let mut merged: Vec<LyricLine> = Vec::new();
    for (time, text) in entries {
        if let Some(last) = merged.last_mut() {
            if (last.time - time).abs() < 0.05 && last.translation.is_none() && last.text != text {
                last.translation = Some(text);
                continue;
            }
        }
        merged.push(LyricLine {
            time,
            text,
            translation: None,
        });
        if merged.len() >= MAX_LYRIC_LINES {
            break;
        }
    }
    merged
}

fn parse_lrc_timestamp(tag: &str) -> Option<f64> {
    let (min_s, sec_part) = tag.trim().split_once(':')?;
    let mins: f64 = min_s.parse().ok()?;
    let secs: f64 = if let Some((s, frac)) = sec_part
        .split_once('.')
        .or_else(|| sec_part.split_once(':'))
    {
        let whole: f64 = s.parse().ok()?;
        let frac_num: f64 = frac.parse().ok()?;
        let divisor = match frac.len() {
            1 => 10.0,
            2 => 100.0,
            3 => 1000.0,
            _ => return None,
        };
        whole + frac_num / divisor
    } else {
        sec_part.parse().ok()?
    };
    if mins < 0.0 || !(0.0..60.0).contains(&secs) {
        return None;
    }
    Some(mins * 60.0 + secs)
}

#[derive(Debug, Clone)]
struct ParsedCueFile {
    album_title: String,
    album_performer: String,
    referenced_file: String,
    tracks: Vec<AudioCueTrack>,
}

fn strip_cue_quotes(value: &str) -> String {
    let t = value.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        t[1..t.len() - 1].trim().to_string()
    } else {
        t.to_string()
    }
}

fn parse_cue_index_time(raw: &str) -> Option<f64> {
    let parts: Vec<&str> = raw.trim().split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let mins: f64 = parts[0].parse().ok()?;
    let secs: f64 = parts[1].parse().ok()?;
    let frames: f64 = parts[2].parse().ok()?;
    if mins < 0.0 || secs < 0.0 || !(0.0..75.0).contains(&frames) {
        return None;
    }
    Some(mins * 60.0 + secs + frames / 75.0)
}

fn parse_cue_sheet(raw: &str) -> Vec<ParsedCueFile> {
    let mut album_title = String::new();
    let mut album_performer = String::new();
    let mut sections: Vec<ParsedCueFile> = Vec::new();
    let mut current_file: Option<String> = None;
    let mut current_tracks: Vec<AudioCueTrack> = Vec::new();
    let mut active_track: Option<(u32, String, String, Option<f64>)> = None;

    let flush_track = |active: &mut Option<(u32, String, String, Option<f64>)>,
                       tracks: &mut Vec<AudioCueTrack>,
                       fallback_perf: &str| {
        if let Some((num, title, perf, Some(start))) = active.take() {
            if tracks.len() < MAX_CUE_TRACKS {
                tracks.push(AudioCueTrack {
                    track_number: num,
                    title: if title.is_empty() {
                        format!("Track {num:02}")
                    } else {
                        title
                    },
                    performer: if perf.is_empty() {
                        fallback_perf.to_string()
                    } else {
                        perf
                    },
                    start_sec: start,
                    end_sec: None,
                });
            }
        }
    };

    for raw_line in raw.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let upper = line.to_ascii_uppercase();
        if upper.starts_with("FILE ") {
            flush_track(&mut active_track, &mut current_tracks, &album_performer);
            if let Some(prev_file) = current_file.take() {
                if !current_tracks.is_empty() {
                    sections.push(ParsedCueFile {
                        album_title: album_title.clone(),
                        album_performer: album_performer.clone(),
                        referenced_file: prev_file,
                        tracks: std::mem::take(&mut current_tracks),
                    });
                }
            }
            let rest = line[5..].trim();
            let file_name = if let Some(after_q) = rest.strip_prefix('"') {
                after_q
                    .find('"')
                    .map(|idx| after_q[..idx].trim().to_string())
                    .unwrap_or_default()
            } else {
                rest.split_whitespace()
                    .next()
                    .unwrap_or_default()
                    .to_string()
            };
            current_file = Some(file_name);
        } else if upper.starts_with("TRACK ") {
            flush_track(&mut active_track, &mut current_tracks, &album_performer);
            let mut parts = line.split_whitespace();
            let _ = parts.next();
            let num = parts.next().and_then(|s| s.parse::<u32>().ok());
            let kind = parts.next().unwrap_or_default();
            if let Some(n) = num {
                if kind.eq_ignore_ascii_case("AUDIO") {
                    active_track = Some((n, String::new(), String::new(), None));
                }
            }
        } else if upper.starts_with("TITLE ") {
            let value = strip_cue_quotes(&line[6..]);
            if let Some((_, ref mut title, _, _)) = active_track {
                *title = value;
            } else if current_file.is_none() {
                album_title = value;
            }
        } else if upper.starts_with("PERFORMER ") {
            let value = strip_cue_quotes(&line[10..]);
            if let Some((_, _, ref mut perf, _)) = active_track {
                *perf = value;
            } else if current_file.is_none() {
                album_performer = value;
            }
        } else if upper.starts_with("INDEX 01 ") {
            if let Some((_, _, _, ref mut start)) = active_track {
                if let Some(secs) = parse_cue_index_time(&line[9..]) {
                    *start = Some(secs);
                }
            }
        }
    }

    flush_track(&mut active_track, &mut current_tracks, &album_performer);
    if let Some(prev_file) = current_file.take() {
        if !current_tracks.is_empty() {
            sections.push(ParsedCueFile {
                album_title,
                album_performer,
                referenced_file: prev_file,
                tracks: current_tracks,
            });
        }
    }

    for section in &mut sections {
        for i in 0..section.tracks.len() {
            if i + 1 < section.tracks.len() {
                let next_start = section.tracks[i + 1].start_sec;
                if next_start > section.tracks[i].start_sec {
                    section.tracks[i].end_sec = Some(next_start);
                }
            }
        }
    }
    sections
}

fn find_matching_cue_for_audio(
    audio_path: &Path,
    root: &Path,
    duration_secs: Option<f64>,
) -> Option<(String, String, Vec<AudioCueTrack>)> {
    let dir = audio_path.parent()?;
    let audio_name = audio_path
        .file_name()?
        .to_string_lossy()
        .to_ascii_lowercase();
    let audio_stem = audio_path
        .file_stem()?
        .to_string_lossy()
        .to_ascii_lowercase();

    let entries = fs::read_dir(dir).ok()?;
    let mut cue_files = Vec::new();
    for entry in entries.flatten().take(2048) {
        let p = entry.path();
        if is_plain_non_reparse(&p, false)
            && p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("cue"))
        {
            cue_files.push(p);
            if cue_files.len() >= MAX_CUE_SCAN_FILES {
                break;
            }
        }
    }

    for cue_path in cue_files {
        let Some(text) = read_contained_sidecar_text(&cue_path, root) else {
            continue;
        };
        let cue_stem = cue_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let sections = parse_cue_sheet(&text);
        for mut section in sections {
            if section.tracks.len() < 2 {
                continue;
            }
            let ref_name = Path::new(&section.referenced_file)
                .file_name()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let ref_stem = Path::new(&section.referenced_file)
                .file_stem()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let matched = ref_name == audio_name
                || (!ref_stem.is_empty() && ref_stem == audio_stem)
                || (cue_stem == audio_stem);
            if matched {
                if let Some(last) = section.tracks.last_mut() {
                    if last.end_sec.is_none() {
                        last.end_sec = duration_secs;
                    }
                }
                return Some((section.album_title, section.album_performer, section.tracks));
            }
        }
    }
    None
}

pub fn inspect_audio_track(
    database: &Database,
    input: AudioSourceInput,
) -> AppResult<AudioTrackMetadata> {
    let mut opened = open_source(database, &input)?;
    let tags = parse_audio_tags(&mut opened, true);
    let has_cover = tags.cover.is_some() || find_folder_cover(&opened.path, &opened.root).is_some();

    let lrc_path = opened.path.with_extension("lrc");
    let lyrics = read_contained_sidecar_text(&lrc_path, &opened.root)
        .map(|text| parse_lrc(&text))
        .filter(|lines| !lines.is_empty())
        .or_else(|| tags.embedded_lyrics.as_deref().map(parse_lrc))
        .unwrap_or_default();

    let cue_match = find_matching_cue_for_audio(&opened.path, &opened.root, tags.duration_secs);
    let (cue_album, cue_artist, cue_tracks) = match cue_match {
        Some((a, p, tracks)) => (a, p, tracks),
        None => (String::new(), String::new(), Vec::new()),
    };

    let fallback_title = Path::new(&opened.file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| opened.file_name.clone());

    Ok(AudioTrackMetadata {
        title: if !tags.title.is_empty() {
            tags.title
        } else {
            fallback_title
        },
        artist: if !tags.artist.is_empty() {
            tags.artist
        } else {
            cue_artist
        },
        album: if !tags.album.is_empty() {
            tags.album
        } else {
            cue_album
        },
        track_number: tags.track_number,
        disc_number: tags.disc_number,
        duration_secs: tags.duration_secs,
        sample_rate: tags.sample_rate,
        bit_depth: tags.bit_depth,
        bitrate_kbps: tags.bitrate_kbps,
        channels: tags.channels,
        codec: opened.extension.to_ascii_uppercase(),
        file_size: opened.size,
        has_cover,
        lyrics,
        cue_tracks,
    })
}

pub fn resolve_audio_cue(
    database: &Database,
    input: AudioSourceInput,
) -> AppResult<ResolvedCueAlbum> {
    match input.source_kind.as_str() {
        "RESOURCE" => {
            let cue_id = input.resource_file_id.ok_or("AUDIO_NOT_FOUND")?;
            let (node_id, cue_abs, _cue_name, cue_ext, _cue_size, root_path) =
                lookup_resource_audio_row(database, cue_id)?;
            if !cue_ext.trim_start_matches('.').eq_ignore_ascii_case("cue") {
                return Err("AUDIO_UNSUPPORTED".into());
            }
            let cue_path = Path::new(&cue_abs);
            let cue_text = read_contained_sidecar_text(cue_path, Path::new(&root_path))
                .ok_or("AUDIO_READ_FAILED")?;
            let sections = parse_cue_sheet(&cue_text);
            let section = sections
                .into_iter()
                .find(|s| !s.tracks.is_empty())
                .ok_or("AUDIO_UNSUPPORTED")?;
            let ref_name = Path::new(&section.referenced_file)
                .file_name()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let ref_stem = Path::new(&section.referenced_file)
                .file_stem()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let cue_dir = cue_path.parent().ok_or("AUDIO_NOT_FOUND")?;
            let cue_dir_key = dir_key(cue_dir);

            // Look up visible sibling indexed audio files in the same directory under the same library root.
            let siblings: Vec<(i64, String, String, String, i64)> =
                database.read_snapshot(|c| {
                    let mut stmt = c
                    .prepare(
                        "SELECT rf.id, rf.node_id, rf.absolute_path, rf.file_name, rf.extension, rf.file_size
                         FROM resource_files rf
                         JOIN nodes n ON n.id = rf.node_id
                         WHERE n.library_root_id = (SELECT library_root_id FROM nodes WHERE id=?1)
                           AND n.node_type <> 'IGNORED'
                           AND rf.resource_type = 'AUDIO'",
                    )
                    .map_err(|_| "AUDIO_READ_FAILED".to_string())?;
                    let rows = stmt
                        .query_map([node_id], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, i64>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, String>(3)?,
                                r.get::<_, String>(4)?,
                                r.get::<_, i64>(5)?,
                            ))
                        })
                        .map_err(|_| "AUDIO_READ_FAILED".to_string())?
                        .collect::<Result<Vec<_>, _>>()
                        .map_err(|_| "AUDIO_READ_FAILED".to_string())?;
                    let mut visible = Vec::new();
                    for (rf_id, rf_node_id, abs, name, ext, size) in rows {
                        if db::ensure_node_visible_conn(c, rf_node_id).is_ok() {
                            visible.push((rf_id, abs, name, ext, size));
                        }
                    }
                    Ok(visible)
                })?;

            let same_dir: Vec<_> = siblings
                .into_iter()
                .filter(|(_, abs, _, ext, _)| {
                    is_previewable_audio_extension(ext)
                        && Path::new(abs)
                            .parent()
                            .is_some_and(|p| dir_key(p) == cue_dir_key)
                })
                .collect();

            let matched = same_dir
                .iter()
                .find(|(_, _, name, _, _)| name.to_ascii_lowercase() == ref_name)
                .or_else(|| {
                    same_dir.iter().find(|(_, _, name, _, _)| {
                        Path::new(name)
                            .file_stem()
                            .is_some_and(|s| s.to_string_lossy().to_ascii_lowercase() == ref_stem)
                    })
                })
                .or_else(|| {
                    if same_dir.len() == 1 {
                        same_dir.first()
                    } else {
                        None
                    }
                })
                .ok_or("AUDIO_NOT_FOUND")?;

            Ok(ResolvedCueAlbum {
                album_title: section.album_title,
                album_performer: section.album_performer,
                source_kind: "RESOURCE".into(),
                resource_file_id: Some(matched.0),
                folder_id: None,
                relative_path: None,
                file_name: matched.2.clone(),
                extension: matched.3.trim_start_matches('.').to_ascii_lowercase(),
                file_size: matched.4.max(0) as u64,
                tracks: section.tracks,
            })
        }
        "WORKSPACE" => {
            let folder_id = input.folder_id.ok_or("AUDIO_NOT_FOUND")?;
            let rel = input.relative_path.as_deref().ok_or("AUDIO_NOT_FOUND")?;
            let (_file, cue_path, root, _size, ext) =
                crate::workspace_files::open_checked_file(database, folder_id, rel)
                    .map_err(|_| "AUDIO_READ_FAILED".to_string())?;
            if !ext.eq_ignore_ascii_case("cue") {
                return Err("AUDIO_UNSUPPORTED".into());
            }
            let cue_text =
                read_contained_sidecar_text(&cue_path, &root).ok_or("AUDIO_READ_FAILED")?;
            let sections = parse_cue_sheet(&cue_text);
            let section = sections
                .into_iter()
                .find(|s| !s.tracks.is_empty())
                .ok_or("AUDIO_UNSUPPORTED")?;
            let ref_name = Path::new(&section.referenced_file)
                .file_name()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let ref_stem = Path::new(&section.referenced_file)
                .file_stem()
                .map(|s| s.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let cue_dir = cue_path.parent().ok_or("AUDIO_NOT_FOUND")?;
            let rel_parent = Path::new(rel)
                .parent()
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();

            let mut candidates = Vec::new();
            for entry in fs::read_dir(cue_dir)
                .map_err(|_| "AUDIO_READ_FAILED")?
                .flatten()
                .take(2048)
            {
                let p = entry.path();
                if !is_plain_non_reparse(&p, false) {
                    continue;
                }
                let e = p
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if is_previewable_audio_extension(&e) {
                    candidates.push(p);
                }
            }
            let matched = candidates
                .iter()
                .find(|p| {
                    p.file_name()
                        .is_some_and(|n| n.to_string_lossy().to_ascii_lowercase() == ref_name)
                })
                .or_else(|| {
                    candidates.iter().find(|p| {
                        p.file_stem()
                            .is_some_and(|s| s.to_string_lossy().to_ascii_lowercase() == ref_stem)
                    })
                })
                .or_else(|| {
                    if candidates.len() == 1 {
                        candidates.first()
                    } else {
                        None
                    }
                })
                .ok_or("AUDIO_NOT_FOUND")?;

            let file_name = matched
                .file_name()
                .ok_or("AUDIO_NOT_FOUND")?
                .to_string_lossy()
                .into_owned();
            let target_rel = if rel_parent.is_empty() {
                file_name.clone()
            } else {
                format!("{rel_parent}/{file_name}")
            };
            let opened =
                open_workspace_audio(database, folder_id, &target_rel, MAX_AUDIO_STREAM_BYTES)?;
            Ok(ResolvedCueAlbum {
                album_title: section.album_title,
                album_performer: section.album_performer,
                source_kind: "WORKSPACE".into(),
                resource_file_id: None,
                folder_id: Some(folder_id),
                relative_path: Some(target_rel),
                file_name: opened.file_name,
                extension: opened.extension,
                file_size: opened.size,
                tracks: section.tracks,
            })
        }
        _ => Err("AUDIO_UNSUPPORTED".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("m2shelf-audio-{label}-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn build_synthetic_flac(
        title: &str,
        artist: &str,
        album: &str,
        sample_rate: u32,
        bps: u32,
        total_samples: u64,
        png_cover: Option<&[u8]>,
    ) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"fLaC");

        // STREAMINFO (34 bytes)
        let mut si = [0u8; 34];
        // sample_rate (20 bits), channels-1 (3 bits, stereo=1), bps-1 (5 bits), total_samples (36 bits)
        let channels_m1 = 1u32;
        let bps_m1 = bps - 1;
        si[10] = ((sample_rate >> 12) & 0xFF) as u8;
        si[11] = ((sample_rate >> 4) & 0xFF) as u8;
        si[12] = (((sample_rate & 0x0F) << 4)
            | ((channels_m1 & 0x07) << 1)
            | ((bps_m1 >> 4) & 0x01)) as u8;
        si[13] = ((((bps_m1 & 0x0F) as u64) << 4) | ((total_samples >> 32) & 0x0F)) as u8;
        si[14] = ((total_samples >> 24) & 0xFF) as u8;
        si[15] = ((total_samples >> 16) & 0xFF) as u8;
        si[16] = ((total_samples >> 8) & 0xFF) as u8;
        si[17] = (total_samples & 0xFF) as u8;
        out.extend_from_slice(&[0x00, 0x00, 0x00, 34]);
        out.extend_from_slice(&si);

        // VORBIS_COMMENT
        let mut vc = Vec::new();
        let vendor = b"m2shelf-test";
        vc.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
        vc.extend_from_slice(vendor);
        let items = [
            format!("TITLE={title}"),
            format!("ARTIST={artist}"),
            format!("ALBUM={album}"),
            "TRACKNUMBER=03/12".to_string(),
        ];
        vc.extend_from_slice(&(items.len() as u32).to_le_bytes());
        for item in items {
            vc.extend_from_slice(&(item.len() as u32).to_le_bytes());
            vc.extend_from_slice(item.as_bytes());
        }
        let vc_last = if png_cover.is_none() { 0x80 } else { 0x00 };
        let vc_len = vc.len();
        out.extend_from_slice(&[
            vc_last | 4,
            ((vc_len >> 16) & 0xFF) as u8,
            ((vc_len >> 8) & 0xFF) as u8,
            (vc_len & 0xFF) as u8,
        ]);
        out.extend_from_slice(&vc);

        if let Some(img) = png_cover {
            let mut pic = Vec::new();
            pic.extend_from_slice(&3u32.to_be_bytes()); // Front cover
            let mime = b"image/png";
            pic.extend_from_slice(&(mime.len() as u32).to_be_bytes());
            pic.extend_from_slice(mime);
            pic.extend_from_slice(&0u32.to_be_bytes()); // desc len
            pic.extend_from_slice(&[0u8; 16]); // w, h, depth, colors
            pic.extend_from_slice(&(img.len() as u32).to_be_bytes());
            pic.extend_from_slice(img);
            let pic_len = pic.len();
            out.extend_from_slice(&[
                0x80 | 6,
                ((pic_len >> 16) & 0xFF) as u8,
                ((pic_len >> 8) & 0xFF) as u8,
                (pic_len & 0xFF) as u8,
            ]);
            out.extend_from_slice(&pic);
        }
        out.extend_from_slice(&[0u8; 64]);
        out
    }

    #[test]
    fn validates_audio_extensions_and_root_containment() {
        assert!(is_previewable_audio_extension(".flac"));
        assert!(is_previewable_audio_extension("MP3"));
        assert!(!is_previewable_audio_extension("exe"));
        assert_eq!(mime_for_audio_extension("flac"), "audio/flac");

        let root = unique_dir("root");
        let outside = unique_dir("outside");
        let inside_file = root.join("track01.flac");
        let outside_file = outside.join("leak.flac");
        fs::write(&inside_file, b"fLaC0123456789").unwrap();
        fs::write(&outside_file, b"fLaC9876543210").unwrap();

        assert!(
            validate_contained_file(&inside_file, &root, Some(14), MAX_AUDIO_STREAM_BYTES).is_ok()
        );
        assert_eq!(
            validate_contained_file(&outside_file, &root, Some(14), MAX_AUDIO_STREAM_BYTES)
                .unwrap_err(),
            "AUDIO_OUTSIDE_ROOT"
        );
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn parses_http_byte_ranges_and_streams_206_chunks() {
        assert_eq!(
            parse_byte_range("bytes=0-99", 500),
            Some(ParsedRange::Range(0, 99))
        );
        assert_eq!(
            parse_byte_range("bytes=100-", 500),
            Some(ParsedRange::Range(100, 499))
        );
        assert_eq!(
            parse_byte_range("bytes=-50", 500),
            Some(ParsedRange::Range(450, 499))
        );
        assert_eq!(
            parse_byte_range("bytes=600-700", 500),
            Some(ParsedRange::Unsatisfiable)
        );

        let root = unique_dir("stream");
        let file_path = root.join("ost.flac");
        let payload: Vec<u8> = (0..1024).map(|i| (i % 251) as u8).collect();
        fs::write(&file_path, &payload).unwrap();
        let (f, resolved, canonical_root, size) =
            validate_contained_file(&file_path, &root, Some(1024), MAX_AUDIO_STREAM_BYTES).unwrap();
        let opened = OpenedAudio {
            file: f,
            path: resolved,
            root: canonical_root,
            size,
            extension: "flac".into(),
            file_name: "ost.flac".into(),
        };
        let resp = serve_audio_stream(opened, false, Some("bytes=10-29"));
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 10-29/1024"
        );
        assert_eq!(resp.body(), &payload[10..30]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn parses_flac_hires_tags_cover_cue_and_lrc() {
        let dir = unique_dir("inspect");
        let db = Database::new(dir.join("db.sqlite"));
        db.migrate().unwrap();

        let root_dir = dir.join("Library");
        let work_dir = root_dir.join("WorkA").join("CDs");
        fs::create_dir_all(&work_dir).unwrap();

        let fake_png = b"\x89PNG\r\n\x1a\n0000IHDR";
        let flac_bytes = build_synthetic_flac(
            "残酷な天使のテーゼ",
            "高橋洋子",
            "OST Vol.1",
            96_000,
            24,
            96_000 * 240,
            Some(fake_png),
        );
        let flac_path = work_dir.join("Disc1.flac");
        fs::write(&flac_path, &flac_bytes).unwrap();
        fs::write(
            work_dir.join("Disc1.lrc"),
            "[00:10.50]Line One\n[00:10.50]第一句翻译\n[00:25.00][01:05.00]Chorus\n",
        )
        .unwrap();
        fs::write(
            work_dir.join("Disc1.cue"),
            "PERFORMER \"Composer\"\nTITLE \"Complete OST\"\nFILE \"Disc1.flac\" WAVE\n  TRACK 01 AUDIO\n    TITLE \"Opening\"\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    TITLE \"Battle Theme\"\n    INDEX 01 01:30:38\n",
        )
        .unwrap();

        let conn = db.connect().unwrap();
        conn.execute(
            "INSERT INTO library_roots(path, display_name, media_kind, recognition_mode) VALUES(?1, 'Lib', 'VIDEO', 'FOLDER')",
            [root_dir.to_string_lossy().as_ref()],
        )
        .unwrap();
        let root_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO nodes(library_root_id, parent_node_id, absolute_path, folder_name, display_name, node_type) VALUES(?1, NULL, ?2, 'WorkA', 'WorkA', 'WORK')",
            rusqlite::params![root_id, root_dir.join("WorkA").to_string_lossy().as_ref()],
        )
        .unwrap();
        let node_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO resource_files(node_id, absolute_path, file_name, extension, resource_type, file_size, modified_at) VALUES(?1, ?2, 'Disc1.flac', '.flac', 'AUDIO', ?3, '2026-01-01T00:00:00Z')",
            rusqlite::params![node_id, flac_path.to_string_lossy().as_ref(), flac_bytes.len() as i64],
        )
        .unwrap();
        let rf_id = conn.last_insert_rowid();
        drop(conn);

        let meta = inspect_audio_track(
            &db,
            AudioSourceInput {
                source_kind: "RESOURCE".into(),
                resource_file_id: Some(rf_id),
                folder_id: None,
                relative_path: None,
            },
        )
        .unwrap();
        assert_eq!(meta.title, "残酷な天使のテーゼ");
        assert_eq!(meta.artist, "高橋洋子");
        assert_eq!(meta.album, "OST Vol.1");
        assert_eq!(meta.sample_rate, Some(96_000));
        assert_eq!(meta.bit_depth, Some(24));
        assert_eq!(meta.channels, Some(2));
        assert_eq!(meta.track_number, Some(3));
        assert!(meta.has_cover);
        assert_eq!(meta.lyrics.len(), 3);
        assert_eq!(meta.lyrics[0].translation.as_deref(), Some("第一句翻译"));
        assert_eq!(meta.cue_tracks.len(), 2);
        assert_eq!(meta.cue_tracks[0].title, "Opening");
        assert!((meta.cue_tracks[1].start_sec - (90.0 + 38.0 / 75.0)).abs() < 0.01);

        let req = Request::builder()
            .method("GET")
            .uri(format!("http://m2audio.localhost/cover/resource/{rf_id}"))
            .body(Vec::new())
            .unwrap();
        let cover_resp = serve_protocol(&db, req);
        assert_eq!(cover_resp.status(), StatusCode::OK);
        assert_eq!(
            cover_resp.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/png"
        );
        assert_eq!(cover_resp.body(), fake_png);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn matches_cd_folder_cover_across_scans_catalog_codes_and_aspect_ratio() {
        let root = unique_dir("cd-cover");
        let album_dir = root.join("[091104] Dear My Friend (GNCA-0149)");
        let disc_dir = album_dir.join("CD1");
        let scans_dir = album_dir.join("Scans");
        fs::create_dir_all(&disc_dir).unwrap();
        fs::create_dir_all(&scans_dir).unwrap();

        let audio_file = disc_dir.join("GNCA-0149.flac");
        fs::write(&audio_file, b"fLaC0000").unwrap();

        let make_png = |w: u32, h: u32, marker: u8| -> Vec<u8> {
            let img = image::RgbaImage::from_pixel(w, h, image::Rgba([marker, 20, 30, 255]));
            let mut out = std::io::Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(img)
                .write_to(&mut out, image::ImageFormat::Png)
                .unwrap();
            out.into_inner()
        };

        // Wide double-page booklet spread, back cover, and square front jacket inside Scans/
        let spread = make_png(600, 200, 10);
        let back = make_png(300, 300, 20);
        let jacket = make_png(300, 300, 99);
        fs::write(scans_dir.join("00_spread.png"), &spread).unwrap();
        fs::write(scans_dir.join("01_back.png"), &back).unwrap();
        fs::write(scans_dir.join("Jacket.png"), &jacket).unwrap();

        let (mime, picked) =
            find_folder_cover(&audio_file, &root).expect("should match Scans/Jacket.png");
        assert_eq!(mime, "image/png");
        assert_eq!(picked, jacket);

        // Same-directory catalog-code cover overrides Scans/ subdirectory
        let direct_cat = make_png(320, 320, 77);
        fs::write(disc_dir.join("GNCA-0149.png"), &direct_cat).unwrap();
        let (_, picked2) =
            find_folder_cover(&audio_file, &root).expect("should match direct catalog cover");
        assert_eq!(picked2, direct_cat);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn protocol_validation_malformed_headers_and_cue_visibility_boundaries() {
        // 1. 协议 URL 严格校验（拒绝 fragment、未知查询参数、非 GET/HEAD、非法 ID）
        let make_req = |method: &str, uri: &str| {
            Request::builder()
                .method(method)
                .uri(uri)
                .body(Vec::new())
                .unwrap()
        };
        assert_eq!(
            parse_protocol_request(&make_req("GET", "http://m2audio.localhost/resource/12?v=1")),
            Some(ProtocolTarget::AudioResource(12))
        );
        assert_eq!(
            parse_protocol_request(&make_req(
                "GET",
                "http://m2audio.localhost/resource/12?extra=1"
            )),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req(
                "GET",
                "http://m2audio.localhost/resource/12?v=1&v=2"
            )),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req("GET", "http://m2audio.localhost/workspace/1")),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req("GET", "http://m2audio.localhost/workspace/1?p=")),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req("POST", "http://m2audio.localhost/resource/12")),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req("GET", "http://m2audio.localhost/resource/0")),
            None
        );
        assert_eq!(
            parse_protocol_request(&make_req("GET", "http://evil.localhost/resource/12")),
            None
        );

        // 2. BMP 封面签名识别与伪造拒绝
        let mut fake_bmp = vec![0u8; 32];
        fake_bmp[0] = b'B';
        fake_bmp[1] = b'M';
        assert_eq!(sniff_image_mime(&fake_bmp), Some("image/bmp"));
        assert_eq!(sniff_image_mime(b"not-an-image"), None);

        // 3. 截断/畸形 MP3 ID3 与 64 位溢出扩展盒 M4A 不会 panic 或放大内存
        let dir = unique_dir("malformed-headers");
        let bad_mp3 = dir.join("truncated.mp3");
        // ID3v2.3 header claiming ~8 MiB tag size inside a 16-byte file
        let mut mp3_bytes = vec![b'I', b'D', b'3', 3, 0, 0, 0x04, 0x00, 0x00, 0x00];
        mp3_bytes.extend_from_slice(&[0u8; 6]);
        fs::write(&bad_mp3, &mp3_bytes).unwrap();
        let mut f_mp3 = File::open(&bad_mp3).unwrap();
        let mp3_tags = parse_mp3(&mut f_mp3, mp3_bytes.len() as u64, true);
        assert!(mp3_tags.title.is_empty());

        let bad_m4a = dir.join("overflow.m4a");
        // Extended 64-bit box with u64::MAX size
        let mut m4a_bytes = Vec::new();
        m4a_bytes.extend_from_slice(&1u32.to_be_bytes());
        m4a_bytes.extend_from_slice(b"free");
        m4a_bytes.extend_from_slice(&u64::MAX.to_be_bytes());
        fs::write(&bad_m4a, &m4a_bytes).unwrap();
        let mut f_m4a = File::open(&bad_m4a).unwrap();
        let m4a_tags = parse_m4a(&mut f_m4a, m4a_bytes.len() as u64, true);
        assert!(m4a_tags.title.is_empty());

        // 4. resolve_audio_cue(RESOURCE) 不得返回 IGNORED 隐藏节点下的音频，且兼容路径大小写/斜杠差异
        let db = Database::new(dir.join("cue.sqlite"));
        db.migrate().unwrap();
        let root_dir = dir.join("Lib");
        let cd_dir = root_dir.join("Show").join("CDs");
        fs::create_dir_all(&cd_dir).unwrap();
        let cue_path = cd_dir.join("Album.cue");
        let hidden_flac = cd_dir.join("Hidden.flac");
        let visible_flac = cd_dir.join("Visible.flac");
        fs::write(
            &cue_path,
            "TITLE \"OST\"\nFILE \"Hidden.flac\" WAVE\n  TRACK 01 AUDIO\n    TITLE \"T1\"\n    INDEX 01 00:00:00\n",
        )
        .unwrap();
        fs::write(&hidden_flac, b"fLaC00001111").unwrap();
        fs::write(&visible_flac, b"fLaC22223333").unwrap();

        let conn = db.connect().unwrap();
        conn.execute(
            "INSERT INTO library_roots(path, display_name, media_kind, recognition_mode) VALUES(?1, 'Lib', 'VIDEO', 'FOLDER')",
            [root_dir.to_string_lossy().as_ref()],
        )
        .unwrap();
        let root_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO nodes(library_root_id, parent_node_id, absolute_path, folder_name, display_name, node_type) VALUES(?1, NULL, ?2, 'Show', 'Show', 'WORK')",
            rusqlite::params![root_id, root_dir.join("Show").to_string_lossy().as_ref()],
        )
        .unwrap();
        let visible_node = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO nodes(library_root_id, parent_node_id, absolute_path, folder_name, display_name, node_type) VALUES(?1, ?2, ?3, 'HiddenSub', 'HiddenSub', 'IGNORED')",
            rusqlite::params![root_id, visible_node, cd_dir.to_string_lossy().as_ref()],
        )
        .unwrap();
        let hidden_node = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO resource_files(node_id, absolute_path, file_name, extension, resource_type, file_size, modified_at) VALUES(?1, ?2, 'Album.cue', '.cue', 'OTHER', 100, '2026-01-01T00:00:00Z')",
            rusqlite::params![visible_node, cue_path.to_string_lossy().as_ref()],
        )
        .unwrap();
        let cue_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO resource_files(node_id, absolute_path, file_name, extension, resource_type, file_size, modified_at) VALUES(?1, ?2, 'Hidden.flac', '.flac', 'AUDIO', 12, '2026-01-01T00:00:00Z')",
            rusqlite::params![hidden_node, hidden_flac.to_string_lossy().as_ref()],
        )
        .unwrap();
        // 使用正斜杠存储可见音频路径以验证跨分隔符目录匹配
        let slash_visible = visible_flac.to_string_lossy().replace('\\', "/");
        conn.execute(
            "INSERT INTO resource_files(node_id, absolute_path, file_name, extension, resource_type, file_size, modified_at) VALUES(?1, ?2, 'Visible.flac', '.flac', 'AUDIO', 12, '2026-01-01T00:00:00Z')",
            rusqlite::params![visible_node, slash_visible],
        )
        .unwrap();
        let visible_rf_id = conn.last_insert_rowid();
        drop(conn);

        // Hidden.flac 挂在 IGNORED 节点上必须被过滤，最终只能匹配到同目录唯一可见的 Visible.flac
        let resolved = resolve_audio_cue(
            &db,
            AudioSourceInput {
                source_kind: "RESOURCE".into(),
                resource_file_id: Some(cue_id),
                folder_id: None,
                relative_path: None,
            },
        )
        .unwrap();
        assert_eq!(resolved.resource_file_id, Some(visible_rf_id));
        assert_eq!(resolved.file_name, "Visible.flac");

        let _ = fs::remove_dir_all(dir);
    }
}
