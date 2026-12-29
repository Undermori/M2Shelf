mod alias_sync;
mod audio_preview;
mod auto_match;
mod bangumi;
mod book_highlights;
mod cache;
mod card_progress;
mod cjk_search;
mod collection;
mod collection_backup;
mod comic_reader;
mod comics;
mod commands;
mod cover_selection;
mod db;
mod ebooks;
mod episode_watch;
mod free_notes;
mod incremental;
#[cfg(test)]
mod incremental_tests;
mod kindle_books;
mod library_paths;
mod library_relocation;
mod logical_works;
mod media_scraper;
pub mod models;
mod mpv_ipc;
mod next_volume;
mod notes;
mod notes_export;
mod organize;
mod pdf_cover;
mod pdf_fast;
mod player;
pub mod portable_update;
mod poster_cache;
mod poster_cache_db;
mod poster_resource;
mod psd_preview;
#[cfg(test)]
mod reader_extension_tests;
#[cfg(test)]
mod review_tests;
mod scan_changes;
mod scanner;
mod scraper_metadata;
mod screenshot_gallery;
mod search_filters;
mod single_instance;
mod smart_mixed;
mod text_books;
mod text_reader_settings;
mod title_extractor;
mod tmdb;
mod tmdb_credentials;
pub mod update;
mod video_presentation;
mod video_preview;
mod window_state;
mod workbench_cache;
mod workbench_clipboard;
mod workbench_watcher;
mod works;
mod workspace_drag;
mod workspace_files;

use std::{
    io,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

use db::Database;
use scanner::ScanControl;
use tauri::{AppHandle, Manager, PhysicalSize, RunEvent, WindowEvent};

pub const DATABASE_URL: &str = "sqlite:morimediashelf.db";

pub struct AppState {
    mpv_monitor: mpv_ipc::Monitor,
    workbench_watcher: workbench_watcher::Watcher,
    database: Database,
    default_cover_cache_dir: PathBuf,
    scan_lifecycle: Mutex<()>,
    scan_worker_active: std::sync::Arc<AtomicBool>,
    active_scan: Mutex<Option<ScanControl>>,
    window_size: window_state::WindowSizeMemory,
    update_manager: update::UpdateManager,
    update_recovery_notice: Mutex<Option<String>>,
    collection_restore_notice: Mutex<Option<String>>,
    update_exit_in_progress: AtomicBool,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = single_instance::wait_for_collection_restart_parent() {
        eprintln!("collection restart failed: {error}");
        return;
    }
    let active_update_transaction = match portable_update::current_update_transaction_id() {
        Ok(value) => value,
        Err(error) => {
            eprintln!("invalid Portable update transaction argument: {error}");
            return;
        }
    };
    if let Some(transaction_id) = active_update_transaction.as_deref() {
        if let Err(error) =
            portable_update::authenticate_update_transaction_before_mutex(transaction_id)
        {
            eprintln!("rejected unauthenticated Portable update child: {error}");
            return;
        }
    }
    if let Err(error) =
        portable_update::wait_for_update_mutex_before_startup(active_update_transaction.as_deref())
    {
        eprintln!("failed to wait for Portable update helper: {error}");
        return;
    }
    let _single_instance_guard = match single_instance::acquire() {
        Ok(Some(guard)) => guard,
        Ok(None) => {
            single_instance::focus_existing_instance();
            return;
        }
        Err(error) => {
            eprintln!("failed to acquire single-instance guard: {error}");
            return;
        }
    };
    let app = audio_preview::register(poster_resource::register(tauri::Builder::default()))
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| io::Error::other(format!("无法确定应用数据目录：{error}")))?;
            std::fs::create_dir_all(&app_data_dir)?;
            let collection_restore_notice =
                collection_backup::startup(&app_data_dir).map_err(io::Error::other)?;
            let update_cache_dir = app_data_dir.join("updates");
            let default_cover_cache_dir = app_data_dir.join("cache").join("covers");
            let database = Database::new(app_data_dir.join("morimediashelf.db"));
            database.migrate().map_err(io::Error::other)?;
            tmdb_credentials::initialize(&database).map_err(io::Error::other)?;
            let saved_window_size = database.get_window_size().map_err(io::Error::other)?;
            let initial_window_size = if let Some(window) = app.get_webview_window("main") {
                saved_window_size
                    .and_then(|size| window_state::restore_window_size(&window, size))
                    .or_else(|| {
                        window.inner_size().ok().and_then(|physical_size| {
                            window_state::capture_normal_window_size(&window, physical_size, None)
                        })
                    })
            } else {
                None
            };
            let configured_cache = database
                .poster_cache_root(&default_cover_cache_dir)
                .map_err(io::Error::other)?;
            let library_roots = database.library_paths().map_err(io::Error::other)?;
            let update_recovery_notice =
                match update::ensure_safe_update_cache(&update_cache_dir, &library_roots) {
                    Ok(_) => {
                        if let Err(error) =
                            portable_update::mark_interrupted_transactions_recovery_required(
                                &update_cache_dir,
                                active_update_transaction.as_deref(),
                            )
                        {
                            eprintln!("failed to mark interrupted update transaction: {error}");
                        }
                        if let Err(error) = portable_update::cleanup_completed_transactions(
                            &update_cache_dir,
                            &library_roots,
                        ) {
                            eprintln!("failed to clean completed update transactions: {error}");
                        }
                        match portable_update::read_rollback_notice(&update_cache_dir) {
                            Ok(value) => value,
                            Err(error) => {
                                eprintln!("failed to read update rollback notice: {error}");
                                None
                            }
                        }
                    }
                    Err(error) => {
                        eprintln!("disabled unsafe application update cache: {error}");
                        None
                    }
                };
            let source_roots = database
                .read_only_source_paths()
                .map_err(io::Error::other)?;
            if let Ok(validated) = cache::validate_cache_location(&configured_cache, source_roots) {
                let is_default = cache::is_equal_or_within(&validated, &default_cover_cache_dir)
                    && cache::is_equal_or_within(&default_cover_cache_dir, &validated);
                if is_default {
                    cache::ensure_directories(&validated).map_err(io::Error::other)?;
                }
            }
            app.manage(AppState {
                mpv_monitor: mpv_ipc::Monitor::default(),
                workbench_watcher: workbench_watcher::Watcher::default(),
                database,
                default_cover_cache_dir,
                scan_lifecycle: Mutex::new(()),
                scan_worker_active: std::sync::Arc::new(AtomicBool::new(false)),
                active_scan: Mutex::new(None),
                window_size: window_state::WindowSizeMemory::new(initial_window_size),
                update_manager: update::UpdateManager::new(update_cache_dir),
                update_recovery_notice: Mutex::new(update_recovery_notice),
                collection_restore_notice: Mutex::new(
                    collection_restore_notice.map(str::to_string),
                ),
                update_exit_in_progress: AtomicBool::new(false),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::tmdb_search,
            commands::tmdb_detail,
            commands::tmdb_bind,
            commands::tmdb_clear,
            commands::tmdb_status,
            commands::tmdb_match_diagnostics,
            commands::tmdb_open_page,
            commands::tmdb_cancel,
            commands::tmdb_retry_cover,
            commands::tmdb_configure,
            commands::get_book_catalogue,
            commands::correct_book_organization,
            commands::get_app_bootstrap,
            commands::get_comic_detail,
            commands::get_next_volume,
            commands::confirm_next_volume,
            commands::episode_watch_snapshot,
            commands::set_episode_watched,
            commands::clear_episode_watch,
            commands::open_comic_book,
            commands::open_comic_in_explorer,
            commands::read_book_document,
            commands::read_epub_illustration,
            commands::read_pdf_range,
            commands::read_comic_page,
            commands::update_comic_progress,
            commands::list_comic_bookmarks,
            commands::add_comic_bookmark,
            commands::remove_comic_bookmark,
            commands::list_book_highlights,
            commands::add_book_highlight,
            commands::remove_book_highlight,
            commands::acknowledge_update_recovery_notice,
            commands::show_main_window,
            commands::list_library_roots,
            commands::set_library_hidden_from_all,
            commands::add_library_root,
            commands::remove_library_root,
            commands::update_library_root_name,
            commands::open_library_root_in_explorer,
            commands::set_library_auto_bangumi,
            commands::get_all_resources,
            commands::card_progress,
            commands::list_hidden_nodes,
            commands::list_recently_watched,
            commands::remove_recent_activity,
            commands::clear_recent_activity,
            commands::preview_embedded_cover,
            commands::begin_cover_selection,
            commands::cover_selection_candidates,
            commands::apply_cover_selection,
            commands::discard_cover_selection,
            commands::preview_library_relocation,
            commands::apply_library_relocation,
            commands::discard_library_relocation,
            commands::validate_library_path,
            commands::get_private_note,
            commands::save_private_note,
            commands::list_work_notes,
            commands::export_work_note_entries,
            commands::save_note_markdown,
            commands::list_screenshot_folders,
            commands::import_screenshot_folder,
            commands::refresh_screenshot_folder,
            commands::update_screenshot_folder,
            commands::remove_screenshot_folder,
            commands::list_screenshots,
            commands::locate_screenshot,
            commands::batch_update_screenshots,
            commands::update_screenshot,
            commands::set_screenshot_starred,
            commands::read_screenshot_image,
            commands::reveal_screenshot,
            commands::auto_match_screenshots,
            commands::list_workspace_folders,
            commands::import_workspace_folder,
            commands::update_workspace_folder,
            commands::remove_workspace_folder,
            commands::set_workspace_folder_pinned,
            commands::list_workspace_entries,
            commands::list_workspace_virtual,
            commands::update_workspace_file_meta,
            commands::batch_update_workspace_starred,
            commands::read_workspace_thumbnail,
            commands::read_workspace_preview,
            commands::inspect_workspace_file,
            commands::read_workspace_text_preview,
            commands::read_workspace_pdf_range,
            commands::copy_workspace_image_to_clipboard,
            commands::open_workspace_file,
            commands::reveal_workspace_file,
            commands::workspace_file_path,
            commands::drag_workspace_file,
            commands::drag_workspace_files,
            commands::drag_screenshots,
            commands::copy_screenshot_to_clipboard,
            commands::get_target_workbench_links,
            commands::apply_workbench_cover,
            commands::set_workbench_watch_active,
            commands::get_free_notes_directory,
            commands::set_free_notes_directory,
            commands::open_free_notes_directory,
            commands::list_free_notes,
            commands::list_free_note_folders,
            commands::add_free_note_folder,
            commands::remove_free_note_folder,
            commands::open_free_note_folder,
            commands::delete_free_note_folder,
            commands::read_free_note,
            commands::create_free_note,
            commands::create_free_note_folder,
            commands::save_free_note,
            commands::rename_free_note,
            commands::delete_free_note,
            commands::reveal_free_note,
            commands::open_free_note_external,
            commands::read_free_note_asset,
            commands::read_external_markdown_file,
            commands::collection_statuses,
            commands::set_collection_status,
            commands::export_collection_backup,
            commands::prepare_collection_restore,
            commands::discard_collection_restore,
            commands::apply_collection_restore,
            commands::collection_restore_notice,
            commands::list_favorite_folders,
            commands::create_favorite_folder,
            commands::rename_favorite_folder,
            commands::delete_favorite_folder,
            commands::list_favorite_folder_nodes,
            commands::batch_add_nodes_to_favorite,
            commands::batch_remove_nodes_from_favorite,
            commands::browse_library,
            commands::get_node_detail,
            commands::get_work_detail,
            commands::search_library,
            commands::search_extensions,
            commands::organize_issues,
            commands::set_issue_reminder,
            commands::start_scan,
            commands::match_existing_content,
            commands::cancel_scan,
            commands::get_scan_status,
            commands::set_node_type,
            commands::reset_node_type,
            commands::batch_set_node_type,
            commands::batch_reset_node_type,
            commands::set_node_display_name,
            commands::list_user_tags,
            commands::create_or_assign_user_tag,
            commands::assign_user_tag,
            commands::batch_assign_tag,
            commands::batch_create_and_assign_tag,
            commands::rename_user_tag,
            commands::unassign_user_tag,
            commands::delete_user_tag,
            commands::get_bangumi_search_prefill,
            commands::search_bangumi,
            commands::bind_bangumi,
            commands::bind_work_bangumi,
            commands::retry_work_bangumi_cover,
            commands::clear_work_bangumi_binding,
            commands::retry_bangumi_cover,
            commands::sync_pending_bangumi_aliases,
            commands::clear_bangumi_binding,
            commands::set_container_cover,
            commands::clear_node_cover,
            commands::get_cover_data_url,
            commands::get_book_cover_data_url,
            commands::begin_pdf_cover,
            commands::commit_pdf_cover,
            commands::cancel_pdf_cover,
            commands::get_settings,
            commands::get_text_reader_settings,
            commands::update_text_reader_settings,
            commands::list_system_fonts,
            commands::set_library_scan_warnings_ignored,
            commands::update_settings,
            commands::get_collection_sort_preferences,
            commands::update_collection_sort_preference,
            commands::get_workbench_sort_preferences,
            commands::update_workbench_sort_preference,
            commands::test_mpv,
            commands::tmdb_credential_status,
            commands::tmdb_select_source,
            commands::tmdb_verify,
            commands::tmdb_delete_personal,
            commands::play_media,
            commands::list_playback_positions,
            commands::clear_playback_position,
            commands::open_node_in_explorer,
            commands::open_media_in_explorer,
            commands::open_resource_file,
            commands::read_audio_resource,
            commands::inspect_audio_track,
            commands::resolve_audio_cue,
            commands::open_resource_in_explorer,
            commands::open_cover_cache_directory,
            commands::open_external_url,
            commands::open_bangumi_subject,
            commands::get_cache_stats,
            commands::get_poster_cache_status,
            commands::get_poster_cache_failures,
            commands::retry_poster_cache,
            commands::clear_cover_cache,
            commands::rebuild_index,
            commands::check_for_update,
            commands::download_update,
            commands::get_update_download_status,
            commands::install_downloaded_update,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build M²Shelf");

    app.run(|app, event| match event {
        RunEvent::WindowEvent { label, event, .. } if label == "main" => match event {
            WindowEvent::Resized(physical_size) => {
                remember_main_window_size(app, physical_size, None);
            }
            WindowEvent::Moved(_) => {
                remember_current_main_window_size(app);
            }
            WindowEvent::ScaleFactorChanged {
                scale_factor,
                new_inner_size,
                ..
            } => {
                remember_main_window_size(app, new_inner_size, Some(scale_factor));
            }
            // Capture once more while the native window is still available. SQLite is not
            // touched here; the single persistence write remains in ExitRequested below.
            WindowEvent::CloseRequested { .. } => remember_current_main_window_size(app),
            _ => {}
        },
        RunEvent::ExitRequested { .. } => {
            remember_current_main_window_size(app);
            // Preserve the existing shutdown contract: request scan cancellation before the one
            // small application-settings write, and never wait for or resume background work.
            commands::cancel_scan_on_exit(app);
            let state = app.state::<AppState>();
            state.workbench_watcher.stop();
            if !state.update_exit_in_progress.load(Ordering::Acquire) {
                if let Some(size) = state.window_size.get() {
                    if let Err(error) = state.database.save_window_size(size) {
                        eprintln!("failed to persist main window size: {error}");
                    }
                }
            }
        }
        _ => {}
    });
}

fn remember_current_main_window_size(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(physical_size) = window.inner_size() else {
        return;
    };
    if let Some(size) = window_state::capture_normal_window_size(&window, physical_size, None) {
        app.state::<AppState>().window_size.remember(size);
    }
}

fn remember_main_window_size(
    app: &AppHandle,
    physical_size: PhysicalSize<u32>,
    scale_factor: Option<f64>,
) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Some(size) =
        window_state::capture_normal_window_size(&window, physical_size, scale_factor)
    {
        app.state::<AppState>().window_size.remember(size);
    }
}

#[cfg(test)]
mod codex_coverage_tests;
