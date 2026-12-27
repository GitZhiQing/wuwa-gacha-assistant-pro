pub mod app_restore;
pub mod assets;
pub mod attribution;
pub mod catalog;
pub mod cloud;
pub mod commands;
pub mod constants;
pub mod credentials;
pub mod db;
pub mod diag;
pub mod dto;
pub mod fetcher;
pub mod import_export;
pub mod legacy;
pub mod link;
pub mod log_capture;
pub mod merge;
pub mod model;
pub mod net;
pub mod normalize;
pub mod rules;
pub mod state;
pub mod storage;
pub mod sync;
pub mod trust;
pub mod util;

#[cfg(test)]
mod rules_refactor_tests;
#[cfg(test)]
mod rules_tests;

use crate::db::Database;
use crate::state::AppState;
use percent_encoding::percent_decode_str;
use std::sync::Arc;
use tauri::{Emitter, Manager};

pub fn run() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn"))
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("wuwa-asset", |ctx, request| {
            let app = ctx.app_handle();
            let uri = request.uri();
            let path = uri.path();
            let asset_id = path
                .strip_prefix("/asset/")
                .and_then(|rest| rest.split('/').next())
                .and_then(|seg| percent_decode_str(seg).decode_utf8().ok())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let variant = uri
                .query()
                .and_then(|q| {
                    q.split('&').find_map(|kv| {
                        let (k, v) = kv.split_once('=')?;
                        if k == "v" {
                            v.parse::<usize>().ok()
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or(0);
            if !asset_id.is_empty() {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    if let Some((bytes, content_type)) =
                        state.assets.read_asset_bytes(&asset_id, variant)
                    {
                        if let Ok(resp) = http::Response::builder()
                            .status(200)
                            .header("Content-Type", content_type)
                            .header("Cache-Control", "public, max-age=31536000, immutable")
                            .header("X-Content-Type-Options", "nosniff")
                            .body(bytes)
                        {
                            return resp;
                        }
                    }
                }
            }
            http::Response::builder()
                .status(404)
                .header("Content-Type", "text/plain")
                .header("X-Content-Type-Options", "nosniff")
                .body(Vec::new())
                .unwrap_or_else(|_| http::Response::new(Vec::new()))
        })
        .setup(|app| {
            let default_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("app data dir unavailable: {e}"))?;
            let config_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| default_data_dir.clone());
            let data_dir = storage::resolve_data_dir(&default_data_dir, &config_dir);
            std::fs::create_dir_all(&data_dir)
                .map_err(|e| format!("app data dir create failed: {e}"))?;
            legacy::backup_legacy_data_once(&data_dir);
            cloud::cleanup_stale_profiles(&data_dir);
            let db = Database::open(&data_dir.join(storage::DB_FILE_NAME))
                .map_err(|e| format!("database open failed: {e}"))?;
            let state = AppState::new(data_dir.clone(), Arc::new(db))
                .map_err(|e| format!("state init failed: {e}"))?;
            app.manage(state.clone());
            let handle = app.handle().clone();
            state.refresh_log_watcher(&handle);

            // Optional background checks only when a release build configured a source.
            if state
                .catalog_manager
                .update_base
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
            {
                let state2 = state.clone();
                let handle2 = handle.clone();
                tauri::async_runtime::spawn(async move {
                    match state2.check_catalog_update().await {
                        Ok(_) => {
                            let _ = handle2.emit("catalog://updated", dto::catalog_status(&state2));
                        }
                        Err(e) => {
                            let _ = handle2.emit(
                                "catalog://update-failed",
                                serde_json::json!({
                                    "message": e.to_string(),
                                    "status": dto::catalog_status(&state2)
                                }),
                            );
                        }
                    }
                });
            }
            if state.settings.read().asset_auto_download {
                let status = state.assets.status();
                if status.configured && status.installed.is_none() && !status.downloading {
                    state.start_asset_update(&handle, "featured".to_string());
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_overview,
            commands::get_gacha_summary,
            commands::get_codex,
            commands::get_banner_list,
            commands::get_banner_detail,
            commands::get_records,
            commands::get_sync_state,
            commands::start_sync,
            commands::submit_manual_link,
            commands::preview_app_data_import,
            commands::confirm_pending_region,
            commands::discard_pending_link,
            commands::update_account_label,
            commands::set_account_timezone,
            commands::delete_account,
            commands::add_log_candidate,
            commands::remove_log_candidate,
            commands::refresh_log_candidates,
            commands::open_cloud_page,
            commands::open_cloud_bookmarklet_helper,
            commands::start_cloud_clipboard_watch,
            commands::stop_cloud_clipboard_watch,
            commands::get_catalog_status,
            commands::check_catalog_update,
            commands::import_local_catalog,
            commands::reset_local_catalog,
            commands::export_current_catalog,
            commands::open_local_art_dir,
            commands::get_asset_status,
            commands::start_asset_update,
            commands::pause_asset_download,
            commands::clear_asset_cache,
            commands::resolve_asset,
            commands::get_settings,
            commands::update_settings,
            commands::export_backup,
            commands::export_share,
            commands::change_data_dir,
            commands::restart_app,
            commands::preview_import,
            commands::discard_import,
            commands::apply_import,
            commands::sync_legacy_assistant,
            commands::open_external,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
